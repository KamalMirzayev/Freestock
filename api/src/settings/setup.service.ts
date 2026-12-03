import { BadRequestException, ForbiddenException, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { BlockList, isIPv4 } from 'node:net';
import type { Request } from 'express';
import { AdminNetworkService } from '../admin/admin-network.service';
import { AuditService } from '../audit/audit.service';
import { SessionService } from '../auth/session.service';
import { config } from '../common/config';
import { hmac, newToken, safeEqual } from '../common/crypto';
import { clientIp } from '../common/http';
import { PrismaService } from '../prisma/prisma.service';

const SETUP_KEY = 'setup.token';
const SETUP_HOURS = 24;

/** Issues a one-time setup link (24 h). Only its HMAC is stored; issuing a new one replaces the old one. */
export async function issueSetupToken(db: PrismaClient): Promise<string> {
  const token = newToken();
  const value = `${hmac(token)}|${Date.now() + SETUP_HOURS * 3600_000}`;
  await db.setting.upsert({ where: { key: SETUP_KEY }, create: { key: SETUP_KEY, value }, update: { value } });
  return token;
}
export const setupLink = (token: string) => `${config.PUBLIC_URL}/admin/setup#${token}`;

const NON_PUBLIC = new BlockList();
for (const [a, b] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['127.0.0.0', 8], ['169.254.0.0', 16], ['100.64.0.0', 10], ['0.0.0.0', 8]] as const) NON_PUBLIC.addSubnet(a, b, 'ipv4');
for (const [a, b] of [['::1', 128], ['fc00::', 7], ['fe80::', 10], ['::', 128]] as const) NON_PUBLIC.addSubnet(a, b, 'ipv6');
export const isPublicIp = (ip: string) => !!ip && !NON_PUBLIC.check(ip, isIPv4(ip) ? 'ipv4' : 'ipv6');

/**
 * First-run and recovery access to the admin panel, before Microsoft 365 sign-in and the office
 * allow-list exist. Whoever holds the link (printed in the API log, or by `node dist/cli/setup-token.js`
 * on the server) becomes a super admin and their current public IP is added to the allow-list.
 */
@Injectable()
export class SetupService implements OnApplicationBootstrap {
  private readonly log = new Logger('Setup');

  constructor(private readonly db: PrismaService, private readonly network: AdminNetworkService, private readonly sessions: SessionService, private readonly audit: AuditService) {}

  async onApplicationBootstrap() {
    if (config.NODE_ENV === 'test') return;
    const admins = await this.db.adminUser.count({ where: { role: 'SUPER_ADMIN', active: true } });
    if (admins) return;
    const token = await issueSetupToken(this.db);
    this.log.warn(`No super admin yet. One-time setup link (valid ${SETUP_HOURS} h): ${setupLink(token)}`);
  }

  private async verify(token: string) {
    const row = await this.db.setting.findUnique({ where: { key: SETUP_KEY } });
    const [hash, exp] = (row?.value ?? '').split('|');
    if (!hash || !token || !safeEqual(hmac(token), hash) || Number(exp) < Date.now()) throw new ForbiddenException('Quraşdırma linki etibarsızdır və ya vaxtı bitib');
  }

  async check(token: string, req: Request) {
    await this.verify(token);
    const ip = clientIp(req);
    return { ip, ipAllowed: await this.network.allows(ip), ipUsable: isPublicIp(ip) || config.NODE_ENV !== 'production' };
  }

  /** Creates (or restores) a super admin, allows the current IP, consumes the link and signs in. */
  async complete(token: string, name: string, email: string, req: Request) {
    await this.verify(token);
    const ip = clientIp(req);
    const allowed = await this.network.allows(ip);
    if (!allowed && !isPublicIp(ip) && config.NODE_ENV === 'production')
      throw new BadRequestException(`Serverə gələn ünvan daxili şəbəkə ünvanıdır (${ip}), real IP görünmür. Proksi ayarını yoxlayın.`);
    const consumed = await this.db.setting.deleteMany({ where: { key: SETUP_KEY } });
    if (!consumed.count) throw new ForbiddenException('Quraşdırma linki artıq istifadə olunub');
    const admin = await this.db.adminUser.upsert({
      where: { email },
      create: { email, name, role: 'SUPER_ADMIN', active: true },
      update: { name, role: 'SUPER_ADMIN', active: true },
    });
    let ipAdded: string | null = null;
    if (!allowed) {
      ipAdded = `${ip}/${isIPv4(ip) ? 32 : 128}`;
      await this.db.adminIpRule.upsert({ where: { cidr: ipAdded }, create: { cidr: ipAdded, label: `İlk quraşdırma (${name})`, createdById: admin.id }, update: {} });
      await this.network.reload();
    }
    const session = await this.sessions.create('ADMIN', admin.id, 'FULL', req);
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'setup.completed', { email, ipAdded });
    return { session, ipAdded };
  }
}
