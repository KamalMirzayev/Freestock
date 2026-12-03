import { CanActivate, createParamDecorator, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminUser, Permission } from '@prisma/client';
import type { Request } from 'express';
import { clientIp, COOKIES } from '../common/http';
import { AdminNetworkService } from '../admin/admin-network.service';
import { LoadedSession, SessionService } from './session.service';

export const SIGNED_IN_ELSEWHERE = 'Hesabınıza başqa cihazdan daxil olundu, bu sessiya bağlandı. Eyni anda yalnız bir aktiv sessiya ola bilər.';

type AuthedRequest = Request & { session?: LoadedSession };

/**
 * CSRF defence in depth: session cookies are SameSite=Strict, and every state-changing request
 * must carry a custom header, which a cross-site form or image cannot send (no CORS is enabled).
 */
export const SkipCsrf = () => SetMetadata('skipCsrf', true);

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
    // Only for bearer-key server-to-server endpoints, which never read cookies.
    if (this.reflector.getAllAndOverride<boolean>('skipCsrf', [ctx.getHandler(), ctx.getClass()])) return true;
    if (req.headers['x-requested-with'] !== 'freestock') throw new ForbiddenException('CSRF yoxlaması uğursuz oldu');
    return true;
  }
}

@Injectable()
export class DealerGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const s = await this.sessions.validate(req.cookies?.[COOKIES.session], 'DEALER');
    if (!s && (await this.sessions.replaced(req.cookies?.[COOKIES.session]))) throw new UnauthorizedException(SIGNED_IN_ELSEWHERE);
    if (!s || s.scope !== 'FULL') throw new UnauthorizedException('Sessiya bitib, yenidən daxil olun');
    req.session = s;
    return true;
  }
}

/** Allows the short-lived session issued on first login, which may only set a password. */
@Injectable()
export class DealerAnyScopeGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const s = await this.sessions.validate(req.cookies?.[COOKIES.session], 'DEALER');
    if (!s && (await this.sessions.replaced(req.cookies?.[COOKIES.session]))) throw new UnauthorizedException(SIGNED_IN_ELSEWHERE);
    if (!s) throw new UnauthorizedException('Sessiya bitib, yenidən daxil olun');
    req.session = s;
    return true;
  }
}

/** Admin endpoints answer only to allow-listed networks (bootstrap list + list managed in the panel). */
@Injectable()
export class InternalNetworkGuard implements CanActivate {
  constructor(private readonly network: AdminNetworkService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!(await this.network.allows(clientIp(req)))) throw new ForbiddenException('Admin paneli yalnız icazəli şəbəkədən açılır');
    return true;
  }
}

export const RequirePermission = (p: Permission) => SetMetadata('permission', p);
export const hasPermission = (a: Pick<AdminUser, 'role' | 'permissions'>, p: Permission) => a.role === 'SUPER_ADMIN' || a.permissions.includes(p);

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly sessions: SessionService, private readonly reflector: Reflector) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const s = await this.sessions.validate(req.cookies?.[COOKIES.admin], 'ADMIN');
    if (!s && (await this.sessions.replaced(req.cookies?.[COOKIES.admin]))) throw new UnauthorizedException(SIGNED_IN_ELSEWHERE);
    if (!s) throw new UnauthorizedException('Sessiya bitib, yenidən daxil olun');
    // After a one-time password only "me", setting a password and signing out work.
    if (s.admin!.mustChangePassword && !/\/admin\/auth\/(me|password|logout)$/.test((req.originalUrl ?? req.url ?? '').split('?')[0])) throw new ForbiddenException('Əvvəlcə özünüzə yeni parol təyin edin');
    const perm = this.reflector.getAllAndOverride<Permission | undefined>('permission', [ctx.getHandler(), ctx.getClass()]);
    if (perm && !hasPermission(s.admin!, perm)) throw new ForbiddenException('Bu əməliyyat üçün icazəniz yoxdur');
    req.session = s;
    return true;
  }
}

export const CurrentSession = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AuthedRequest>().session!);
