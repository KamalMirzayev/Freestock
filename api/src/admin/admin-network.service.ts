import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AdminUser } from '@prisma/client';
import { isIP } from 'node:net';
import { AuditService } from '../audit/audit.service';
import { config } from '../common/config';
import { ipAllowList } from '../common/ip-allow';
import { PrismaService } from '../prisma/prisma.service';

/** Normalises "10.1.2.3" -> "10.1.2.3/32"; validates prefix length. */
export function normaliseCidr(input: string): string {
  const [addr, bits] = input.trim().split('/');
  const v = isIP(addr);
  if (!v) throw new BadRequestException('IP ünvanı düzgün deyil');
  const max = v === 4 ? 32 : 128;
  const b = bits === undefined ? max : Number(bits);
  if (!Number.isInteger(b) || b < (v === 4 ? 8 : 32) || b > max) throw new BadRequestException(`Prefiks ${v === 4 ? '8–32' : '32–128'} aralığında olmalıdır`);
  return `${addr}/${b}`;
}

@Injectable()
export class AdminNetworkService {
  private matcher: ((ip: string) => boolean) | null = null;
  private loadedAt = 0;

  constructor(private readonly db: PrismaService, private readonly audit: AuditService) {}

  private bootstrap = () => config.ADMIN_BOOTSTRAP_CIDRS.split(',').map((s) => s.trim()).filter(Boolean);

  private async load() {
    const rules = await this.db.adminIpRule.findMany({ select: { cidr: true } });
    this.matcher = ipAllowList([...this.bootstrap(), ...rules.map((r) => r.cidr)].join(','));
    this.loadedAt = Date.now();
  }

  /** Re-reads the allow-list now (after a change made outside this service). */
  reload() { return this.load(); }

  async allows(ip: string) {
    if (config.ADMIN_OPEN) return true;
    if (!this.matcher || Date.now() - this.loadedAt > 30_000) await this.load();
    return this.matcher!(ip);
  }

  async list(ip: string) {
    const rules = await this.db.adminIpRule.findMany({ orderBy: { createdAt: 'asc' } });
    return { yourIp: ip, bootstrap: this.bootstrap(), rules, openToAll: config.ADMIN_OPEN };
  }

  async add(admin: AdminUser, cidr: string, label: string, ip?: string) {
    const c = normaliseCidr(cidr);
    if (await this.db.adminIpRule.findUnique({ where: { cidr: c } })) throw new ConflictException('Bu ünvan artıq siyahıdadır');
    const r = await this.db.adminIpRule.create({ data: { cidr: c, label, createdById: admin.id } });
    await this.load();
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'admin_network.added', { cidr: c, label });
    return r;
  }

  async remove(admin: AdminUser, id: string, ip: string) {
    const rule = await this.db.adminIpRule.findUnique({ where: { id } });
    if (!rule) throw new NotFoundException('Qayda tapılmadı');
    const rest = await this.db.adminIpRule.findMany({ where: { id: { not: id } }, select: { cidr: true } });
    const stillAllowed = ipAllowList([...this.bootstrap(), ...rest.map((r) => r.cidr)].join(','));
    if (!stillAllowed(ip)) throw new BadRequestException('Bu qaydanı silsəniz, öz girişiniz bağlanacaq. Əvvəlcə cari şəbəkənizi əlavə edin.');
    await this.db.adminIpRule.delete({ where: { id } });
    await this.load();
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'admin_network.removed', { cidr: rule.cidr, label: rule.label });
    return { ok: true };
  }
}
