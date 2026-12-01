import { Body, Controller, Get, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { POLICY } from '../common/config';
import { clearCookie, COOKIES, parse, Req, setCookie } from '../common/http';
import { CurrentSession, DealerAnyScopeGuard } from './guards';
import { DealerAuthService } from './dealer-auth.service';
import { LoadedSession, SessionService } from './session.service';

const LoginDto = z.object({ voen: z.string().trim().regex(/^\d{10}$/, 'VÖEN 10 rəqəm olmalıdır'), password: z.string().min(1).max(128) });
const OtpDto = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Kod 6 rəqəm olmalıdır') });
const PasswordDto = z.object({ newPassword: z.string().min(1).max(128), currentPassword: z.string().max(128).optional() });

@Controller('auth')
export class DealerAuthController {
  constructor(private readonly auth: DealerAuthService, private readonly sessions: SessionService) {}

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { voen, password } = parse(LoginDto, body);
    const { token, info } = await this.auth.login(voen, password, req);
    setCookie(res, COOKIES.challenge, token, POLICY.challengeTtlMin * 60);
    return info;
  }

  @Post('otp/resend')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  resend(@Req() req: Request) {
    return this.auth.resend(req.cookies?.[COOKIES.challenge], req);
  }

  @Post('otp/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async verify(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { code } = parse(OtpDto, body);
    const r = await this.auth.verifyOtp(req.cookies?.[COOKIES.challenge], code, req);
    clearCookie(res, COOKIES.challenge);
    setCookie(res, COOKIES.session, r.session, POLICY.sessionAbsoluteHours * 3600);
    return { mustChangePassword: r.mustChangePassword };
  }

  @Post('password')
  @HttpCode(200)
  @UseGuards(DealerAnyScopeGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async password(@Body() body: unknown, @CurrentSession() s: LoadedSession, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const dto = parse(PasswordDto, body);
    const token = await this.auth.setPassword(s.dealer!, s.scope, dto.newPassword, dto.currentPassword, req);
    setCookie(res, COOKIES.session, token, POLICY.sessionAbsoluteHours * 3600);
    return { ok: true };
  }

  @Get('me')
  @UseGuards(DealerAnyScopeGuard)
  me(@CurrentSession() s: LoadedSession) {
    const d = s.dealer!;
    return { id: d.id, name: d.name, voen: d.voen, mustChangePassword: s.scope === 'PASSWORD_CHANGE' };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const t = req.cookies?.[COOKIES.session];
    if (t) await this.sessions.revoke(t);
    clearCookie(res, COOKIES.session);
    return { ok: true };
  }
}
