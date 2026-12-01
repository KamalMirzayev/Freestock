import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AdminUser, ApiKey } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { hmac } from '../common/crypto';
import { ipAllowList } from '../common/ip-allow';
import { PrismaService } from '../prisma/prisma.service';

const KEY_PREFIX = 'fsk_';
export const newApiKey = () => KEY_PREFIX + randomBytes(32).toString('base64url');
/** Keys are stored only as an HMAC with the app secret, like session tokens. */
export const hashApiKey = (key: string) => hmac(`apikey:${key}`);

/** Validates "10.0.0.0/8, 192.168.1.10" style lists. Throws on a bad entry. */
export function parseCidrs(raw: string): string[] {
  const list = raw.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  for (const c of list) {
    if (!/^[0-9a-fA-F:.]+(\/\d{1,3})?$/.test(c)) throw new BadRequestException(`IP/CIDR düzgün deyil: ${c}`);
    try { ipAllowList(c); } catch { throw new BadRequestException(`IP/CIDR düzgün deyil: ${c}`); }
    if (/^(0\.0\.0\.0\/0|::\/0)$/.test(c)) throw new BadRequestException('0.0.0.0/0 icazə verilmir, boş saxlayın və ya konkret şəbəkə yazın');
  }
  return list;
}

@Injectable()
export class IntegrationService {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService) {}

  /** Returns the key record when the bearer key is valid, not revoked and the caller IP is allowed. */
  async verify(bearer: string | undefined, ip: string): Promise<ApiKey | null> {
    if (!bearer?.startsWith(KEY_PREFIX) || bearer.length > 100) return null;
    const key = await this.db.apiKey.findUnique({ where: { hash: hashApiKey(bearer) } });
    if (!key || key.revokedAt) return null;
    if (key.cidrs.length && !ipAllowList(key.cidrs.join(','))(ip)) return null;
    await this.db.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } });
    return key;
  }

  async list() {
    const keys = await this.db.apiKey.findMany({ orderBy: { createdAt: 'desc' } });
    return keys.map((k) => ({ id: k.id, label: k.label, prefix: k.prefix, cidrs: k.cidrs, allowFull: k.allowFull, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt, revokedAt: k.revokedAt }));
  }

  /** The plain key is returned once and never stored. */
  async create(admin: AdminUser, input: { label: string; cidrs: string; allowFull: boolean }, ip?: string) {
    const cidrs = parseCidrs(input.cidrs);
    if ((await this.db.apiKey.count({ where: { revokedAt: null } })) >= 10) throw new ConflictException('Ən çox 10 aktiv açar ola bilər');
    const key = newApiKey();
    const k = await this.db.apiKey.create({ data: { label: input.label, prefix: key.slice(0, 10), hash: hashApiKey(key), cidrs, allowFull: input.allowFull, createdById: admin.id } });
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'apikey.created', { id: k.id, label: k.label, cidrs, allowFull: k.allowFull });
    return { id: k.id, key };
  }

  async revoke(admin: AdminUser, id: string, ip?: string) {
    const k = await this.db.apiKey.findUnique({ where: { id } });
    if (!k) throw new NotFoundException();
    if (k.revokedAt) throw new ConflictException('Açar artıq ləğv edilib');
    await this.db.apiKey.update({ where: { id }, data: { revokedAt: new Date() } });
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'apikey.revoked', { id, label: k.label });
    return { ok: true };
  }
}
