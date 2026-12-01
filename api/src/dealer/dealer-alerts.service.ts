import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Dealer } from '@prisma/client';
import { ageInDays, arrivalCutoff } from '../common/time';
import { PrismaService } from '../prisma/prisma.service';
import { SmsService } from '../sms/sms.service';
import { MIN_FREE_STOCK_AGE, tierForAge } from '../tiers/tiers';
import { FreeStockService } from './free-stock.service';

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** Does a car satisfy a waitlist entry? An empty trim means any trim. Pure for tests. */
export function matchesWaitlist(e: { brand: string; model: string; trim: string }, c: { brand: string; model: string; trim: string }) {
  return norm(e.brand) === norm(c.brand) && norm(e.model) === norm(c.model) && (!e.trim || norm(e.trim) === norm(c.trim));
}

const carName = (c: { brand: string; model: string; trim: string }) => [c.brand, c.model, c.trim].filter(Boolean).join(' ');

/**
 * Automatic dealer notices: price drops on watched cars, and waitlisted models arriving in the
 * dealer's open free-stock tiers. Each notice is an in-app announcement from "Sistem" plus an SMS.
 */
@Injectable()
export class DealerAlertsService {
  private readonly log = new Logger('DealerAlerts');
  constructor(private readonly db: PrismaService, private readonly sms: SmsService, private readonly freeStock: FreeStockService) {}

  async afterStockChange(droppedCarIds: string[]) {
    await this.priceDropped(droppedCarIds);
    await this.scanWaitlist();
  }

  private async notice(dealer: Dealer, title: string, body: string, carIds: string[], smsText: string) {
    await this.db.announcement.create({
      data: {
        title, body, toAll: false, sms: true, createdById: 'SYSTEM', createdBy: 'Sistem',
        cars: { create: carIds.slice(0, 50).map((carId) => ({ carId })) }, recipients: { create: [{ dealerId: dealer.id }] },
      },
    });
    try { await this.sms.send(dealer.phone, smsText); } catch { /* logged by SmsService; the in-app notice stays */ }
  }

  /** Dealers watching a car whose dealer price (Promo 2) went down. */
  async priceDropped(carIds: string[]) {
    if (!carIds.length) return 0;
    const favs = await this.db.favorite.findMany({ where: { carId: { in: carIds }, dealer: { active: true }, car: { status: { in: ['AVAILABLE', 'RESERVED'] } } }, include: { car: true, dealer: true } });
    const byDealer = new Map<string, typeof favs>();
    for (const f of favs) byDealer.set(f.dealerId, [...(byDealer.get(f.dealerId) ?? []), f]);
    for (const list of byDealer.values()) {
      const names = list.map((f) => carName(f.car));
      await this.notice(list[0].dealer, 'Seçdiyiniz maşının qiyməti endirildi', `Seçilmişlərinizdəki ${list.length > 1 ? 'maşınların' : 'maşının'} diler qiyməti endirildi: ${names.join(', ')}.`, list.map((f) => f.carId),
        `Group Motors: secilmis masinin qiymeti endirildi (${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ''}). diler.groupmotors.az`);
    }
    return byDealer.size;
  }

  /** Every morning, and after each stock import. */
  @Cron('0 0 9 * * *', { timeZone: 'Asia/Baku' })
  async dailyWaitlist() {
    try { await this.scanWaitlist(); } catch (e) { this.log.error(`waitlist scan failed: ${(e as Error).message}`); }
  }

  /** Reports each matching car once per waitlist entry, and only when its tier is open for the dealer. */
  async scanWaitlist() {
    const entries = await this.db.waitlistEntry.findMany({ where: { dealer: { active: true } }, include: { dealer: true, hits: { select: { carId: true } } } });
    if (!entries.length) return 0;
    const now = new Date();
    const cars = await this.db.car.findMany({ where: { status: 'AVAILABLE', arrivalDate: { lte: arrivalCutoff(MIN_FREE_STOCK_AGE, now) } } });
    const dealers = [...new Set(entries.map((e) => e.dealerId))];
    let notified = 0;
    for (const dealerId of dealers) {
      const mine = entries.filter((e) => e.dealerId === dealerId);
      const progress = await this.freeStock.progressFor(dealerId);
      const hits: { entryId: string; carId: string }[] = [];
      for (const e of mine) {
        const seen = new Set(e.hits.map((h) => h.carId));
        for (const c of cars) {
          const tier = tierForAge(ageInDays(c.arrivalDate, now));
          if (tier && progress.open[tier.id] && !seen.has(c.id) && matchesWaitlist(e, c)) hits.push({ entryId: e.id, carId: c.id });
        }
      }
      if (!hits.length) continue;
      await this.db.waitlistHit.createMany({ data: hits, skipDuplicates: true });
      const carIds = [...new Set(hits.map((h) => h.carId))];
      const names = [...new Set(carIds.map((id) => carName(cars.find((c) => c.id === id)!)))];
      await this.notice(mine[0].dealer, 'Gözlədiyiniz model free stock-dadır', `Gözləmə siyahınızdakı model free stock-da göründü: ${names.join(', ')}. Rezerv etmək üçün kataloqa baxın.`, carIds,
        `Group Motors: gozlediyiniz model free stock-dadir (${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ''}). diler.groupmotors.az`);
      notified++;
    }
    if (notified) this.log.log(`waitlist: notified ${notified} dealer(s)`);
    return notified;
  }
}
