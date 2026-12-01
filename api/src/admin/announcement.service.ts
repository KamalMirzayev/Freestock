import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AdminUser, Dealer } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { ageInDays } from '../common/time';
import { FreeStockService } from '../dealer/free-stock.service';
import { PrismaService } from '../prisma/prisma.service';
import { SmsService } from '../sms/sms.service';
import { tierForAge } from '../tiers/tiers';

export interface AnnouncementInput { title: string; body: string; carIds: string[]; dealerIds: string[] | 'ALL'; sms: boolean }

@Injectable()
export class AnnouncementService {
  private readonly log = new Logger('Announcements');
  constructor(private readonly db: PrismaService, private readonly sms: SmsService, private readonly audit: AuditService, private readonly freeStock: FreeStockService) {}

  async create(admin: AdminUser, input: AnnouncementInput, ip?: string) {
    const dealers = await this.db.dealer.findMany({ where: { active: true, ...(input.dealerIds === 'ALL' ? {} : { id: { in: input.dealerIds } }) }, select: { id: true, phone: true } });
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
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'announcement.sent', { id: a.id, title: a.title, recipients: dealers.length, cars: input.carIds.length, sms: input.sms, smsFailed });
    return { id: a.id, recipients: dealers.length, smsFailed };
  }

  async list() {
    const list = await this.db.announcement.findMany({
      orderBy: { createdAt: 'desc' }, take: 100,
      include: { cars: { include: { car: { select: { brand: true, model: true, trim: true, vin: true } } } }, recipients: { select: { readAt: true } } },
    });
    return list.map((a) => ({
      id: a.id, title: a.title, body: a.body, toAll: a.toAll, sms: a.sms, createdBy: a.createdBy, createdAt: a.createdAt,
      cars: a.cars.map((c) => ({ brand: c.car.brand, model: c.car.model, trim: c.car.trim, vin: c.car.vin })),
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
