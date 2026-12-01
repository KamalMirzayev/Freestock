import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Car, Dealer, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { POLICY } from '../common/config';
import { ageInDays, arrivalCutoff, periodOf } from '../common/time';
import { PhotoService } from '../photos/photo.service';
import { PrismaService } from '../prisma/prisma.service';
import { computeProgress, MIN_FREE_STOCK_AGE, TIERS, tierForAge } from '../tiers/tiers';

type Tx = Prisma.TransactionClient;

@Injectable()
export class FreeStockService {
  private readonly log = new Logger('FreeStock');
  constructor(private readonly db: PrismaService, private readonly audit: AuditService, private readonly photos: PhotoService) {}

  async progressFor(dealerId: string, tx: Tx = this.db, now = new Date()) {
    const sales = await tx.sale.findMany({ where: { dealerId, period: periodOf(now) }, select: { ageAtSale: true } });
    return computeProgress(sales.map((s) => s.ageAtSale));
  }

  private activeReservations(dealerId: string, tx: Tx = this.db) {
    return tx.reservation.findMany({ where: { dealerId, status: 'ACTIVE', expiresAt: { gt: new Date() } }, include: { car: true }, orderBy: { createdAt: 'asc' } });
  }

  async catalog(dealer: Dealer) {
    const now = new Date();
    const [progress, cars, mine, monthSales, unreadAnnouncements, photoFor] = await Promise.all([
      this.progressFor(dealer.id),
      this.db.car.findMany({
        where: { status: { in: ['AVAILABLE', 'RESERVED'] }, arrivalDate: { lte: arrivalCutoff(MIN_FREE_STOCK_AGE, now) } },
        include: { reservations: { where: { status: 'ACTIVE' }, select: { dealerId: true, expiresAt: true } } },
        orderBy: { arrivalDate: 'asc' },
      }),
      this.activeReservations(dealer.id),
      this.db.sale.count({ where: { dealerId: dealer.id, period: periodOf(now) } }),
      this.db.announcementRecipient.count({ where: { dealerId: dealer.id, readAt: null } }),
      this.photos.resolver(),
    ]);
    const tiers = TIERS.map((t) => ({ id: t.id, minAge: t.minAge, maxAge: t.maxAge, unlock: t.unlock, open: progress.open[t.id], cars: [] as unknown[] }));
    for (const c of cars) {
      const age = ageInDays(c.arrivalDate, now);
      const tier = tierForAge(age);
      if (!tier) continue;
      const bucket = tiers.find((t) => t.id === tier.id)!;
      if (!bucket.open) {
        // Locked tiers: no id, VIN or price leaves the server.
        bucket.cars.push({ brand: c.brand, model: c.model, trim: c.trim, year: c.year, color: c.color, age, locked: true, photoUrl: photoFor(c.brand, c.model, c.year)?.url ?? null });
        continue;
      }
      const res = c.reservations[0];
      bucket.cars.push({
        id: c.id, brand: c.brand, model: c.model, trim: c.trim, year: c.year, color: c.color, mileageKm: c.mileageKm,
        vinTail: c.vin.slice(-6), age, photoUrl: photoFor(c.brand, c.model, c.year)?.url ?? null, photoCredit: photoFor(c.brand, c.model, c.year)?.credit ?? null,
        price: Number(c.price), promo1Price: Number(c.promo1Price), promo2Price: Number(c.promo2Price),
        previousPromo2Price: c.previousPrice ? Number(c.previousPrice) : null,
        status: c.status === 'RESERVED' ? (res?.dealerId === dealer.id ? 'RESERVED_BY_ME' : 'RESERVED') : 'AVAILABLE',
        reservationExpiresAt: res?.dealerId === dealer.id ? res.expiresAt : undefined,
      });
    }
    return {
      dealer: { id: dealer.id, name: dealer.name },
      period: periodOf(now),
      progress,
      monthSales,
      unreadAnnouncements,
      reservations: { active: mine.length, max: POLICY.maxActiveReservations, hours: POLICY.reservationHours, items: mine.map((r) => ({ id: r.id, carId: r.carId, model: [r.car.brand, r.car.model, r.car.trim].filter(Boolean).join(' '), expiresAt: r.expiresAt })) },
      tiers,
    };
  }

  async reserve(dealer: Dealer, carId: string, ip?: string) {
    const r = await this.db.$transaction(async (tx) => {
      // Serialise reservations per dealer so the 2-reservation limit cannot be raced.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${dealer.id}))`;
      const active = await tx.reservation.count({ where: { dealerId: dealer.id, status: 'ACTIVE', expiresAt: { gt: new Date() } } });
      if (active >= POLICY.maxActiveReservations) throw new ConflictException(`Eyni anda maksimum ${POLICY.maxActiveReservations} rezerv ola bilər`);
      const car = await tx.car.findUnique({ where: { id: carId } });
      if (!car) throw new NotFoundException('Maşın tapılmadı');
      const age = ageInDays(car.arrivalDate);
      const tier = tierForAge(age);
      if (!tier) throw new BadRequestException('Bu maşın free stock-da deyil');
      const progress = await this.progressFor(dealer.id, tx);
      if (!progress.open[tier.id]) throw new ForbiddenException('Bu bölmə sizin üçün hələ kilidlidir');
      const taken = await tx.car.updateMany({ where: { id: car.id, status: 'AVAILABLE' }, data: { status: 'RESERVED' } });
      if (taken.count !== 1) throw new ConflictException('Bu maşın artıq rezerv olunub');
      return tx.reservation.create({
        data: { carId: car.id, dealerId: dealer.id, ageAtReserve: age, expiresAt: new Date(Date.now() + POLICY.reservationHours * 3_600_000) },
        include: { car: true },
      });
    });
    await this.audit.record({ type: 'DEALER', id: dealer.id, label: dealer.name, ip }, 'reservation.created', { reservationId: r.id, vin: r.car.vin, age: r.ageAtReserve });
    return { id: r.id, expiresAt: r.expiresAt };
  }

  async cancel(dealer: Dealer, reservationId: string, ip?: string) {
    const r = await this.db.$transaction(async (tx) => {
      const res = await tx.reservation.findUnique({ where: { id: reservationId }, include: { car: true } });
      if (!res || res.dealerId !== dealer.id) throw new NotFoundException('Rezerv tapılmadı');
      const upd = await tx.reservation.updateMany({ where: { id: res.id, status: 'ACTIVE' }, data: { status: 'CANCELLED', decidedAt: new Date() } });
      if (upd.count !== 1) throw new ConflictException('Rezerv artıq aktiv deyil');
      await tx.car.updateMany({ where: { id: res.carId, status: 'RESERVED' }, data: { status: 'AVAILABLE' } });
      return res;
    });
    await this.audit.record({ type: 'DEALER', id: dealer.id, label: dealer.name, ip }, 'reservation.cancelled', { reservationId: r.id, vin: r.car.vin });
    return { ok: true };
  }

  /** Releases reservations older than 48 hours. Runs every minute. */
  @Cron(CronExpression.EVERY_MINUTE)
  async expireDue() {
    const due = await this.db.reservation.findMany({ where: { status: 'ACTIVE', expiresAt: { lte: new Date() } }, include: { car: true } });
    for (const r of due) {
      const done = await this.db.$transaction(async (tx) => {
        const u = await tx.reservation.updateMany({ where: { id: r.id, status: 'ACTIVE' }, data: { status: 'EXPIRED', decidedAt: new Date() } });
        if (u.count) await tx.car.updateMany({ where: { id: r.carId, status: 'RESERVED' }, data: { status: 'AVAILABLE' } });
        return u.count;
      });
      if (done) await this.audit.record({ type: 'SYSTEM', label: 'Sistem' }, 'reservation.expired', { reservationId: r.id, vin: r.car.vin });
    }
    if (due.length) this.log.log(`expired ${due.length} reservation(s)`);
  }

  /** Housekeeping: drop stale login challenges and old sessions. */
  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async cleanup() {
    const weekAgo = new Date(Date.now() - 7 * 86_400_000);
    await this.db.loginChallenge.deleteMany({ where: { expiresAt: { lt: weekAgo } } });
    await this.db.session.deleteMany({ where: { expiresAt: { lt: weekAgo } } });
  }
}

export type CarRow = Car;
