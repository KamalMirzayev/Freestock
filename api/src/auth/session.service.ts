import { Injectable } from '@nestjs/common';
import { AdminUser, Dealer, Session, SessionKind, SessionScope } from '@prisma/client';
import type { Request } from 'express';
import { POLICY } from '../common/config';
import { hmac, newToken } from '../common/crypto';
import { clientIp } from '../common/http';
import { PrismaService } from '../prisma/prisma.service';

export type LoadedSession = Session & { dealer: Dealer | null; admin: AdminUser | null };

@Injectable()
export class SessionService {
  constructor(private readonly db: PrismaService) {}

  /**
   * One active session per user: a new sign-in ends every other session of the same dealer or admin
   * (the other device sees "signed in elsewhere" on its next request).
   */
  async create(kind: SessionKind, subjectId: string, scope: SessionScope, req: Request): Promise<string> {
    const token = newToken();
    await this.db.session.updateMany({
      where: { ...(kind === 'DEALER' ? { dealerId: subjectId } : { adminId: subjectId }), revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: 'REPLACED' },
    });
    if (kind === 'DEALER' && scope === 'FULL') {
      const d = await this.db.dealer.findUnique({ where: { id: subjectId }, select: { lastLoginAt: true } });
      await this.db.dealer.update({ where: { id: subjectId }, data: { prevLoginAt: d?.lastLoginAt ?? null, lastLoginAt: new Date() } });
    }
    const hours = scope === 'PASSWORD_CHANGE' ? 0.25 : POLICY.sessionAbsoluteHours;
    await this.db.session.create({
      data: {
        tokenHash: hmac(token), kind, scope,
        dealerId: kind === 'DEALER' ? subjectId : null,
        adminId: kind === 'ADMIN' ? subjectId : null,
        expiresAt: new Date(Date.now() + hours * 3_600_000),
        ip: clientIp(req), userAgent: (req.headers['user-agent'] ?? '').slice(0, 300),
      },
    });
    return token;
  }

  /** Returns a live session or null. Enforces revocation, absolute expiry and idle timeout. */
  async validate(token: string | undefined, kind: SessionKind): Promise<LoadedSession | null> {
    if (!token || token.length > 100) return null;
    const s = await this.db.session.findUnique({ where: { tokenHash: hmac(token) }, include: { dealer: true, admin: true } });
    const now = Date.now();
    if (!s || s.kind !== kind || s.revokedAt || s.expiresAt.getTime() < now) return null;
    if (now - s.lastSeenAt.getTime() > POLICY.sessionIdleMin * 60_000) {
      await this.db.session.update({ where: { id: s.id }, data: { revokedAt: new Date() } });
      return null;
    }
    if (kind === 'DEALER' && !s.dealer?.active) return null;
    if (kind === 'ADMIN' && !s.admin?.active) return null;
    if (now - s.lastSeenAt.getTime() > 60_000) await this.db.session.update({ where: { id: s.id }, data: { lastSeenAt: new Date() } });
    return s;
  }

  /** True when this token's session was closed because the user signed in on another device. */
  async replaced(token: string | undefined) {
    if (!token || token.length > 100) return false;
    const s = await this.db.session.findUnique({ where: { tokenHash: hmac(token) }, select: { revokeReason: true } });
    return s?.revokeReason === 'REPLACED';
  }

  revoke(token: string) {
    return this.db.session.updateMany({ where: { tokenHash: hmac(token), revokedAt: null }, data: { revokedAt: new Date() } });
  }

  revokeDealer(dealerId: string) {
    return this.db.session.updateMany({ where: { dealerId, revokedAt: null }, data: { revokedAt: new Date() } });
  }
}
