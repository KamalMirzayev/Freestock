import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { AdminUser } from '@prisma/client';
import { ConfidentialClientApplication } from '@azure/msal-node';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { config } from '../common/config';
import { hmac, seal, unseal } from '../common/crypto';
import { PrismaService } from '../prisma/prisma.service';

const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Settings super admins manage in the panel. A value saved there wins over the .env fallback. */
export const SETTINGS = {
  'sms.username': { secret: false, env: 'SMS_USERNAME', check: z.string().trim().min(1).max(100) },
  'sms.apiKey': { secret: true, env: 'SMS_API_KEY', check: z.string().trim().min(1).max(200) },
  'sms.sender': { secret: false, env: 'SMS_SENDER', check: z.string().trim().min(1).max(11, 'Göndərən adı ən çox 11 simvol olmalıdır') },
  'entra.tenantId': { secret: false, env: 'ENTRA_TENANT_ID', check: z.string().trim().regex(guid, 'Tenant ID GUID formatında olmalıdır') },
  'entra.clientId': { secret: false, env: 'ENTRA_CLIENT_ID', check: z.string().trim().regex(guid, 'Client ID GUID formatında olmalıdır') },
  'entra.clientSecret': { secret: true, env: 'ENTRA_CLIENT_SECRET', check: z.string().trim().min(10).max(200) },
  'mail.sender': { secret: false, env: 'MAIL_SENDER', check: z.string().trim().email('Göndərən e-poçt düzgün deyil').max(200) },
  'stock.currency': { secret: false, env: 'STOCK_CURRENCY', check: z.enum(['AZN', 'USD'], 'Valyuta AZN və ya USD olmalıdır') },
  'fx.usdAzn': { secret: false, env: 'FX_USD_AZN', check: z.string().trim().regex(/^\d{1,2}(\.\d{1,4})?$/, 'Kurs rəqəm olmalıdır, məs. 1.7').refine((v) => Number(v) >= 0.5 && Number(v) <= 10, 'Kurs 0.5 ilə 10 arasında olmalıdır') },
  'fx.auto': { secret: false, env: 'FX_AUTO', check: z.enum(['on', 'off']) },
  'arzoom.creditUrl': { secret: false, env: 'ARZOOM_CREDIT_URL', check: z.string().trim().url('Arzoom ünvanı düzgün deyil').startsWith('https://', 'Arzoom ünvanı https ilə başlamalıdır').max(300) },
  'teams.webhookUrl': { secret: true, env: 'TEAMS_WEBHOOK_URL', check: z.string().trim().url('Teams ünvanı düzgün deyil').startsWith('https://', 'Teams ünvanı https ilə başlamalıdır').max(2000) },
} as const;
export type SettingKey = keyof typeof SETTINGS;
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export interface EntraSettings { tenantId: string; clientId: string; clientSecret: string }
export interface SmsSettings { username: string; apiKey: string; sender: string }

@Injectable()
export class SettingsService {
  private readonly log = new Logger('Settings');
  private cache: Map<string, string> | null = null;
  private loadedAt = 0;
  private msalCache: { key: string; app: ConfidentialClientApplication } | null = null;

  constructor(private readonly db: PrismaService, private readonly audit: AuditService) {}

  private async load() {
    const rows = await this.db.setting.findMany({ where: { key: { in: SETTING_KEYS } } });
    const m = new Map<string, string>();
    for (const r of rows) {
      const def = SETTINGS[r.key as SettingKey];
      const v = def.secret ? unseal(r.value) : r.value;
      if (v === null) this.log.error(`${r.key} cannot be decrypted (APP_SECRET changed?); enter it again in the panel`);
      else m.set(r.key, v);
    }
    this.cache = m;
    this.loadedAt = Date.now();
  }

  /** Panel value, else the .env fallback, else undefined. */
  async get(key: SettingKey): Promise<string | undefined> {
    if (!this.cache || Date.now() - this.loadedAt > 30_000) await this.load();
    return this.cache!.get(key) ?? ((config as Record<string, unknown>)[SETTINGS[key].env] as string | undefined) ?? undefined;
  }

  async sms(): Promise<SmsSettings | null> {
    const [username, apiKey, sender] = await Promise.all([this.get('sms.username'), this.get('sms.apiKey'), this.get('sms.sender')]);
    return username && apiKey && sender ? { username, apiKey, sender } : null;
  }

  async entra(): Promise<EntraSettings | null> {
    const [tenantId, clientId, clientSecret] = await Promise.all([this.get('entra.tenantId'), this.get('entra.clientId'), this.get('entra.clientSecret')]);
    return tenantId && clientId && clientSecret ? { tenantId, clientId, clientSecret } : null;
  }

  /** Multiplier from the stock file's currency to manats: the USD rate, or 1 for files in AZN. */
  async stockRate(): Promise<{ currency: 'USD' | 'AZN'; rate: number }> {
    if ((await this.get('stock.currency')) === 'AZN') return { currency: 'AZN', rate: 1 };
    const rate = Number(await this.get('fx.usdAzn'));
    return { currency: 'USD', rate: rate > 0 ? rate : 1.7 };
  }

  /** Stores a rate fetched automatically (no admin, no audit entry; the log records it). */
  async setRateFromBank(rate: string) {
    await this.db.setting.upsert({ where: { key: 'fx.usdAzn' }, create: { key: 'fx.usdAzn', value: rate, updatedById: null }, update: { value: rate, updatedById: null } });
    this.cache = null;
  }

  /** One MSAL client per Entra configuration; rebuilt when the settings change. */
  async msal(): Promise<{ app: ConfidentialClientApplication; entra: EntraSettings } | null> {
    const entra = await this.entra();
    if (!entra) return null;
    const key = hmac(`${entra.tenantId}|${entra.clientId}|${entra.clientSecret}`);
    if (this.msalCache?.key !== key) {
      this.msalCache = { key, app: new ConfidentialClientApplication({ auth: { clientId: entra.clientId, authority: `https://login.microsoftonline.com/${entra.tenantId}`, clientSecret: entra.clientSecret } }) };
    }
    return { app: this.msalCache.app, entra };
  }

  /** What the panel shows: plain values, and only "set / not set" for secrets. */
  async view() {
    await this.load();
    const out: Record<string, { value?: string; set: boolean; source: 'panel' | 'env' | null }> = {};
    for (const key of SETTING_KEYS) {
      const def = SETTINGS[key];
      const panel = this.cache!.get(key);
      const env = (config as Record<string, unknown>)[def.env] as string | undefined;
      const v = panel ?? env;
      out[key] = { ...(def.secret ? {} : { value: v ?? '' }), set: !!v, source: panel !== undefined ? 'panel' : env ? 'env' : null };
    }
    return {
      values: out,
      redirectUri: `${config.PUBLIC_URL}/api/admin/auth/callback`,
      smsProvider: config.SMS_PROVIDER,
    };
  }

  /**
   * Saves the given keys. A string sets the value, null removes the panel value (the .env fallback,
   * if any, applies again). Secrets are encrypted; the audit log records which keys changed, never values.
   */
  async update(admin: AdminUser, patch: Partial<Record<SettingKey, string | null>>, ip: string) {
    const changed: string[] = [];
    const ops = [];
    for (const [k, raw] of Object.entries(patch)) {
      if (!(k in SETTINGS)) throw new BadRequestException(`Naməlum parametr: ${k}`);
      const key = k as SettingKey;
      const def = SETTINGS[key];
      if (raw === null) {
        ops.push(this.db.setting.deleteMany({ where: { key } }));
      } else {
        const r = def.check.safeParse(raw);
        if (!r.success) throw new BadRequestException(r.error.issues[0]?.message ?? `${key} düzgün deyil`);
        const stored = def.secret ? seal(r.data) : r.data;
        ops.push(this.db.setting.upsert({ where: { key }, create: { key, value: stored, updatedById: admin.id }, update: { value: stored, updatedById: admin.id } }));
      }
      changed.push(key);
    }
    if (!changed.length) return this.view();
    await this.db.$transaction(ops);
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'settings.updated', { keys: changed });
    return this.view();
  }
}
