import { Body, Controller, ForbiddenException, Get, HttpCode, Patch, Post, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AdminGuard, CurrentSession, InternalNetworkGuard } from '../auth/guards';
import { LoadedSession } from '../auth/session.service';
import { config, POLICY } from '../common/config';
import { clientIp, COOKIES, parse, Req, setCookie } from '../common/http';
import { NotifyService, mailHtml } from '../notify/notify.service';
import { SmsService, toSoftlineMsisdn } from '../sms/sms.service';
import { SETTING_KEYS, SettingKey, SettingsService } from './settings.service';
import { SetupService } from './setup.service';
import { FxService } from './fx.service';

const superOnly = (s: LoadedSession) => {
  if (s.admin!.role !== 'SUPER_ADMIN') throw new ForbiddenException('Parametrləri yalnız super admin idarə edir');
  return s.admin!;
};
const reason = (e: unknown) => {
  const m = (e as Error).message ?? String(e);
  if (m === 'not_configured') return 'Parametrlər tam doldurulmayıb';
  return m.replace(/\s+/g, ' ').slice(0, 300);
};

const Patch_ = z.object(Object.fromEntries(SETTING_KEYS.map((k) => [k, z.string().max(2000).nullable().optional()])) as Record<SettingKey, z.ZodOptional<z.ZodNullable<z.ZodString>>>).strict();

/** Super admin: SMS, Microsoft 365 sign-in, mail and Teams settings (admin panel, "Parametrlər"). */
@Controller('admin/settings')
@UseGuards(InternalNetworkGuard, AdminGuard)
export class SettingsController {
  constructor(private readonly settings: SettingsService, private readonly sms: SmsService, private readonly notify: NotifyService, private readonly fx: FxService) {}

  @Get()
  view(@CurrentSession() s: LoadedSession) {
    superOnly(s);
    return this.settings.view();
  }

  @Patch()
  update(@Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    const admin = superOnly(s);
    const patch = parse(Patch_, body ?? {});
    // Empty strings mean "leave as is" (the form never shows saved secrets).
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined && v !== '')) as Partial<Record<SettingKey, string | null>>;
    return this.settings.update(admin, clean, clientIp(req));
  }

  @Post('test-sms')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async testSms(@Body() body: unknown, @CurrentSession() s: LoadedSession) {
    superOnly(s);
    const { phone } = parse(z.object({ phone: z.string().trim().min(9).max(20) }), body ?? {});
    let to: string;
    try { to = toSoftlineMsisdn(phone); } catch { return { ok: false, error: 'Nömrə düzgün deyil (+994 XX XXX XX XX)' }; }
    if (config.SMS_PROVIDER === 'console') return { ok: true, note: 'Test mühiti: SMS göndərilmədi, yalnız loqa yazıldı' };
    const creds = await this.settings.sms();
    if (!creds) return { ok: false, error: 'SMS parametrləri tam doldurulmayıb' };
    try { await this.sms.deliver(creds, to, 'Group Motors Free Stock: test SMS'); return { ok: true }; } catch (e) { return { ok: false, error: reason(e) }; }
  }

  /** Checks the tenant, client ID and secret by asking Entra for an app token. */
  @Post('test-entra')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async testEntra(@CurrentSession() s: LoadedSession) {
    superOnly(s);
    const m = await this.settings.msal();
    if (!m) return { ok: false, error: 'Tenant ID, Client ID və Client secret tam doldurulmayıb' };
    try { await m.app.acquireTokenByClientCredential({ scopes: ['https://graph.microsoft.com/.default'] }); return { ok: true }; } catch (e) { return { ok: false, error: reason(e) }; }
  }

  @Post('test-mail')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async testMail(@CurrentSession() s: LoadedSession) {
    const admin = superOnly(s);
    try {
      await this.notify.sendMail([admin.email], 'Free Stock: test e-poçtu', mailHtml('Test e-poçtu', '<p>E-poçt parametrləri düzgün işləyir.</p>'));
      return { ok: true, to: admin.email };
    } catch (e) { return { ok: false, error: reason(e) }; }
  }

  /** Takes today's USD rate from the Central Bank now. */
  @Post('refresh-fx')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async refreshFx(@CurrentSession() s: LoadedSession) {
    superOnly(s);
    const r = await this.fx.refresh();
    return { ...r, view: await this.settings.view() };
  }

  @Post('test-teams')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async testTeams(@CurrentSession() s: LoadedSession) {
    superOnly(s);
    try { await this.notify.sendTeams('Free Stock: test bildirişi', ['Teams bildirişləri düzgün işləyir.']); return { ok: true }; } catch (e) { return { ok: false, error: reason(e) }; }
  }
}

const Token = z.object({ token: z.string().min(20).max(100) });

/** One-time setup link. Not behind the network allow-list: the link itself is the credential. */
@Controller('setup')
@Throttle({ default: { limit: 10, ttl: 60_000 } })
export class SetupController {
  constructor(private readonly setup: SetupService) {}

  @Post('check')
  @HttpCode(200)
  check(@Body() body: unknown, @Req() req: Request) {
    return this.setup.check(parse(Token, body ?? {}).token, req);
  }

  @Post('complete')
  @HttpCode(200)
  async complete(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const b = parse(Token.extend({ name: z.string().trim().min(2).max(120), email: z.string().trim().toLowerCase().email().max(200) }), body ?? {});
    const { session, ipAdded } = await this.setup.complete(b.token, b.name, b.email, req);
    setCookie(res, COOKIES.admin, session, POLICY.sessionAbsoluteHours * 3600);
    return { ok: true, ipAdded };
  }
}
