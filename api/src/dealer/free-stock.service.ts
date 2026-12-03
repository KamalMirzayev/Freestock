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
import { SettingsService } from '../settings/settings.service';
import ExcelJS from 'exceljs';
import { canonicalBrand } from '../stock/brands';
import { dealerStats, RISK } from '../reports/reports.service';

type Tx = Prisma.TransactionClient;

@Injectable()
export class FreeStockService {
  private readonly log = new Logger('FreeStock');
  constructor(private readonly db: PrismaService, private readonly audit: AuditService, private readonly photos: PhotoService, private readonly notify: NotifyService, private readonly sms: SmsService, private readonly settings: SettingsService) {}

  async progressFor(dealerId: string, tx: Tx = this.db, now = new Date()) {
    const sales = await tx.sale.findMany({ where: { dealerId, period: periodOf(now) }, select: { ageAtSale: true } });
    return computeProgress(sales.map((s) => s.ageAtSale));
  }

  /**
   * Reservation limits for a dealer. A dealer who keeps reserving without buying (RISK over the last
   * 30 days) gets 1 reservation of 24 hours instead of 2 of 48, unless an admin exempted them.
   */
  async limitsFor(dealer: Pick<Dealer, 'id' | 'name' | 'voen' | 'active' | 'riskExempt'>, tx: Tx = this.db, now = new Date()) {
    const since = new Date(now.getTime() - POLICY.riskWindowDays * 86_400_000);
    const rs = await tx.reservation.findMany({ where: { dealerId: dealer.id, createdAt: { gte: since } }, select: { dealerId: true, status: true, createdAt: true, decidedAt: true, expiresAt: true } });
    const st = dealerStats([dealer], rs, [])[0];
    const restricted = st.risk && !dealer.riskExempt;
    return {
      max: restricted ? POLICY.riskMaxReservations : POLICY.maxActiveReservations,
      hours: restricted ? POLICY.riskReservationHours : POLICY.reservationHours,
      restricted, risky: st.risk, failed: st.cancelled + st.expired + st.rejected, conversion: st.conversion, windowDays: POLICY.riskWindowDays,
    };
  }

  private activeReservations(dealerId: string, tx: Tx = this.db) {
    return tx.reservation.findMany({ where: { dealerId, status: 'ACTIVE', expiresAt: { gt: new Date() } }, include: { car: true }, orderBy: { createdAt: 'asc' } });
  }

  async catalog(dealer: Dealer) {
    const now = new Date();
    const since = dealer.prevLoginAt;
    const [progress, cars, mine, monthSales, unreadAnnouncements, photoFor, favs, waitlist, limits, queue] = await Promise.all([
      this.progressFor(dealer.id),
      this.db.car.findMany({
        where: { status: { in: ['AVAILABLE', 'RESERVED'] }, arrivalDate: { lte: arrivalCutoff(MIN_FREE_STOCK_AGE, now) } },
        include: { reservations: { where: { status: 'ACTIVE' }, select: { dealerId: true, expiresAt: true } }, queue: { select: { dealerId: true }, orderBy: { createdAt: 'asc' } } },
        orderBy: { arrivalDate: 'asc' },
      }),
      this.activeReservations(dealer.id),
      this.db.sale.count({ where: { dealerId: dealer.id, period: periodOf(now) } }),
      this.db.announcementRecipient.count({ where: { dealerId: dealer.id, readAt: null } }),
      this.photos.resolver(),
      this.db.favorite.findMany({ where: { dealerId: dealer.id }, select: { carId: true } }),
      this.db.waitlistEntry.count({ where: { dealerId: dealer.id } }),
      this.limitsFor(dealer),
      this.db.queueEntry.count({ where: { dealerId: dealer.id } }),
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
        // Locked cars reveal nothing that identifies them (no brand, model, trim, colour or photo): only that a car of that age exists.
        bucket.cars.push({ brand: '', model: '', trim: '', year: c.year, color: '', age, locked: true, photoUrl: null, photoUrls: [] });
        continue;
      }
      const res = c.reservations[0];
      bucket.cars.push({
        id: c.id, brand: c.brand, model: c.model, trim: c.trim, year: c.year, color: c.color, mileageKm: c.mileageKm, location: c.location, condition: c.condition,
        vinTail: c.vin.slice(-6), age, photoUrl: photoFor(c.brand, c.model, c.year)?.url ?? null, photoUrls: photoFor(c.brand, c.model, c.year)?.urls ?? [], photoCredit: photoFor(c.brand, c.model, c.year)?.credit ?? null,
        price: Number(c.price), promo1Price: Number(c.promo1Price), promo2Price: Number(c.promo2Price),
        previousPromo2Price: c.previousPrice ? Number(c.previousPrice) : null,
        status: c.status === 'RESERVED' ? (res?.dealerId === dealer.id ? 'RESERVED_BY_ME' : 'RESERVED') : 'AVAILABLE',
        reservationExpiresAt: res?.dealerId === dealer.id ? res.expiresAt : undefined,
        favorite: favSet.has(c.id),
        // Arrived in free stock (30 days) or was added after the dealer's previous sign-in.
        isNew: !!since && Math.max(c.createdAt.getTime(), c.arrivalDate.getTime() + MIN_FREE_STOCK_AGE * 86_400_000) > since.getTime(),
        priceDroppedSinceVisit: !!since && !!c.previousPrice && !!c.priceChangedAt && c.priceChangedAt > since,
        queue: c.status === 'RESERVED' && res?.dealerId !== dealer.id ? { length: c.queue.length, position: c.queue.findIndex((q) => q.dealerId === dealer.id) + 1 || null } : undefined,
      });
    }
    const creditUrl = await this.settings.get('arzoom.creditUrl');
    return {
      dealer: { id: dealer.id, name: dealer.name },
      /** Arzoom credit application: a button on every open car; the partner code tells Arzoom which dealer sent it. */
      credit: creditUrl ? { url: creditUrl, partner: `freestock-${dealer.voen}` } : null,
      period: periodOf(now),
      progress,
      nextUnlock: nextUnlock(progress),
      target: dealer.monthlyTarget ?? null,
      favorites: favSet.size,
      waitlist,
      queued: queue,
      maxQueue: POLICY.maxQueuePerDealer,
      lastVisit: since,
      limits,
      savedSearches: dealer.savedSearches,
      monthSales,
      unreadAnnouncements,
      reservations: { active: mine.length, max: limits.max, hours: limits.hours, items: mine.map((r) => ({ id: r.id, carId: r.carId, model: [r.car.brand, r.car.model, r.car.trim].filter(Boolean).join(' '), expiresAt: r.expiresAt, extensionRequested: !!r.extensionRequestedAt, extended: !!r.extendedAt })) },
      tiers,
    };
  }

  async reserve(dealer: Dealer, carId: string, ip?: string) {
    const r = await this.db.$transaction(async (tx) => {
      // Serialise reservations per dealer so the 2-reservation limit cannot be raced.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${dealer.id}))`;
      const active = await tx.reservation.count({ where: { dealerId: dealer.id, status: 'ACTIVE', expiresAt: { gt: new Date() } } });
      const limits = await this.limitsFor(dealer, tx);
      if (active >= limits.max) throw new ConflictException(limits.restricted
        ? `Son ${limits.windowDays} gündə çox rezerv satışsız bitdiyi üçün limitiniz müvəqqəti ${limits.max} rezervdir`
        : `Eyni anda maksimum ${limits.max} rezerv ola bilər`);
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
        data: { carId: car.id, dealerId: dealer.id, ageAtReserve: age, expiresAt: new Date(Date.now() + limits.hours * 3_600_000) },
        include: { car: true },
      });
    });
    await this.db.queueEntry.deleteMany({ where: { carId, dealerId: dealer.id } });
    await this.audit.record({ type: 'DEALER', id: dealer.id, label: dealer.name, ip }, 'reservation.created', { reservationId: r.id, vin: r.car.vin, age: r.ageAtReserve });
    void this.tellManager(dealer, 'Yeni rezerv sorğusu', [
      `${dealer.name} rezerv etdi: ${[r.car.brand, r.car.model, r.car.trim].filter(Boolean).join(' ')} (${r.car.year}), VIN ${r.car.vin}.`,
      `Stokda ${r.ageAtReserve} gün. Rezerv ${bakuDate(r.expiresAt)} tarixində bitir.`,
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
    await this.promoteQueue(r.carId);
    return { ok: true };
  }

  // ---------- Backup queue ----------
  async joinQueue(dealer: Dealer, carId: string, ip?: string) {
    const car = await this.db.car.findUnique({ where: { id: carId }, include: { reservations: { where: { status: 'ACTIVE' }, select: { dealerId: true } }, queue: { select: { dealerId: true } } } });
    if (!car) throw new NotFoundException('Maşın tapılmadı');
    if (car.status !== 'RESERVED') throw new ConflictException('Maşın rezervdə deyil, birbaşa rezerv edə bilərsiniz');
    if (car.reservations.some((r) => r.dealerId === dealer.id)) throw new ConflictException('Bu maşın artıq sizin rezervinizdədir');
    const tier = tierForAge(ageInDays(car.arrivalDate));
    if (!tier || !(await this.progressFor(dealer.id)).open[tier.id]) throw new ForbiddenException('Bu bölmə sizin üçün hələ kilidlidir');
    if (car.queue.some((q) => q.dealerId === dealer.id)) throw new ConflictException('Artıq növbədəsiniz');
    if (car.queue.length >= POLICY.maxQueuePerCar) throw new ConflictException('Bu maşın üçün növbə doludur');
    if ((await this.db.queueEntry.count({ where: { dealerId: dealer.id } })) >= POLICY.maxQueuePerDealer) throw new ConflictException(`Eyni anda ən çox ${POLICY.maxQueuePerDealer} maşın üçün növbədə ola bilərsiniz`);
    await this.db.queueEntry.create({ data: { carId, dealerId: dealer.id } });
    await this.audit.record({ type: 'DEALER', id: dealer.id, label: dealer.name, ip }, 'queue.joined', { vin: car.vin, position: car.queue.length + 1 });
    return { position: car.queue.length + 1 };
  }

  async leaveQueue(dealer: Dealer, carId: string) {
    await this.db.queueEntry.deleteMany({ where: { carId, dealerId: dealer.id } });
    return { ok: true };
  }

  /**
   * When a reservation ends, the car goes to the first eligible dealer in line: active, tier open,
   * under their reservation limit. Ineligible entries are dropped. Never throws.
   */
  async promoteQueue(carId: string) {
    try {
      for (;;) {
        const next = await this.db.queueEntry.findFirst({ where: { carId }, orderBy: { createdAt: 'asc' }, include: { dealer: true, car: true } });
        if (!next) return null;
        const { dealer, car } = next;
        const out = await this.db.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${dealer.id}))`;
          await tx.queueEntry.delete({ where: { id: next.id } });
          if (!dealer.active || car.status !== 'AVAILABLE') return car.status !== 'AVAILABLE' ? 'STOP' : 'SKIP';
          const age = ageInDays(car.arrivalDate);
          const tier = tierForAge(age);
          if (!tier || !(await this.progressFor(dealer.id, tx)).open[tier.id]) return 'SKIP';
          const limits = await this.limitsFor(dealer, tx);
          if ((await tx.reservation.count({ where: { dealerId: dealer.id, status: 'ACTIVE', expiresAt: { gt: new Date() } } })) >= limits.max) return 'SKIP';
          const taken = await tx.car.updateMany({ where: { id: car.id, status: 'AVAILABLE' }, data: { status: 'RESERVED' } });
          if (taken.count !== 1) return 'STOP';
          return tx.reservation.create({ data: { carId: car.id, dealerId: dealer.id, ageAtReserve: age, fromQueue: true, expiresAt: new Date(Date.now() + limits.hours * 3_600_000) } });
        });
        if (out === 'STOP') return null;
        if (out === 'SKIP') continue;
        const name = [car.brand, car.model, car.trim].filter(Boolean).join(' ');
        await this.audit.record({ type: 'SYSTEM', label: 'Sistem' }, 'queue.promoted', { reservationId: out.id, dealer: dealer.name, vin: car.vin });
        try { await this.sms.send(dealer.phone, `Group Motors: novbede oldugunuz ${car.brand} ${car.model} size rezerv edildi. Etrafli: diler.groupmotors.az`); } catch { /* logged */ }
        void this.tellManager(dealer, 'Növbədən avtomatik rezerv', [`${dealer.name} növbədə idi, ${name} (VIN ${car.vin}) ona rezerv edildi.`]);
        return out.id;
      }
    } catch (e) {
      this.log.error(`queue promotion failed for ${carId}: ${(e as Error).message}`);
      return null;
    }
  }

  // ---------- Saved searches ----------
  async saveSearches(dealer: Dealer, list: { name: string; filters: Record<string, unknown> }[]) {
    await this.db.dealer.update({ where: { id: dealer.id }, data: { savedSearches: list as unknown as Prisma.InputJsonValue } });
    return { ok: true };
  }

  // ---------- Own performance vs market ----------
  /**
   * The dealer's own results next to the average of all active dealers with activity, over the
   * current month and the last 90 days. Other dealers are never named.
   */
  async myStats(dealer: Dealer, now = new Date()) {
    const windows = [
      { id: 'month', label: periodOf(now), from: new Date(Date.parse(`${periodOf(now)}-01T00:00:00Z`) - 4 * 3_600_000) },
      { id: '90d', label: '90 gün', from: new Date(now.getTime() - 90 * 86_400_000) },
    ];
    const out = [];
    for (const w of windows) {
      const [dealers, rs, sales] = await Promise.all([
        this.db.dealer.findMany({ where: { active: true }, select: { id: true, name: true, voen: true, active: true } }),
        this.db.reservation.findMany({ where: { createdAt: { gte: w.from } }, select: { dealerId: true, status: true, createdAt: true, decidedAt: true, expiresAt: true } }),
        this.db.sale.findMany({ where: { soldAt: { gte: w.from } }, select: { dealerId: true, dealerPrice: true, ageAtSale: true } }),
      ]);
      const stats = dealerStats(dealers, rs, sales.map((s) => ({ dealerId: s.dealerId, dealerPrice: Number(s.dealerPrice) })));
      const ages = (id?: string) => sales.filter((s) => !id || s.dealerId === id).map((s) => s.ageAtSale);
      const peers = stats.filter((x) => x.reservations > 0 || x.sold > 0);
      const avg = (f: (x: (typeof stats)[number]) => number | null) => {
        const v = peers.map(f).filter((n): n is number => n !== null);
        return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null;
      };
      const me = stats.find((x) => x.dealerId === dealer.id)!;
      // dealerStats gives conversion as a 0..1 share; dealers read it as a percentage.
      const pct = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 10);
      const mean = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);
      const better = peers.filter((x) => x.sold < me.sold).length;
      out.push({
        id: w.id, label: w.label, dealers: peers.length,
        me: { sold: me.sold, reservations: me.reservations, conversion: pct(me.conversion), failed: me.cancelled + me.expired + me.rejected, avgAge: mean(ages(dealer.id)) },
        avg: { sold: avg((x) => x.sold), reservations: avg((x) => x.reservations), conversion: pct(avg((x) => x.conversion)), failed: avg((x) => x.cancelled + x.expired + x.rejected), avgAge: mean(ages()) },
        // Share of active dealers with fewer sales: "better than 70% of dealers".
        betterThanPct: peers.length > 1 ? Math.round((better / (peers.length - 1)) * 100) : null,
      });
    }
    return { windows: out, risk: RISK };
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
      car: { brand: car.brand, model: car.model, trim: car.trim, year: car.year, color: car.color, mileageKm: car.mileageKm, vin: car.vin, price: Number(car.price), photoUrl: photo?.url ?? null, photoUrls: photo?.urls ?? [], photoCredit: photo?.credit ?? null },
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

  /** Reservations still undecided after the approval SLA go to the escalation contacts. Every 10 minutes. */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async escalateLate() {
    const due = await this.db.reservation.findMany({
      where: { status: 'ACTIVE', escalatedAt: null, createdAt: { lte: new Date(Date.now() - POLICY.approvalSlaHours * 3_600_000) } },
      include: { car: true, dealer: { include: { accountManager: { select: { name: true } } } } },
    });
    if (!due.length) return 0;
    const ids = due.map((r) => r.id);
    await this.db.reservation.updateMany({ where: { id: { in: ids }, escalatedAt: null }, data: { escalatedAt: new Date() } });
    const to = (await this.db.adminUser.findMany({ where: { active: true, escalations: true }, select: { email: true } })).map((a) => a.email);
    const lines = due.map((r) => `${r.dealer.name}: ${[r.car.brand, r.car.model, r.car.trim].filter(Boolean).join(' ')} (VIN ${r.car.vin}), menecer ${r.dealer.accountManager.name}, ${Math.floor((Date.now() - r.createdAt.getTime()) / 3_600_000)} saatdır gözləyir.`);
    const title = `${due.length} rezerv ${POLICY.approvalSlaHours} saatdan çoxdur təsdiq gözləyir`;
    const link = `${config.PUBLIC_URL.replace(/\/$/, '')}/admin`;
    await Promise.all([
      this.notify.mail(to, `Free Stock: ${title}`, mailHtml(title, lines.map((l) => `<p style="margin:0 0 8px">${escapeHtml(l)}</p>`).join(''), { href: link, text: 'Rezervlərə bax' })),
      this.notify.teams(title, lines, link),
    ]);
    await this.audit.record({ type: 'SYSTEM', label: 'Sistem' }, 'reservation.escalated', { count: due.length, recipients: to.length });
    return due.length;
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
      if (done) {
        await this.audit.record({ type: 'SYSTEM', label: 'Sistem' }, 'reservation.expired', { reservationId: r.id, vin: r.car.vin });
        await this.promoteQueue(r.carId);
      }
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
