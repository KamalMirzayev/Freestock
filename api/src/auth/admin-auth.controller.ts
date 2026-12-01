import { Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Post, Query, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ConfidentialClientApplication, CryptoProvider } from '@azure/msal-node';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { config, POLICY } from '../common/config';
import { hmac, safeEqual } from '../common/crypto';
import { clearCookie, clientIp, COOKIES, parse, Req, setCookie } from '../common/http';
import { PrismaService } from '../prisma/prisma.service';
import { AdminGuard, CurrentSession, InternalNetworkGuard } from './guards';
import { LoadedSession, SessionService } from './session.service';

/** Admin sign-in through Microsoft 365 (Entra ID), authorization code flow with PKCE. */
@Controller('admin/auth')
@UseGuards(InternalNetworkGuard)
export class AdminAuthController {
  private readonly msal = config.ENTRA_CLIENT_ID && config.ENTRA_TENANT_ID && config.ENTRA_CLIENT_SECRET
    ? new ConfidentialClientApplication({
        auth: {
          clientId: config.ENTRA_CLIENT_ID,
          authority: `https://login.microsoftonline.com/${config.ENTRA_TENANT_ID}`,
          clientSecret: config.ENTRA_CLIENT_SECRET,
        },
      })
    : null;
  private readonly crypto = new CryptoProvider();
  private readonly redirectUri = `${config.PUBLIC_URL}/api/admin/auth/callback`;

  constructor(private readonly db: PrismaService, private readonly sessions: SessionService, private readonly audit: AuditService) {}

  @Get('config')
  cfg() {
    return { microsoft: !!this.msal, devLogin: config.ADMIN_DEV_LOGIN && config.NODE_ENV !== 'production' };
  }

  @Get('login')
  async login(@Res() res: Response) {
    if (!this.msal) throw new NotFoundException('Microsoft 365 girişi konfiqurasiya olunmayıb');
    const { verifier, challenge } = await this.crypto.generatePkceCodes();
    const state = this.crypto.createNewGuid();
    const payload = Buffer.from(JSON.stringify({ state, verifier })).toString('base64url');
    // SameSite=Lax: this cookie must survive the top-level redirect back from login.microsoftonline.com.
    setCookie(res, COOKIES.oidc, `${payload}.${hmac(payload)}`, 600, 'lax');
    const url = await this.msal.getAuthCodeUrl({
      scopes: ['openid', 'profile', 'email'], redirectUri: this.redirectUri, state,
      codeChallenge: challenge, codeChallengeMethod: 'S256', prompt: 'select_account',
    });
    res.redirect(url);
  }

  @Get('callback')
  async callback(@Query('code') code: string, @Query('state') state: string, @Req() req: Request, @Res() res: Response) {
    const fail = (reason: string) => { clearCookie(res, COOKIES.oidc, 'lax'); res.redirect(`/admin/login?error=${encodeURIComponent(reason)}`); };
    if (!this.msal || !code || !state) return fail('invalid_request');
    const [payload, sig] = String(req.cookies?.[COOKIES.oidc] ?? '').split('.');
    if (!payload || !sig || !safeEqual(hmac(payload), sig)) return fail('invalid_state');
    const saved = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { state: string; verifier: string };
    if (!safeEqual(saved.state, state)) return fail('invalid_state');
    try {
      const r = await this.msal.acquireTokenByCode({ code, scopes: ['openid', 'profile', 'email'], redirectUri: this.redirectUri, codeVerifier: saved.verifier });
      const claims = r.idTokenClaims as { tid?: string; preferred_username?: string; email?: string };
      if (claims.tid !== config.ENTRA_TENANT_ID) return fail('wrong_tenant');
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

  @Get('me')
  @UseGuards(AdminGuard)
  me(@CurrentSession() s: LoadedSession) {
    const a = s.admin!;
    return { id: a.id, name: a.name, email: a.email, role: a.role, permissions: a.role === 'SUPER_ADMIN' ? ['DEALERS_MANAGE', 'DEALERS_BLOCK', 'RESERVATIONS_DECIDE', 'STOCK_IMPORT', 'USERS_MANAGE', 'NETWORK_MANAGE', 'AUDIT_VIEW', 'ANNOUNCEMENTS_SEND', 'COST_VIEW'] : a.permissions };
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
