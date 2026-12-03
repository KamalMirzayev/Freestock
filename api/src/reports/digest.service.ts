import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { config } from '../common/config';
import { escapeHtml as e, mailHtml, NotifyService } from '../notify/notify.service';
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
  private readonly log = new Logger('Digest');
  constructor(private readonly db: PrismaService, private readonly notify: NotifyService) {}

  /** Morning e-mail to admins who opted in (İstifadəçilər → "Səhər xülasəsi e-poçtla"). */
  @Cron('0 0 9 * * *', { timeZone: 'Asia/Baku' })
  async emailDaily() {
    try {
      const to = (await this.db.adminUser.findMany({ where: { active: true, digestEmail: true }, select: { email: true } })).map((a) => a.email);
      if (!to.length) return 0;
      const g = await this.build(1);
      const ok = await this.notify.mail(to, `Free Stock: gündəlik stok xülasəsi · ${g.date}`, digestEmailHtml(g, config.PUBLIC_URL));
      if (ok) this.log.log(`daily summary e-mailed to ${to.length} admin(s)`);
      return ok ? to.length : 0;
    } catch (err) {
      this.log.error(`daily summary e-mail failed: ${(err as Error).message}`);
      return 0;
    }
  }

  /** The admin's daily stock-ageing summary, or null when already seen today (unless forced). */
  async forAdmin(admin: AdminUser, force = false) {
    const now = new Date();
    const today = bakuDate(now);
    if (!force && admin.digestSeenOn === today) return null;
    const days = Math.min(7, Math.max(1, admin.digestSeenOn ? Math.round((Date.parse(today) - Date.parse(admin.digestSeenOn)) / 864e5) : 1));
    return this.build(days, now);
  }

  /** The summary for changes over the last `days` days. */
  async build(days: number, now = new Date()) {
    const today = bakuDate(now);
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
    const byTier = ([90, 70, 50, 30] as const).map((t) => {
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

type Digest = Awaited<ReturnType<DigestService['build']>>;

const money = (n: number) => `${Math.round(n).toLocaleString('en-US').replace(/,/g, ' ')} ₼`;

/** HTML body of the morning e-mail. Every value from the database is escaped. */
export function digestEmailHtml(g: Digest, publicUrl: string) {
  const td = 'style="padding:6px 8px;border-bottom:1px solid #eee"';
  const table = (title: string, rows: (DigestCar & { tier?: number | null })[]) => rows.length ? `
<h2 style="font-size:16px;margin:20px 0 8px">${e(title)} (${rows.length})</h2>
<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px">
<tr style="text-align:left;color:#666"><th ${td}>Maşın</th><th ${td}>VIN</th><th ${td}>Yaş</th><th ${td}>Qiymət</th></tr>
${rows.slice(0, 25).map((c) => `<tr><td ${td}>${e([c.brand, c.model, c.trim].filter(Boolean).join(' '))} ${c.year}</td><td ${td}>${e(c.vin)}</td><td ${td}>${c.age} gün</td><td ${td}>${money(c.price)}</td></tr>`).join('')}
</table>${rows.length > 25 ? `<p style="color:#666;font-size:13px">və daha ${rows.length - 25} maşın</p>` : ''}` : '';
  const tiers = g.byTier.map((t) => `<td style="padding:10px;background:#f4f6f5;border-radius:8px;text-align:center"><div style="font-size:12px;color:#666">${t.tier === 90 ? '90+' : `${t.tier}–${t.tier + 20}`} gün</div><div style="font-size:20px;font-weight:700">${t.count}</div><div style="font-size:12px;color:#666">${money(t.value)}</div></td>`).join('<td width="8"></td>');
  const body = `
<table width="100%" cellpadding="0" cellspacing="0"><tr>${tiers}</tr></table>
<p style="margin:14px 0 0">Təsdiq gözləyən rezerv: <b>${g.pendingReservations}</b>${g.expiringSoon ? ` · 6 saat ərzində bitir: <b style="color:#F24141">${g.expiringSoon}</b>` : ''}</p>
<p style="margin:6px 0 0">${g.over.map((o) => `${o.age}+ gün: <b>${o.count}</b>`).join(' · ')}</p>
${table('Free stock-a yeni düşənlər', g.newlyFree)}
${table('Daha köhnə bölməyə keçənlər', g.olderTier)}
${table('Kritik yaş həddini keçənlər (120/150/180)', g.alerts)}
${table('Ən köhnə satılmamış maşınlar', g.oldest)}`;
  return mailHtml(`Gündəlik stok xülasəsi · ${g.date}`, body, { href: `${publicUrl.replace(/\/$/, '')}/admin`, text: 'Admin paneli aç' });
}
