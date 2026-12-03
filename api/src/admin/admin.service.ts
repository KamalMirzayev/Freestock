import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AdminRole, AdminUser, Car, CarStatus, Permission, Prisma, ReservationStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { SessionService } from '../auth/session.service';
import { POLICY } from '../common/config';
import { hashPassword, newTempPassword } from '../common/crypto';
import { ageInDays, arrivalCutoff, periodOf } from '../common/time';
import { FreeStockService } from '../dealer/free-stock.service';
import { SettingsService } from '../settings/settings.service';
import { PrismaService } from '../prisma/prisma.service';
import { DealerAlertsService } from '../dealer/dealer-alerts.service';
import { hasPermission } from '../auth/guards';
import { promo2From } from '../stock/stock-import.service';
import { computeProgress, MIN_FREE_STOCK_AGE, tierForAge } from '../tiers/tiers';

/** Promo 2 below cost needs a second admin. Pure for tests. */
export const needsSecondApproval = (promo2: number, cost: number) => cost > 0 && promo2 < cost;

export interface DealerInput { name: string; voen: string; contactName: string; phone: string; accountManagerId: string; monthlyTarget?: number | null; riskExempt?: boolean }

@Injectable()
export class AdminService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
    private readonly freeStock: FreeStockService,
    private readonly alerts: DealerAlertsService,
    private readonly settings: SettingsService,
  ) {}

  private actor(a: AdminUser, ip?: string) { return { type: 'ADMIN' as const, id: a.id, label: a.name, ip }; }

  // ---------- Reservations & sales ----------
  /** Car prices for admins. Promo 3 (cost) only with COST_VIEW. */
  private prices(admin: AdminUser, c: { price: Prisma.Decimal; promo1Price: Prisma.Decimal; promo2Price: Prisma.Decimal; promo3Price: Prisma.Decimal; previousPrice: Prisma.Decimal | null }) {
    return {
      price: Number(c.price), promo1Price: Number(c.promo1Price), promo2Price: Number(c.promo2Price),
      promo3Price: hasPermission(admin, 'COST_VIEW') ? Number(c.promo3Price) : null,
      previousPromo2Price: c.previousPrice ? Number(c.previousPrice) : null,
    };
  }

  async reservations(admin: AdminUser, status: ReservationStatus) {
    const list = await this.db.reservation.findMany({
      where: { status }, include: { car: { include: { _count: { select: { queue: true } } } }, dealer: { select: { id: true, name: true } }, decidedBy: { select: { name: true } } },
      orderBy: status === 'ACTIVE' ? { expiresAt: 'asc' } : { decidedAt: 'desc' }, take: 200,
    });
    return list.map((r) => ({
      id: r.id, status: r.status, createdAt: r.createdAt, expiresAt: r.expiresAt, decidedAt: r.decidedAt, decidedBy: r.decidedBy?.name, note: r.note,
      extensionRequestedAt: r.extensionRequestedAt, extendedAt: r.extendedAt, escalatedAt: r.escalatedAt, fromQueue: r.fromQueue, queue: r.car._count.queue,
      overdue: r.status === 'ACTIVE' && Date.now() - r.createdAt.getTime() > POLICY.approvalSlaHours * 3_600_000,
      dealer: r.dealer, ageAtReserve: r.ageAtReserve, tier: tierForAge(r.ageAtReserve)?.id ?? null,
      car: { id: r.car.id, vin: r.car.vin, brand: r.car.brand, model: r.car.model, trim: r.car.trim, year: r.car.year, color: r.car.color, ...this.prices(admin, r.car) },
    }));
  }

  async approve(admin: AdminUser, id: string, ip?: string) {
    const r = await this.db.reservation.findUnique({ where: { id }, include: { dealer: true, car: true } });
    if (!r) throw new NotFoundException('Rezerv tapılmadı');
    const before = await this.freeStock.progressFor(r.dealerId);
    await this.db.$transaction(async (tx) => {
      const u = await tx.reservation.updateMany({ where: { id, status: 'ACTIVE', expiresAt: { gt: new Date() } }, data: { status: 'APPROVED', decidedAt: new Date(), decidedById: admin.id } });
      if (u.count !== 1) throw new ConflictException('Rezerv artıq aktiv deyil (vaxtı bitib və ya baxılıb)');
      const c = await tx.car.updateMany({ where: { id: r.carId, status: 'RESERVED' }, data: { status: 'SOLD' } });
      if (c.count !== 1) throw new ConflictException('Maşının statusu dəyişib');
      // Unlock counting uses the car's age when the dealer reserved it (the tier they bought from).
      await tx.queueEntry.deleteMany({ where: { carId: r.carId } }); // sold: nobody waits for it any more
      await tx.sale.create({ data: { carId: r.carId, dealerId: r.dealerId, reservationId: r.id, ageAtSale: r.ageAtReserve, dealerPrice: r.car.promo2Price, period: periodOf(new Date()) } });
    });
    const after = await this.freeStock.progressFor(r.dealerId);
    const unlocked = ([70, 50, 30] as const).filter((t) => after.open[t] && !before.open[t]);
    await this.audit.record(this.actor(admin, ip), 'sale.approved', { reservationId: id, dealer: r.dealer.name, vin: r.car.vin, unlocked });
    return { ok: true, unlocked };
  }

  async reject(admin: AdminUser, id: string, note: string | undefined, ip?: string) {
    const r = await this.db.$transaction(async (tx) => {
      const res = await tx.reservation.findUnique({ where: { id }, include: { car: true, dealer: true } });
      if (!res) throw new NotFoundException('Rezerv tapılmadı');
      const u = await tx.reservation.updateMany({ where: { id, status: 'ACTIVE' }, data: { status: 'REJECTED', decidedAt: new Date(), decidedById: admin.id, note } });
      if (u.count !== 1) throw new ConflictException('Rezerv artıq aktiv deyil');
      await tx.car.updateMany({ where: { id: res.carId, status: 'RESERVED' }, data: { status: 'AVAILABLE' } });
      return res;
    });
    await this.audit.record(this.actor(admin, ip), 'reservation.rejected', { reservationId: id, dealer: r.dealer.name, vin: r.car.vin, note });
    await this.freeStock.promoteQueue(r.carId);
    return { ok: true };
  }

  /** Grants the one-time extension (normally after the dealer asked for it). */
  async extend(admin: AdminUser, id: string, ip?: string) {
    const r = await this.db.reservation.findUnique({ where: { id }, include: { car: true, dealer: true } });
    if (!r) throw new NotFoundException('Rezerv tapılmadı');
    if (r.extendedAt) throw new ConflictException('Rezerv artıq bir dəfə uzadılıb');
    const u = await this.db.reservation.updateMany({
      where: { id, status: 'ACTIVE', extendedAt: null, expiresAt: { gt: new Date() } },
      data: { expiresAt: new Date(r.expiresAt.getTime() + POLICY.extensionHours * 3_600_000), extendedAt: new Date(), warnedAt: null },
    });
    if (u.count !== 1) throw new ConflictException('Rezerv artıq aktiv deyil');
    await this.audit.record(this.actor(admin, ip), 'reservation.extended', { reservationId: id, dealer: r.dealer.name, vin: r.car.vin, hours: POLICY.extensionHours });
    return { ok: true };
  }

  async sales(period: string) {
    const list = await this.db.sale.findMany({ where: { period }, include: { car: true, dealer: { select: { name: true } } }, orderBy: { soldAt: 'desc' } });
    return list.map((s) => ({ id: s.id, soldAt: s.soldAt, dealer: s.dealer.name, ageAtSale: s.ageAtSale, dealerPrice: Number(s.dealerPrice), car: { vin: s.car.vin, brand: s.car.brand, model: s.car.model, trim: s.car.trim } }));
  }

  // ---------- Dealers ----------
  async dealers() {
    const period = periodOf(new Date());
    const [list, sales, active] = await Promise.all([
      this.db.dealer.findMany({ include: { accountManager: { select: { id: true, name: true } } }, orderBy: { name: 'asc' } }),
      this.db.sale.findMany({ where: { period }, select: { dealerId: true, ageAtSale: true } }),
      this.db.reservation.groupBy({ by: ['dealerId'], where: { status: 'ACTIVE' }, _count: true }),
    ]);
    const limits = new Map(await Promise.all(list.map(async (d) => [d.id, await this.freeStock.limitsFor(d)] as const)));
    return list.map((d) => {
      const ages = sales.filter((s) => s.dealerId === d.id).map((s) => s.ageAtSale);
      return {
        id: d.id, name: d.name, voen: d.voen, contactName: d.contactName, phone: d.phone, active: d.active,
        blockedAt: d.blockedAt, blockedReason: d.blockedReason,
        accountManager: d.accountManager, createdAt: d.createdAt,
        pendingFirstLogin: d.mustChangePassword, locked: !!d.lockedUntil && d.lockedUntil > new Date(),
        monthSales: ages.length, progress: computeProgress(ages), activeReservations: active.find((a) => a.dealerId === d.id)?._count ?? 0, monthlyTarget: d.monthlyTarget,
        riskExempt: d.riskExempt, limits: limits.get(d.id), lastLoginAt: d.lastLoginAt,
      };
    });
  }

  private async issueTempPassword() {
    const pw = newTempPassword();
    return { pw, hash: await hashPassword(pw), expires: new Date(Date.now() + POLICY.tempPasswordHours * 3_600_000) };
  }

  async createDealer(admin: AdminUser, input: DealerInput, ip?: string) {
    if (await this.db.dealer.findUnique({ where: { voen: input.voen } })) throw new ConflictException('Bu VÖEN ilə hesab artıq mövcuddur');
    const am = await this.db.adminUser.findUnique({ where: { id: input.accountManagerId } });
    if (!am || !am.active) throw new BadRequestException('Account menecer tapılmadı');
    const t = await this.issueTempPassword();
    const d = await this.db.dealer.create({ data: { ...input, passwordHash: t.hash, mustChangePassword: true, tempPasswordExpiresAt: t.expires } });
    await this.audit.record(this.actor(admin, ip), 'dealer.created', { dealerId: d.id, name: d.name, voen: d.voen });
    return { id: d.id, voen: d.voen, name: d.name, tempPassword: t.pw, tempPasswordExpiresAt: t.expires };
  }

  async updateDealer(admin: AdminUser, id: string, input: Partial<DealerInput>, ip?: string) {
    const d = await this.db.dealer.findUnique({ where: { id } });
    if (!d) throw new NotFoundException('Diler tapılmadı');
    const voenChanged = !!input.voen && input.voen !== d.voen;
    if (voenChanged && admin.role !== 'SUPER_ADMIN') throw new ForbiddenException('VÖEN-i yalnız super admin dəyişə bilər');
    if (voenChanged && (await this.db.dealer.findUnique({ where: { voen: input.voen } }))) throw new ConflictException('Bu VÖEN ilə başqa diler var');
    const updated = await this.db.dealer.update({ where: { id }, data: input });
    // A changed phone number means OTPs go elsewhere from now on, and a changed VÖEN is a new login name: end current sessions.
    if ((input.phone && input.phone !== d.phone) || voenChanged) await this.sessions.revokeDealer(id);
    const { voen: _voen, ...rest } = input;
    if (Object.keys(rest).length) await this.audit.record(this.actor(admin, ip), 'dealer.updated', { dealerId: id, name: d.name, fields: Object.keys(rest) });
    if (voenChanged) await this.audit.record(this.actor(admin, ip), 'dealer.voen_changed', { dealerId: id, name: d.name, from: d.voen, to: input.voen });
    return { id: updated.id };
  }

  /** Blocks sign-in immediately, ends sessions and releases the dealer's active reservations. */
  async blockDealer(admin: AdminUser, id: string, reason: string, ip?: string) {
    const d = await this.db.dealer.findUnique({ where: { id } });
    if (!d) throw new NotFoundException('Diler tapılmadı');
    if (!d.active) throw new ConflictException('Diler artıq bloklanıb');
    const released = await this.db.$transaction(async (tx) => {
      await tx.dealer.update({ where: { id }, data: { active: false, blockedAt: new Date(), blockedReason: reason, blockedById: admin.id } });
      await tx.queueEntry.deleteMany({ where: { dealerId: id } });
      const active = await tx.reservation.findMany({ where: { dealerId: id, status: 'ACTIVE' }, select: { id: true, carId: true } });
      for (const r of active) {
        await tx.reservation.update({ where: { id: r.id }, data: { status: 'CANCELLED', decidedAt: new Date(), decidedById: admin.id, note: 'Diler bloklandı' } });
        await tx.car.updateMany({ where: { id: r.carId, status: 'RESERVED' }, data: { status: 'AVAILABLE' } });
      }
      return active;
    });
    for (const r of released) await this.freeStock.promoteQueue(r.carId);
    await this.sessions.revokeDealer(id);
    await this.db.loginChallenge.updateMany({ where: { dealerId: id, consumedAt: null }, data: { consumedAt: new Date() } });
    await this.audit.record(this.actor(admin, ip), 'dealer.blocked', { dealerId: id, name: d.name, reason, releasedReservations: released.length });
    return { ok: true, releasedReservations: released.length };
  }

  async unblockDealer(admin: AdminUser, id: string, ip?: string) {
    const d = await this.db.dealer.findUnique({ where: { id } });
    if (!d) throw new NotFoundException('Diler tapılmadı');
    if (d.active) throw new ConflictException('Diler bloklanmayıb');
    await this.db.dealer.update({ where: { id }, data: { active: true, blockedAt: null, blockedReason: null, blockedById: null, failedLogins: 0, lockedUntil: null } });
    await this.audit.record(this.actor(admin, ip), 'dealer.unblocked', { dealerId: id, name: d.name, previousReason: d.blockedReason });
    return { ok: true };
  }

  async resetPassword(admin: AdminUser, id: string, ip?: string) {
    const d = await this.db.dealer.findUnique({ where: { id } });
    if (!d) throw new NotFoundException('Diler tapılmadı');
    const t = await this.issueTempPassword();
    await this.db.dealer.update({ where: { id }, data: { passwordHash: t.hash, mustChangePassword: true, tempPasswordExpiresAt: t.expires, failedLogins: 0, lockedUntil: null } });
    await this.sessions.revokeDealer(id);
    await this.audit.record(this.actor(admin, ip), 'dealer.password_reset', { dealerId: id, name: d.name });
    return { voen: d.voen, name: d.name, tempPassword: t.pw, tempPasswordExpiresAt: t.expires };
  }

  /**
   * Manual price change. Promo 2 is derived from Promo 1; a lower Promo 2 is shown to dealers as a discount.
   * A change that puts Promo 2 below cost (Promo 3) is not applied: it waits for a second admin.
   */
  async setPrices(admin: AdminUser, id: string, p: { price: number; promo1Price: number; promo3Price?: number }, ip?: string) {
    const c = await this.db.car.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Maşın tapılmadı');
    if (p.promo1Price > p.price) throw new BadRequestException('Promo 1 satış qiymətindən böyük ola bilməz');
    if (p.promo3Price !== undefined && !hasPermission(admin, 'COST_VIEW')) throw new ForbiddenException('Promo 3-ü dəyişmək üçün icazəniz yoxdur');
    const promo2 = promo2From(p.promo1Price);
    if (needsSecondApproval(promo2, p.promo3Price ?? Number(c.promo3Price))) {
      if (await this.db.priceRequest.count({ where: { carId: id, status: 'PENDING' } })) throw new ConflictException('Bu maşın üçün təsdiq gözləyən qiymət sorğusu artıq var');
      const req = await this.db.priceRequest.create({ data: { carId: id, price: p.price, promo1Price: p.promo1Price, promo3Price: p.promo3Price, requestedById: admin.id, requestedBy: admin.name } });
      await this.audit.record(this.actor(admin, ip), 'price.requested', { requestId: req.id, vin: c.vin, price: p.price, promo1: p.promo1Price });
      return { ok: true, pending: true, requestId: req.id, promo2Price: promo2 };
    }
    return this.applyPrices(admin, c, p, ip);
  }

  private async applyPrices(admin: AdminUser, c: Car, p: { price: number; promo1Price: number; promo3Price?: number }, ip?: string, approvedRequest?: string) {
    const promo2 = promo2From(p.promo1Price);
    const old2 = Number(c.promo2Price);
    await this.db.car.update({
      where: { id: c.id },
      data: {
        price: p.price, promo1Price: p.promo1Price, promo2Price: promo2, ...(p.promo3Price !== undefined ? { promo3Price: p.promo3Price } : {}),
        ...(promo2 !== old2 ? { previousPrice: promo2 < old2 ? c.promo2Price : null, priceChangedAt: new Date() } : {}),
      },
    });
    await this.audit.record(this.actor(admin, ip), 'stock.price_changed', { vin: c.vin, price: [Number(c.price), p.price], promo1: [Number(c.promo1Price), p.promo1Price], promo3Changed: p.promo3Price !== undefined, approvedRequest });
    if (promo2 < old2) void this.alerts.priceDropped([c.id]).catch(() => {});
    return { ok: true, pending: false, promo2Price: promo2, discount: promo2 < old2 };
  }

  async priceRequests(admin: AdminUser, status: 'PENDING' | 'DONE') {
    const cost = hasPermission(admin, 'COST_VIEW');
    const list = await this.db.priceRequest.findMany({
      where: status === 'PENDING' ? { status: 'PENDING' } : { status: { not: 'PENDING' } },
      include: { car: true }, orderBy: { createdAt: 'desc' }, take: 100,
    });
    return list.map((r) => ({
      id: r.id, status: r.status, createdAt: r.createdAt, requestedBy: r.requestedBy, requestedById: r.requestedById, decidedBy: r.decidedBy, decidedAt: r.decidedAt, note: r.note,
      car: { id: r.car.id, vin: r.car.vin, brand: r.car.brand, model: r.car.model, trim: r.car.trim, year: r.car.year, age: ageInDays(r.car.arrivalDate), ...this.prices(admin, r.car) },
      price: Number(r.price), promo1Price: Number(r.promo1Price), promo2Price: promo2From(Number(r.promo1Price)),
      promo3Price: cost ? Number(r.promo3Price ?? r.car.promo3Price) : null,
      belowCostBy: cost ? Number(r.promo3Price ?? r.car.promo3Price) - promo2From(Number(r.promo1Price)) : null,
    }));
  }

  /** Four-eyes rule: the approver must be a different admin from the requester. */
  async decidePrice(admin: AdminUser, id: string, approve: boolean, note: string | undefined, ip?: string) {
    const r = await this.db.priceRequest.findUnique({ where: { id }, include: { car: true } });
    if (!r) throw new NotFoundException('Sorğu tapılmadı');
    if (r.requestedById === admin.id) throw new ForbiddenException('Öz qiymət sorğunuzu təsdiq edə bilməzsiniz');
    const u = await this.db.priceRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status: approve ? 'APPROVED' : 'REJECTED', decidedById: admin.id, decidedBy: admin.name, decidedAt: new Date(), note } });
    if (u.count !== 1) throw new ConflictException('Sorğuya artıq baxılıb');
    if (!approve) {
      await this.audit.record(this.actor(admin, ip), 'price.rejected', { requestId: id, vin: r.car.vin, note });
      return { ok: true };
    }
    return this.applyPrices(admin, r.car, { price: Number(r.price), promo1Price: Number(r.promo1Price), ...(r.promo3Price ? { promo3Price: Number(r.promo3Price) } : {}) }, ip, id);
  }

  // ---------- Admin users ----------
  admins() {
    return this.db.adminUser.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, email: true, role: true, permissions: true, active: true, digestEmail: true, escalations: true, createdAt: true } });
  }

  /** Only a super admin can create or promote super admins, and nobody can grant permissions they do not hold. */
  private checkGrant(admin: AdminUser, role: AdminRole | undefined, permissions: Permission[] | undefined) {
    if (role === 'SUPER_ADMIN' && admin.role !== 'SUPER_ADMIN') throw new ForbiddenException('Super admin rolunu yalnız super admin verə bilər');
    if (admin.role !== 'SUPER_ADMIN' && permissions?.some((p) => !admin.permissions.includes(p))) throw new ForbiddenException('Özünüzdə olmayan icazəni verə bilməzsiniz');
  }

  async createAdmin(admin: AdminUser, input: { name: string; email: string; role: AdminRole; permissions: Permission[]; digestEmail?: boolean; escalations?: boolean }, ip?: string) {
    this.checkGrant(admin, input.role, input.permissions);
    const email = input.email.toLowerCase();
    if (await this.db.adminUser.findUnique({ where: { email } })) throw new ConflictException('Bu e-poçt artıq mövcuddur');
    const a = await this.db.adminUser.create({ data: { ...input, email } });
    await this.audit.record(this.actor(admin, ip), 'admin.created', { adminId: a.id, email, role: a.role, permissions: a.permissions });
    return a;
  }

  async adminTempPassword(admin: AdminUser, id: string, ip?: string) {
    if (admin.role !== 'SUPER_ADMIN') throw new ForbiddenException('Admin parolunu yalnız super admin verə bilər');
    const target = await this.db.adminUser.findUnique({ where: { id } });
    if (!target) throw new NotFoundException('İstifadəçi tapılmadı');
    const t = await this.issueTempPassword();
    await this.db.adminUser.update({ where: { id }, data: { passwordHash: t.hash, mustChangePassword: true, failedLogins: 0, lockedUntil: null } });
    await this.db.session.updateMany({ where: { adminId: id, revokedAt: null }, data: { revokedAt: new Date() } }).catch(() => undefined);
    await this.audit.record(this.actor(admin, ip), 'admin.password.reset', { adminId: id, email: target.email });
    return { email: target.email, tempPassword: t.pw };
  }

  async updateAdmin(admin: AdminUser, id: string, input: { name?: string; role?: AdminRole; permissions?: Permission[]; active?: boolean; digestEmail?: boolean; escalations?: boolean }, ip?: string) {
    this.checkGrant(admin, input.role, input.permissions);
    const target = await this.db.adminUser.findUnique({ where: { id } });
    if (!target) throw new NotFoundException('İstifadəçi tapılmadı');
    if (target.role === 'SUPER_ADMIN' && admin.role !== 'SUPER_ADMIN') throw new ForbiddenException('Super admini yalnız super admin dəyişə bilər');
    if (id === admin.id && (input.active === false || (input.role && input.role !== admin.role))) throw new BadRequestException('Öz hesabınızın rolunu və ya statusunu dəyişə bilməzsiniz');
    const a = await this.db.adminUser.update({ where: { id }, data: input });
    if (input.active === false) await this.db.session.updateMany({ where: { adminId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.record(this.actor(admin, ip), 'admin.updated', { adminId: id, ...input });
    return a;
  }

  // ---------- Stock ----------
  async stock(admin: AdminUser, filter: { status?: CarStatus; tier?: number; q?: string }) {
    const now = new Date();
    const where: Prisma.CarWhereInput = { status: filter.status ?? { in: ['AVAILABLE', 'RESERVED', 'SOLD'] } };
    if (filter.q) where.OR = [{ vin: { contains: filter.q, mode: 'insensitive' } }, { model: { contains: filter.q, mode: 'insensitive' } }, { trim: { contains: filter.q, mode: 'insensitive' } }, { brand: { contains: filter.q, mode: 'insensitive' } }];
    const cars = await this.db.car.findMany({
      where, orderBy: { arrivalDate: 'asc' }, take: 1000,
      include: { reservations: { where: { status: 'ACTIVE' }, include: { dealer: { select: { name: true } } } }, sale: { include: { dealer: { select: { name: true } } } }, priceRequests: { where: { status: 'PENDING' }, select: { id: true } } },
    });
    return cars
      .map((c) => {
        const age = ageInDays(c.arrivalDate, now);
        return {
          id: c.id, vin: c.vin, brand: c.brand, model: c.model, trim: c.trim, year: c.year, color: c.color, mileageKm: c.mileageKm, location: c.location, condition: c.condition,
          arrivalDate: c.arrivalDate, ...this.prices(admin, c), status: c.status, age, tier: tierForAge(age)?.id ?? null,
          dealer: c.reservations[0]?.dealer.name ?? c.sale?.dealer.name ?? null,
          pendingPrice: c.priceRequests.length > 0,
        };
      })
      .filter((c) => (filter.tier ? c.tier === filter.tier : true));
  }

  async stockSummary() {
    const now = new Date();
    const cars = await this.db.car.findMany({ where: { status: { in: ['AVAILABLE', 'RESERVED'] }, arrivalDate: { lte: arrivalCutoff(MIN_FREE_STOCK_AGE, now) } }, select: { arrivalDate: true, price: true, status: true } });
    const byTier: Record<number, number> = { 90: 0, 70: 0, 50: 0, 30: 0 };
    let value = 0;
    for (const c of cars) { const t = tierForAge(ageInDays(c.arrivalDate, now)); if (t) byTier[t.id]++; value += Number(c.price); }
    const [sold, lastImport] = await Promise.all([
      this.db.sale.count({ where: { period: periodOf(now) } }),
      this.db.importBatch.findFirst({ orderBy: { createdAt: 'desc' } }),
    ]);
    return {
      available: cars.filter((c) => c.status === 'AVAILABLE').length,
      reserved: cars.filter((c) => c.status === 'RESERVED').length,
      soldThisMonth: sold, value, byTier, fx: await this.settings.stockRate(),
      lastImport: lastImport && { at: lastImport.createdAt, fileName: lastImport.fileName, mode: lastImport.mode, added: lastImport.added, updated: lastImport.updated, removed: lastImport.removed },
    };
  }

  auditLog(limit: number) {
    return this.db.auditLog.findMany({ orderBy: { at: 'desc' }, take: Math.min(limit, 500) });
  }
}
