import { Permission } from '@prisma/client';
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, NotFoundException, Post, Query, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CryptoProvider } from '@azure/msal-node';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { config, POLICY } from '../common/config';
import { hashPassword, hmac, newToken, passwordProblems, safeEqual, verifyPassword } from '../common/crypto';
import { clearCookie, clientIp, COOKIES, parse, Req, setCookie } from '../common/http';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { AdminGuard, CurrentSession, InternalNetworkGuard } from './guards';
import { LoadedSession, SessionService } from './session.service';

const ADMIN_LOGIN_ERROR = 'E-poçt və ya parol yanlışdır';
// Hash of a random string: unknown e-mails take as long as wrong passwords.
let dummyHash: Promise<string> | null = null;
const dummy = () => (dummyHash ??= hashPassword(newToken()));

/** Admin sign-in through Microsoft 365 (Entra ID), authorization code flow with PKCE. */
@Controller('admin/auth')
@UseGuards(InternalNetworkGuard)
export class AdminAuthController {
  private readonly crypto = new CryptoProvider();
  private readonly redirectUri = `${config.PUBLIC_URL}/api/admin/auth/callback`;

  constructor(private readonly db: PrismaService, private readonly sessions: SessionService, private readonly audit: AuditService, private readonly settings: SettingsService) {}

  @Get('config')
  async cfg() {
    return { microsoft: !!(await this.settings.entra()), password: true, devLogin: config.ADMIN_DEV_LOGIN && config.NODE_ENV !== 'production' };
  }

  @Get('login')
  async login(@Res() res: Response) {
    const m = await this.settings.msal();
    if (!m) throw new NotFoundException('Microsoft 365 girişi hələ qurulmayıb (Parametrlər bölməsi)');
    const { verifier, challenge } = await this.crypto.generatePkceCodes();
    const state = this.crypto.createNewGuid();
    const payload = Buffer.from(JSON.stringify({ state, verifier })).toString('base64url');
    // SameSite=Lax: this cookie must survive the top-level redirect back from login.microsoftonline.com.
    setCookie(res, COOKIES.oidc, `${payload}.${hmac(payload)}`, 600, 'lax');
    const url = await m.app.getAuthCodeUrl({
      scopes: ['openid', 'profile', 'email'], redirectUri: this.redirectUri, state,
      codeChallenge: challenge, codeChallengeMethod: 'S256', prompt: 'select_account',
    });
    res.redirect(url);
  }

  @Get('callback')
  async callback(@Query('code') code: string, @Query('state') state: string, @Req() req: Request, @Res() res: Response) {
    const fail = (reason: string) => { clearCookie(res, COOKIES.oidc, 'lax'); res.redirect(`/admin/login?error=${encodeURIComponent(reason)}`); };
    const m = await this.settings.msal();
    if (!m || !code || !state) return fail('invalid_request');
    const [payload, sig] = String(req.cookies?.[COOKIES.oidc] ?? '').split('.');
    if (!payload || !sig || !safeEqual(hmac(payload), sig)) return fail('invalid_state');
    const saved = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { state: string; verifier: string };
    if (!safeEqual(saved.state, state)) return fail('invalid_state');
    try {
      const r = await m.app.acquireTokenByCode({ code, scopes: ['openid', 'profile', 'email'], redirectUri: this.redirectUri, codeVerifier: saved.verifier });
      const claims = r.idTokenClaims as { tid?: string; preferred_username?: string; email?: string };
      if (claims.tid !== m.entra.tenantId) return fail('wrong_tenant');
      const email = (claims.email ?? claims.preferred_username ?? '').toLowerCase();
      const admin = await this.db.adminUser.findUnique({ where: { email } });
      if (!admin || !admin.active) {
        await this.audit.record({ type: 'ANONYMOUS', label: email, ip: clientIp(req) }, 'admin.login.denied');
        return fail('not_authorized');
      }
      const token = await this.sessions.create('ADMIN', admin.id, 'FULL', req);
      clearCookie(res, COOKIES.oidc, 'lax');
      setCookie(res, COOKIES.admin, token, POLICY.sessionAbsoluteHours * 3600);
      await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip: clientIp(req) }, 'admin.login.success');
      res.redirect('/admin');
    } catch {
      return fail('token_exchange_failed');
    }
  }

  /** Local development only. Disabled unless ADMIN_DEV_LOGIN=true, and refused in production at startup. */
  @Post('dev-login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async devLogin(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (!config.ADMIN_DEV_LOGIN || config.NODE_ENV === 'production') throw new ForbiddenException();
    const { email } = parse(z.object({ email: z.string().email() }), body);
    const admin = await this.db.adminUser.findUnique({ where: { email: email.toLowerCase() } });
    if (!admin || !admin.active) throw new ForbiddenException('Bu e-poçt admin siyahısında yoxdur');
    setCookie(res, COOKIES.admin, await this.sessions.create('ADMIN', admin.id, 'FULL', req), POLICY.sessionAbsoluteHours * 3600);
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip: clientIp(req) }, 'admin.login.dev');
    return { ok: true };
  }

  /** E-mail + password sign-in. Same office-network guard as everything under /admin; locks after repeated failures. */
  @Post('password-login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async passwordLogin(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { email, password } = parse(z.object({ email: z.string().trim().toLowerCase().max(200), password: z.string().min(1).max(200) }), body ?? {});
    const ip = clientIp(req);
    const admin = await this.db.adminUser.findUnique({ where: { email } });
    if (!admin?.passwordHash) {
      await verifyPassword(await dummy(), password);
      await this.audit.record({ type: 'ANONYMOUS', label: email, ip }, 'admin.login.failed', { reason: admin ? 'no_password' : 'unknown_email' });
      throw new UnauthorizedException(ADMIN_LOGIN_ERROR);
    }
    const who = { type: 'ADMIN' as const, id: admin.id, label: admin.name, ip };
    if (admin.lockedUntil && admin.lockedUntil > new Date()) {
      await this.audit.record(who, 'admin.login.locked');
      throw new HttpException('Çoxlu uğursuz cəhd. Hesab müvəqqəti bloklanıb, bir az sonra yenidən cəhd edin.', HttpStatus.TOO_MANY_REQUESTS);
    }
    if (!(await verifyPassword(admin.passwordHash, password))) {
      const failed = admin.failedLogins + 1;
      const lock = failed >= POLICY.maxFailedLogins;
      await this.db.adminUser.update({ where: { id: admin.id }, data: { failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + POLICY.lockMinutes * 60_000) : null } });
      await this.audit.record(who, lock ? 'admin.login.lockout' : 'admin.login.failed', { attempt: failed });
      throw new UnauthorizedException(ADMIN_LOGIN_ERROR);
    }
    if (!admin.active) {
      await this.audit.record(who, 'admin.login.denied');
      throw new ForbiddenException('Hesabınız deaktiv edilib');
    }
    await this.db.adminUser.update({ where: { id: admin.id }, data: { failedLogins: 0, lockedUntil: null } });
    setCookie(res, COOKIES.admin, await this.sessions.create('ADMIN', admin.id, 'FULL', req), POLICY.sessionAbsoluteHours * 3600);
    await this.audit.record(who, 'admin.login.success', { method: 'password' });
    return { ok: true, mustChangePassword: admin.mustChangePassword };
  }

  /** Sets or changes one's own password. The current one is required when a password already exists. */
  @Post('password')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async setPassword(@Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request) {
    const { current, next } = parse(z.object({ current: z.string().max(200).optional(), next: z.string().max(200) }), body ?? {});
    const admin = await this.db.adminUser.findUniqueOrThrow({ where: { id: s.admin!.id } });
    if (admin.passwordHash && !(current && (await verifyPassword(admin.passwordHash, current)))) throw new BadRequestException('Hazırkı parol düzgün deyil');
    const problems = passwordProblems(next);
    if (problems.length) throw new BadRequestException(`Parol tələblərə uyğun deyil: ${problems.join(', ')}`);
    if (current && current === next) throw new BadRequestException('Yeni parol köhnəsindən fərqli olmalıdır');
    await this.db.adminUser.update({ where: { id: admin.id }, data: { passwordHash: await hashPassword(next), mustChangePassword: false, failedLogins: 0, lockedUntil: null } });
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip: clientIp(req) }, 'admin.password.changed');
    return { ok: true };
  }

  @Get('me')
  @UseGuards(AdminGuard)
  async me(@CurrentSession() s: LoadedSession) {
    const a = s.admin!;
    return { id: a.id, name: a.name, email: a.email, role: a.role, permissions: a.role === 'SUPER_ADMIN' ? Object.values(Permission) : a.permissions, hasPassword: !!a.passwordHash, mustChangePassword: a.mustChangePassword };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const t = req.cookies?.[COOKIES.admin];
    if (t) await this.sessions.revoke(t);
    clearCookie(res, COOKIES.admin);
    return { ok: true };
  }
}
