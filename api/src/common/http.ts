import { BadRequestException, createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z, ZodTypeAny } from 'zod';
import { config } from './config';

export const parse = <T extends ZodTypeAny>(schema: T, data: unknown): z.infer<T> => {
  const r = schema.safeParse(data);
  if (!r.success) throw new BadRequestException({ message: 'Məlumatlar düzgün deyil', issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  return r.data;
};

export const clientIp = (req: Request) => (req.ip ?? '').replace('::ffff:', '');

export const COOKIES = { session: 'fs_session', challenge: 'fs_challenge', admin: 'fs_admin', oidc: 'fs_oidc' } as const;

export function setCookie(res: Response, name: string, value: string, maxAgeSec: number, sameSite: 'strict' | 'lax' = 'strict', path = '/') {
  res.cookie(name, value, { httpOnly: true, secure: config.COOKIE_SECURE, sameSite, path, maxAge: maxAgeSec * 1000 });
}
export function clearCookie(res: Response, name: string, sameSite: 'strict' | 'lax' = 'strict', path = '/') {
  res.clearCookie(name, { httpOnly: true, secure: config.COOKIE_SECURE, sameSite, path });
}

export const Req = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Request>());
