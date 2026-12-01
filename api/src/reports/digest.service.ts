import { Injectable } from '@nestjs/common';
import { AdminUser } from '@prisma/client';
import { ageInDays, arrivalCutoff, bakuDate } from '../common/time';
import { PrismaService } from '../prisma/prisma.service';
import { MIN_FREE_STOCK_AGE, tierForAge } from '../tiers/tiers';

/** Ages that call for action beyond the 90+ tier. */
export const AGEING_ALERTS = [120, 150, 180] as const;

export interface DigestCar { id: string; vin: string; brand: string; model: string; trim: string; year: number; age: number; price: number; status: string }

/** Classifies how a car changed in the last `days` days. Pure for unit tests. */
export function ageingChange(age: number, days: number): 'NEW' | 'OLDER' | 'ALERT' | null {
  const now = tierForAge(age), before = tierForAge(age - days);
  if (now && !before) return 'NEW';
  if (now && before && now.id !== before.id) return 'OLDER';
  if (AGEING_ALERTS.some((a) => age >= a && age - days < a)) return 'ALERT';
  return null;
}

@Injectable()
export class DigestService {
  constructor(private readonly db: PrismaService) {}

  /** The admin's daily stock-ageing summary, or null when already seen today (unless forced). */
  async forAdmin(admin: AdminUser, force = false) {
    const now = new Date();
    const today = bakuDate(now);
    if (!force && admin.digestSeenOn === today) return null;
    const days = Math.min(7, Math.max(1, admin.digestSeenOn ? Math.round((Date.parse(today) - Date.parse(admin.digestSeenOn)) / 864e5) : 1));
    const [cars, pending] = await Promise.all([
      this.db.car.findMany({
        where: { status: { in: ['AVAILABLE', 'RESERVED'] }, arrivalDate: { lte: arrivalCutoff(MIN_FREE_STOCK_AGE - days, now) } },
        orderBy: { arrivalDate: 'asc' },
      }),
      this.db.reservation.findMany({ where: { status: 'ACTIVE' }, select: { expiresAt: true } }),
    ]);
    const row = (c: (typeof cars)[number]): DigestCar => ({ id: c.id, vin: c.vin, brand: c.brand, model: c.model, trim: c.trim, year: c.year, age: ageInDays(c.arrivalDate, now), price: Number(c.price), status: c.status });
    const all = cars.map(row);
    const free = all.filter((c) => c.age >= MIN_FREE_STOCK_AGE);
    const pick = (k: 'NEW' | 'OLDER' | 'ALERT') => all.filter((c) => ageingChange(c.age, days) === k).map((c) => ({ ...c, tier: tierForAge(c.age)?.id ?? null }));
    const byTier = ([90, 80, 70, 60] as const).map((t) => {
      const list = free.filter((c) => tierForAge(c.age)?.id === t);
      return { tier: t, count: list.length, value: list.reduce((a, c) => a + c.price, 0) };
    });
    return {
      date: today, days,
      newlyFree: pick('NEW'),
      olderTier: pick('OLDER'),
      alerts: pick('ALERT'),
      oldest: free.filter((c) => c.status === 'AVAILABLE').slice(0, 10),
      over: AGEING_ALERTS.map((a) => ({ age: a, count: free.filter((c) => c.age >= a).length })),
      byTier,
      pendingReservations: pending.length,
      expiringSoon: pending.filter((p) => p.expiresAt.getTime() - now.getTime() < 6 * 3_600_000).length,
    };
  }

  async markSeen(admin: AdminUser) {
    await this.db.adminUser.update({ where: { id: admin.id }, data: { digestSeenOn: bakuDate(new Date()) } });
    return { ok: true };
  }
}
