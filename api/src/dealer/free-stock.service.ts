import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Car, Dealer, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { config, POLICY } from '../common/config';
import { escapeHtml, mailHtml, NotifyService } from '../notify/notify.service';
import { SmsService } from '../sms/sms.service';
import { ageInDays, arrivalCutoff, bakuDate, periodOf } from '../common/time';
import { PhotoService } from '../photos/photo.service';
import { PrismaService } from '../prisma/prisma.service';
import { computeProgress, MIN_FREE_STOCK_AGE, nextUnlock, TIERS, tierForAge } from '../tiers/tiers';
import ExcelJS from 'exceljs';
import { canonicalBrand } from '../stock/brands';

type Tx = Prisma.TransactionClient;

@Injectable()
export class FreeStockService {
  private readonly log = new Logger('FreeStock');
  constructor(private readonly db: PrismaService, private readonly audit: AuditService, private readonly photos: PhotoService, private readonly notify: NotifyService, private readonly sms: SmsService) {}

  async progressFor(dealerId: string, tx: Tx = this.db, now = new Date()) {
    const sales = await tx.sale.findMany({ where: { dealerId, period: periodOf(now) }, select: { ageAtSale: true } });
    return computeProgress(sales.map((s) => s.ageAtSale));
  }

  private activeReservations(dealerId: string, tx: Tx = this.db) {
    return tx.reservation.findMany({ where: { dealerId, status: 'ACTIVE', expiresAt: { gt: new Date() } }, include: { car: true }, orderBy: { createdAt: 'asc' } });
  }

  async catalog(dealer: Dealer) {
    const now = new Date();
    const [progress, cars, mine, monthSales, unreadAnnouncements, photoFor, favs, waitlist] = await Promise.all([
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
      this.db.favorite.findMany({ where: { dealerId: dealer.id }, select: { carId: true } }),
      this.db.waitlistEntry.count({ where: { dealerId: dealer.id } }),
    ]);
    const favSet = new Set(favs.map((f) => f.carId));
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
        favorite: favSet.has(c.id),
      });
    }
    return {
      dealer: { id: dealer.id, name: dealer.name },
      period: periodOf(now),
      progress,
      nextUnlock: nextUnlock(progress),
      target: dealer.monthlyTarget ?? null,
      favorites: favSet.size,
      waitlist,
      monthSales,
      unreadAnnouncements,
      reservations: { active: mine.length, max: POLICY.maxActiveReservations, hours: POLICY.reservationHours, items: mine.map((r) => ({ id: r.id, carId: r.carId, model: [r.car.brand, r.car.model, r.car.trim].filter(Boolean).join(' '), expiresAt: r.expiresAt, extensionRequested: !!r.extensionRequestedAt, extended: !!r.extendedAt })) },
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
    void this.tellManager(dealer, 'Yeni rezerv sorğusu', [
      `${dealer.name} rezerv etdi: ${[r.car.brand, r.car.model, r.car.trim].filter(Boolean).join(' ')} (${r.car.year}), VIN ${r.car.vin}.`,
      `Stokda ${r.ageAtReserve} gün. Rezerv ${bakuDate(r.expiresAt)} tarixində, ${POLICY.reservationHours} saat sonra bitir.`,
    ]);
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

  /** E-mail to the dealer's account manager and a post in the sales Teams channel. Never throws. */
  private async tellManager(dealer: Dealer, title: string, lines: string[]) {
    try {
      const am = await this.db.adminUser.findUnique({ where: { id: dealer.accountManagerId }, select: { email: true, active: true } });
      const link = `${config.PUBLIC_URL.replace(/\/$/, '')}/admin`;
      await Promise.all([
        am?.active ? this.notify.mail([am.email], `Free Stock: ${title} · ${dealer.name}`, mailHtml(title, lines.map((l) => `<p style="margin:0 0 8px">${escapeHtml(l)}</p>`).join(''), { href: link, text: 'Admin paneli aç' })) : null,
        this.notify.teams(`${title} · ${dealer.name}`, lines, link),
      ]);
    } catch (e) {
      this.log.error(`manager notice failed: ${(e as Error).message}`);
    }
  }

  /** The dealer asks for the one-time 24-hour extension; an admin decides. */
  async requestExtension(dealer: Dealer, id: string, ip?: string) {
    const r = await this.db.reservation.findUnique({ where: { id }, include: { car: true } });
    if (!r || r.dealerId !== dealer.id) throw new NotFoundException('Rezerv tapılmadı');
    if (r.status !== 'ACTIVE' || r.expiresAt <= new Date()) throw new ConflictException('Rezerv artıq aktiv deyil');
    if (r.extensionRequestedAt || r.extendedAt) throw new ConflictException('Uzatma hər rezerv üçün yalnız bir dəfə istənə bilər');
    await this.db.reservation.update({ where: { id }, data: { extensionRequestedAt: new Date() } });
    await this.audit.record({ type: 'DEALER', id: dealer.id, label: dealer.name, ip }, 'reservation.extension_requested', { reservationId: id, vin: r.car.vin });
    void this.tellManager(dealer, 'Rezervin uzadılması istənir', [`${dealer.name} rezervi ${POLICY.extensionHours} saat uzatmaq istəyir: ${[r.car.brand, r.car.model, r.car.trim].filter(Boolean).join(' ')}, VIN ${r.car.vin}.`]);
    return { ok: true };
  }

  // ---------- Favorites ----------
  async addFavorite(dealer: Dealer, carId: string) {
    const car = await this.db.car.findUnique({ where: { id: carId } });
    if (!car || !['AVAILABLE', 'RESERVED'].includes(car.status)) throw new NotFoundException('Maşın tapılmadı');
    const tier = tierForAge(ageInDays(car.arrivalDate));
    if (!tier || !(await this.progressFor(dealer.id)).open[tier.id]) throw new ForbiddenException('Bu bölmə sizin üçün hələ kilidlidir');
    if ((await this.db.favorite.count({ where: { dealerId: dealer.id } })) >= POLICY.maxFavorites) throw new ConflictException(`Ən çox ${POLICY.maxFavorites} maşın seçə bilərsiniz`);
    await this.db.favorite.upsert({ where: { dealerId_carId: { dealerId: dealer.id, carId } }, create: { dealerId: dealer.id, carId }, update: {} });
    return { ok: true };
  }
  async removeFavorite(dealer: Dealer, carId: string) {
    await this.db.favorite.deleteMany({ where: { dealerId: dealer.id, carId } });
    return { ok: true };
  }

  // ---------- Waitlist ----------
  async waitlist(dealer: Dealer) {
    const [list, models] = await Promise.all([
      this.db.waitlistEntry.findMany({ where: { dealerId: dealer.id }, orderBy: { createdAt: 'desc' }, include: { _count: { select: { hits: true } } } }),
      this.db.car.findMany({ distinct: ['brand', 'model', 'trim'], select: { brand: true, model: true, trim: true }, orderBy: [{ brand: 'asc' }, { model: 'asc' }, { trim: 'asc' }] }),
    ]);
    return { items: list.map((e) => ({ id: e.id, brand: e.brand, model: e.model, trim: e.trim, createdAt: e.createdAt, found: e._count.hits })), models };
  }
  async addWaitlist(dealer: Dealer, raw: { brand: string; model: string; trim: string }) {
    const brand = canonicalBrand(raw.brand);
    if (!brand) throw new BadRequestException('Marka dəstəklənmir');
    const input = { brand, model: raw.model, trim: raw.trim };
    if ((await this.db.waitlistEntry.count({ where: { dealerId: dealer.id } })) >= POLICY.maxWaitlist) throw new ConflictException(`Ən çox ${POLICY.maxWaitlist} model izləyə bilərsiniz`);
    const exists = await this.db.waitlistEntry.findUnique({ where: { dealerId_brand_model_trim: { dealerId: dealer.id, ...input } } });
    if (exists) throw new ConflictException('Bu model artıq siyahınızdadır');
    const e = await this.db.waitlistEntry.create({ data: { dealerId: dealer.id, ...input } });
    return { id: e.id };
  }
  async removeWaitlist(dealer: Dealer, id: string) {
    const r = await this.db.waitlistEntry.deleteMany({ where: { id, dealerId: dealer.id } });
    if (!r.count) throw new NotFoundException();
    return { ok: true };
  }

  // ---------- History ----------
  /** The dealer's own sales and reservations over the last `months` months. No cost data. */
  async history(dealer: Dealer, months = 12) {
    const since = new Date(Date.now() - months * 31 * 86_400_000);
    const [sales, reservations] = await Promise.all([
      this.db.sale.findMany({ where: { dealerId: dealer.id, soldAt: { gte: since } }, include: { car: true }, orderBy: { soldAt: 'desc' } }),
      this.db.reservation.findMany({ where: { dealerId: dealer.id, createdAt: { gte: since } }, include: { car: true }, orderBy: { createdAt: 'desc' } }),
    ]);
    const byMonth = new Map<string, { period: string; sold: number; value: number; reservations: number }>();
    for (const s of sales) { const m = byMonth.get(s.period) ?? { period: s.period, sold: 0, value: 0, reservations: 0 }; m.sold++; m.value += Number(s.dealerPrice); byMonth.set(s.period, m); }
    for (const r of reservations) { const p = periodOf(r.createdAt); const m = byMonth.get(p) ?? { period: p, sold: 0, value: 0, reservations: 0 }; m.reservations++; byMonth.set(p, m); }
    const name = (c: { brand: string; model: string; trim: string }) => [c.brand, c.model, c.trim].filter(Boolean).join(' ');
    return {
      months: [...byMonth.values()].sort((a, b) => b.period.localeCompare(a.period)),
      sales: sales.map((s) => ({ soldAt: s.soldAt, period: s.period, car: name(s.car), year: s.car.year, vin: s.car.vin, ageAtSale: s.ageAtSale, tier: tierForAge(s.ageAtSale)?.id ?? null, dealerPrice: Number(s.dealerPrice) })),
      reservations: reservations.map((r) => ({ createdAt: r.createdAt, car: name(r.car), year: r.car.year, vin: r.car.vin, status: r.status, endedAt: r.decidedAt ?? (r.status === 'ACTIVE' ? null : r.expiresAt), note: r.note })),
    };
  }

  async historyXlsx(dealer: Dealer) {
    const h = await this.history(dealer, 24);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Group Motors Free Stock';
    const safe = (v: unknown) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
    const sheet = (title: string, cols: [string, string, number][], rows: Record<string, unknown>[]) => {
      const ws = wb.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] });
      ws.columns = cols.map(([header, key, width]) => ({ header, key, width }));
      ws.getRow(1).font = { bold: true };
      for (const r of rows) ws.addRow(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, safe(v)])));
    };
    const ST: Record<string, string> = { ACTIVE: 'Aktiv', APPROVED: 'Satıldı', REJECTED: 'Rədd edildi', EXPIRED: 'Vaxtı bitdi', CANCELLED: 'Ləğv etdiniz' };
    sheet('Aylar', [['Ay', 'period', 10], ['Satış', 'sold', 8], ['Satış dəyəri, ₼', 'value', 16], ['Rezerv', 'reservations', 9]], h.months);
    sheet('Satışlar', [['Tarix', 'date', 12], ['Maşın', 'car', 34], ['İl', 'year', 6], ['VIN', 'vin', 20], ['Stokda gün', 'ageAtSale', 11], ['Diler qiyməti, ₼', 'dealerPrice', 16]], h.sales.map((s) => ({ ...s, date: bakuDate(s.soldAt) })));
    sheet('Rezervlər', [['Tarix', 'date', 12], ['Maşın', 'car', 34], ['İl', 'year', 6], ['VIN', 'vin', 20], ['Nəticə', 'st', 14], ['Qeyd', 'note', 30]], h.reservations.map((r) => ({ ...r, date: bakuDate(r.createdAt), st: ST[r.status] })));
    return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), name: `free-stock-tarixce-${dealer.voen}.xlsx` };
  }

  // ---------- Customer offer ----------
  /** Data for the printable customer offer. Only the showroom price, never Promo prices. */
  async offer(dealer: Dealer, carId: string) {
    const car = await this.db.car.findUnique({ where: { id: carId } });
    if (!car || !['AVAILABLE', 'RESERVED'].includes(car.status)) throw new NotFoundException('Maşın tapılmadı');
    const tier = tierForAge(ageInDays(car.arrivalDate));
    if (!tier || !(await this.progressFor(dealer.id)).open[tier.id]) throw new ForbiddenException('Bu bölmə sizin üçün hələ kilidlidir');
    const photo = (await this.photos.resolver())(car.brand, car.model, car.year);
    await this.audit.record({ type: 'DEALER', id: dealer.id, label: dealer.name }, 'offer.created', { vin: car.vin });
    return {
      dealer: { name: dealer.name, contactName: dealer.contactName, phone: dealer.phone },
      car: { brand: car.brand, model: car.model, trim: car.trim, year: car.year, color: car.color, mileageKm: car.mileageKm, vin: car.vin, price: Number(car.price), photoUrl: photo?.url ?? null, photoCredit: photo?.credit ?? null },
    };
  }

  /** SMS reminder a few hours before a reservation lapses. Runs every 5 minutes. */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async warnExpiring() {
    const soon = new Date(Date.now() + POLICY.reservationWarnHours * 3_600_000);
    const due = await this.db.reservation.findMany({ where: { status: 'ACTIVE', warnedAt: null, expiresAt: { gt: new Date(), lte: soon } }, include: { car: true, dealer: true } });
    for (const r of due) {
      const u = await this.db.reservation.updateMany({ where: { id: r.id, warnedAt: null }, data: { warnedAt: new Date() } });
      if (!u.count || !r.dealer.active) continue;
      const canExtend = !r.extensionRequestedAt && !r.extendedAt;
      try {
        await this.sms.send(r.dealer.phone, `Group Motors: ${r.car.brand} ${r.car.model} rezerviniz ${POLICY.reservationWarnHours} saat sonra bitir.${canExtend ? ' Uzatmaq ucun portala daxil olun.' : ''} diler.groupmotors.az`);
      } catch { /* logged by SmsService */ }
    }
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
