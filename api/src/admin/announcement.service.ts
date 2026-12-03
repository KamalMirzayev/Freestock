import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AdminUser, Dealer } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { ageInDays } from '../common/time';
import { FreeStockService } from '../dealer/free-stock.service';
import { PrismaService } from '../prisma/prisma.service';
import { SmsService } from '../sms/sms.service';
import { computeProgress, tierForAge } from '../tiers/tiers';
import { dealerStats, monthStart, nextPeriod } from '../reports/reports.service';
import { periodOf } from '../common/time';

export interface AnnouncementInput { title: string; body: string; carIds: string[]; dealerIds: string[] | 'ALL' | Segment; sms: boolean }

export const SEGMENTS = {
  ALL: 'Bütün aktiv dilerlər',
  MINE: 'Mənim dilerlərim (account menecer)',
  NO_SALES: 'Bu ay satışı olmayanlar',
  ONLY_90: 'Yalnız 90+ açıq olanlar',
  OPEN_70: '70–90 açıq olanlar',
  OPEN_50: '50–70 açıq olanlar',
  OPEN_30: 'Bütün bölmələri açıq olanlar',
  BEHIND_TARGET: 'Aylıq hədəfdən geri qalanlar',
  RISKY: 'Riskli dilerlər (tez-tez ləğv edən)',
} as const;
export type Segment = keyof typeof SEGMENTS;

/** Which dealers fall in a segment. Pure for unit tests. */
export function inSegment(
  seg: Segment, d: { id: string; accountManagerId: string; monthlyTarget: number | null }, adminId: string,
  saleAges: number[], risky: boolean,
): boolean {
  const p = computeProgress(saleAges);
  switch (seg) {
    case 'ALL': return true;
    case 'MINE': return d.accountManagerId === adminId;
    case 'NO_SALES': return saleAges.length === 0;
    case 'ONLY_90': return !p.open[70];
    case 'OPEN_70': return p.open[70];
    case 'OPEN_50': return p.open[50];
    case 'OPEN_30': return p.open[30];
    case 'BEHIND_TARGET': return !!d.monthlyTarget && saleAges.length < d.monthlyTarget;
    case 'RISKY': return risky;
  }
}

@Injectable()
export class AnnouncementService {
  private readonly log = new Logger('Announcements');
  constructor(private readonly db: PrismaService, private readonly sms: SmsService, private readonly audit: AuditService, private readonly freeStock: FreeStockService) {}

  /** Active dealers per segment, for the current Baku month. */
  async segmentMembers(admin: AdminUser): Promise<Record<Segment, string[]>> {
    const period = periodOf(new Date());
    const [dealers, sales, reservations] = await Promise.all([
      this.db.dealer.findMany({ where: { active: true }, select: { id: true, name: true, voen: true, active: true, accountManagerId: true, monthlyTarget: true } }),
      this.db.sale.findMany({ where: { period }, select: { dealerId: true, ageAtSale: true, dealerPrice: true } }),
      this.db.reservation.findMany({ where: { createdAt: { gte: monthStart(period), lt: monthStart(nextPeriod(period)) } }, select: { dealerId: true, status: true, createdAt: true, decidedAt: true, expiresAt: true } }),
    ]);
    const risky = new Set(dealerStats(dealers, reservations, sales.map((s) => ({ dealerId: s.dealerId, dealerPrice: Number(s.dealerPrice) }))).filter((x) => x.risk).map((x) => x.dealerId));
    const out = Object.fromEntries(Object.keys(SEGMENTS).map((k) => [k, [] as string[]])) as Record<Segment, string[]>;
    for (const d of dealers) {
      const ages = sales.filter((s) => s.dealerId === d.id).map((s) => s.ageAtSale);
      for (const seg of Object.keys(SEGMENTS) as Segment[]) if (inSegment(seg, d, admin.id, ages, risky.has(d.id))) out[seg].push(d.id);
    }
    return out;
  }

  async segments(admin: AdminUser) {
    const m = await this.segmentMembers(admin);
    return (Object.keys(SEGMENTS) as Segment[]).map((id) => ({ id, label: SEGMENTS[id], count: m[id].length }));
  }

  async create(admin: AdminUser, input: AnnouncementInput, ip?: string) {
    const segment = typeof input.dealerIds === 'string' && input.dealerIds !== 'ALL' ? input.dealerIds : null;
    const ids = segment ? (await this.segmentMembers(admin))[segment] : input.dealerIds === 'ALL' ? null : (input.dealerIds as string[]);
    const dealers = await this.db.dealer.findMany({ where: { active: true, ...(ids ? { id: { in: ids } } : {}) }, select: { id: true, phone: true } });
    if (!dealers.length) throw new BadRequestException('Alıcı diler seçilməyib');
    if (input.carIds.length && (await this.db.car.count({ where: { id: { in: input.carIds } } })) !== input.carIds.length) throw new BadRequestException('Seçilmiş maşınlardan biri tapılmadı');
    const a = await this.db.announcement.create({
      data: {
        title: input.title, body: input.body, toAll: input.dealerIds === 'ALL', sms: input.sms, createdById: admin.id, createdBy: admin.name,
        cars: { create: input.carIds.map((carId) => ({ carId })) },
        recipients: { create: dealers.map((d) => ({ dealerId: d.id })) },
      },
    });
    let smsFailed = 0;
    if (input.sms) {
      const text = `Group Motors Free Stock: ${input.title}. Etrafli: diler.groupmotors.az`;
      for (const d of dealers) {
        try { await this.sms.send(d.phone, text); } catch { smsFailed++; }
      }
      if (smsFailed) this.log.warn(`announcement ${a.id}: ${smsFailed} SMS failed`);
    }
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'announcement.sent', { id: a.id, title: a.title, segment, recipients: dealers.length, cars: input.carIds.length, sms: input.sms, smsFailed });
    return { id: a.id, recipients: dealers.length, smsFailed };
  }

  /** Edits the text (and optionally the cars). Recipients stay; no SMS is resent; dealers see it as unread again. */
  async update(admin: AdminUser, id: string, input: { title: string; body: string; carIds?: string[] }, ip?: string) {
    const a = await this.db.announcement.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Elan tapılmadı');
    if (input.carIds?.length && (await this.db.car.count({ where: { id: { in: input.carIds } } })) !== input.carIds.length) throw new BadRequestException('Seçilmiş maşınlardan biri tapılmadı');
    await this.db.$transaction([
      this.db.announcement.update({ where: { id }, data: { title: input.title, body: input.body } }),
      ...(input.carIds ? [this.db.announcementCar.deleteMany({ where: { announcementId: id } }), this.db.announcementCar.createMany({ data: input.carIds.map((carId) => ({ announcementId: id, carId })) })] : []),
      this.db.announcementRecipient.updateMany({ where: { announcementId: id }, data: { readAt: null } }),
    ]);
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'announcement.edited', { id, titleFrom: a.title, title: input.title, cars: input.carIds?.length });
    return { ok: true };
  }

  /** Removes the announcement for every dealer. */
  async remove(admin: AdminUser, id: string, ip?: string) {
    const a = await this.db.announcement.delete({ where: { id } }).catch(() => null);
    if (!a) throw new NotFoundException('Elan tapılmadı');
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'announcement.deleted', { id, title: a.title });
    return { ok: true };
  }

  async list() {
    const list = await this.db.announcement.findMany({
      orderBy: { createdAt: 'desc' }, take: 100,
      include: { cars: { include: { car: { select: { brand: true, model: true, trim: true, vin: true } } } }, recipients: { select: { readAt: true } } },
    });
    return list.map((a) => ({
      id: a.id, title: a.title, body: a.body, toAll: a.toAll, sms: a.sms, createdBy: a.createdBy, createdAt: a.createdAt,
      cars: a.cars.map((c) => ({ id: c.carId, brand: c.car.brand, model: c.car.model, trim: c.car.trim, vin: c.car.vin })),
      recipients: a.recipients.length, read: a.recipients.filter((r) => r.readAt).length,
    }));
  }

  /** Dealer view. Cars in tiers still locked for this dealer show no price. */
  async forDealer(dealer: Dealer) {
    const [rows, progress] = await Promise.all([
      this.db.announcementRecipient.findMany({
        where: { dealerId: dealer.id }, orderBy: { announcement: { createdAt: 'desc' } }, take: 50,
        include: { announcement: { include: { cars: { include: { car: true } } } } },
      }),
      this.freeStock.progressFor(dealer.id),
    ]);
    return rows.map((r) => ({
      id: r.announcementId, title: r.announcement.title, body: r.announcement.body, createdAt: r.announcement.createdAt, readAt: r.readAt,
      cars: r.announcement.cars.map(({ car }) => {
        const age = ageInDays(car.arrivalDate);
        const tier = tierForAge(age);
        const open = !!tier && progress.open[tier.id] && car.status !== 'SOLD' && car.status !== 'REMOVED';
        return {
          brand: car.brand, model: car.model, trim: car.trim, year: car.year, age, tier: tier?.id ?? null, open, sold: car.status === 'SOLD',
          price: open ? Number(car.price) : null, promo1Price: open ? Number(car.promo1Price) : null, promo2Price: open ? Number(car.promo2Price) : null,
          previousPromo2Price: open && car.previousPrice ? Number(car.previousPrice) : null,
        };
      }),
    }));
  }

  async markRead(dealer: Dealer, id: string) {
    const r = await this.db.announcementRecipient.updateMany({ where: { announcementId: id, dealerId: dealer.id, readAt: null }, data: { readAt: new Date() } });
    if (!r.count && !(await this.db.announcementRecipient.findUnique({ where: { announcementId_dealerId: { announcementId: id, dealerId: dealer.id } } }))) throw new NotFoundException();
    return { ok: true };
  }

  unreadCount(dealerId: string) {
    return this.db.announcementRecipient.count({ where: { dealerId, readAt: null } });
  }
}
