import { BadRequestException, Injectable } from '@nestjs/common';
import { AdminUser, Prisma, ReservationStatus } from '@prisma/client';
import ExcelJS from 'exceljs';
import { hasPermission } from '../auth/guards';
import { ageInDays, arrivalCutoff, bakuDate, periodOf } from '../common/time';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { MIN_FREE_STOCK_AGE, tierForAge } from '../tiers/tiers';

/** A dealer is flagged when they keep blocking stock without buying. */
export const RISK = { minFailed: 3, maxConversion: 0.4 };

const hours = (a: Date, b: Date) => Math.max(0, (b.getTime() - a.getTime()) / 3_600_000);
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Start of a Baku calendar month (YYYY-MM) as a UTC instant. Baku is UTC+4 all year. */
export function monthStart(period: string) {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1) - 4 * 3_600_000);
}
export function nextPeriod(period: string) {
  const [y, m] = period.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

export interface DealerStats {
  dealerId: string; dealer: string; voen: string; active: boolean;
  reservations: number; sold: number; cancelled: number; expired: number; rejected: number; active_: number;
  conversion: number | null; blockedHours: number; avgHoursToCancel: number | null; salesValue: number; risk: boolean;
}

/** Per-dealer reservation behaviour. Pure so the rules can be unit tested. */
export function dealerStats(
  dealers: { id: string; name: string; voen: string; active: boolean }[],
  reservations: { dealerId: string; status: ReservationStatus; createdAt: Date; decidedAt: Date | null; expiresAt: Date }[],
  sales: { dealerId: string; dealerPrice: number }[],
): DealerStats[] {
  return dealers.map((d) => {
    const rs = reservations.filter((r) => r.dealerId === d.id);
    const by = (s: ReservationStatus) => rs.filter((r) => r.status === s);
    const failed = [...by('CANCELLED'), ...by('EXPIRED'), ...by('REJECTED')];
    const decided = rs.filter((r) => r.status !== 'ACTIVE').length;
    const sold = by('APPROVED').length;
    const cancelHours = by('CANCELLED').map((r) => hours(r.createdAt, r.decidedAt ?? r.createdAt));
    const conversion = decided ? sold / decided : null;
    const failedCount = failed.length;
    return {
      dealerId: d.id, dealer: d.name, voen: d.voen, active: d.active,
      reservations: rs.length, sold, cancelled: by('CANCELLED').length, expired: by('EXPIRED').length, rejected: by('REJECTED').length, active_: by('ACTIVE').length,
      conversion: conversion === null ? null : Math.round(conversion * 1000) / 1000,
      blockedHours: round1(failed.reduce((s, r) => s + hours(r.createdAt, r.decidedAt ?? r.expiresAt), 0)),
      avgHoursToCancel: cancelHours.length ? round1(cancelHours.reduce((a, b) => a + b, 0) / cancelHours.length) : null,
      salesValue: sales.filter((s) => s.dealerId === d.id).reduce((a, s) => a + s.dealerPrice, 0),
      risk: failedCount >= RISK.minFailed && (conversion ?? 0) < RISK.maxConversion,
    };
  }).sort((a, b) => Number(b.risk) - Number(a.risk) || b.sold - a.sold || b.reservations - a.reservations);
}

export interface RankRow { dealerId: string; dealer: string; sold: number; avgAge: number | null; failed: number; target: number | null; targetPct: number | null; rank: number }

/**
 * Dealer league table: most sales first; ties go to the dealer who moved older stock, then fewer failed
 * reservations. Targets apply to a single month only. Pure for unit tests.
 */
export function rankDealers(
  dealers: { id: string; name: string; active: boolean; monthlyTarget: number | null }[],
  sales: { dealerId: string; ageAtSale: number }[],
  failedByDealer: Map<string, number>,
  months: number,
): RankRow[] {
  const rows = dealers.filter((d) => d.active).map((d) => {
    const ages = sales.filter((s) => s.dealerId === d.id).map((s) => s.ageAtSale);
    const target = d.monthlyTarget ? d.monthlyTarget * months : null;
    return {
      dealerId: d.id, dealer: d.name, sold: ages.length, avgAge: ages.length ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : null,
      failed: failedByDealer.get(d.id) ?? 0, target, targetPct: target ? Math.round((ages.length / target) * 100) : null, rank: 0,
    };
  });
  rows.sort((a, b) => b.sold - a.sold || (b.avgAge ?? 0) - (a.avgAge ?? 0) || a.failed - b.failed || a.dealer.localeCompare(b.dealer));
  let rank = 0;
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    if (!prev || prev.sold !== r.sold || prev.avgAge !== r.avgAge || prev.failed !== r.failed) rank = i + 1;
    r.rank = rank;
  });
  return rows;
}

@Injectable()
export class ReportsService {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService) {}

  private range(from?: string, to?: string) {
    const cur = periodOf(new Date());
    const f = from ?? cur, t = to ?? f;
    if (!/^\d{4}-\d{2}$/.test(f) || !/^\d{4}-\d{2}$/.test(t) || f > t) throw new BadRequestException('Dövr düzgün deyil');
    const periods: string[] = [];
    for (let p = f; p <= t && periods.length < 24; p = nextPeriod(p)) periods.push(p);
    return { from: f, to: t, periods, start: monthStart(f), end: monthStart(nextPeriod(t)) };
  }

  async analytics(admin: AdminUser, from?: string, to?: string) {
    const r = this.range(from, to);
    const cost = hasPermission(admin, 'COST_VIEW');
    const now = new Date();
    const [dealers, reservations, sales, stock, trendSales, trendRes] = await Promise.all([
      this.db.dealer.findMany({ select: { id: true, name: true, voen: true, active: true, monthlyTarget: true } }),
      this.db.reservation.findMany({
        where: { createdAt: { gte: r.start, lt: r.end } },
        include: { car: { select: { vin: true, brand: true, model: true, trim: true, year: true } }, dealer: { select: { name: true } }, decidedBy: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      this.db.sale.findMany({ where: { period: { in: r.periods } }, include: { car: true, dealer: { select: { name: true } } }, orderBy: { soldAt: 'desc' } }),
      this.db.car.findMany({ where: { status: { in: ['AVAILABLE', 'RESERVED'] }, arrivalDate: { lte: arrivalCutoff(MIN_FREE_STOCK_AGE, now) } }, select: { arrivalDate: true, price: true, promo2Price: true } }),
      this.db.sale.groupBy({ by: ['period'], _count: true, _sum: { dealerPrice: true }, where: { soldAt: { gte: monthStart(this.shift(periodOf(now), -5)) } } }),
      this.db.reservation.findMany({ where: { createdAt: { gte: monthStart(this.shift(periodOf(now), -5)) } }, select: { createdAt: true, status: true } }),
    ]);
    const saleRows = sales.map((s) => ({ dealerId: s.dealerId, dealerPrice: Number(s.dealerPrice) }));
    const perDealer = dealerStats(dealers, reservations, saleRows).filter((d) => d.reservations || d.sold);
    const decided = reservations.filter((x) => x.status !== 'ACTIVE').length;
    const approved = reservations.filter((x) => x.status === 'APPROVED').length;
    const salesValue = saleRows.reduce((a, s) => a + s.dealerPrice, 0);
    const margin = cost ? sales.reduce((a, s) => a + Number(s.dealerPrice) - Number(s.car.promo3Price), 0) : null;
    const byTier: Record<number, { stock: number; sold: number }> = { 90: { stock: 0, sold: 0 }, 80: { stock: 0, sold: 0 }, 70: { stock: 0, sold: 0 }, 60: { stock: 0, sold: 0 } };
    for (const c of stock) { const t = tierForAge(ageInDays(c.arrivalDate, now)); if (t) byTier[t.id].stock++; }
    for (const s of sales) { const t = tierForAge(s.ageAtSale); if (t) byTier[t.id].sold++; }
    const models = new Map<string, { brand: string; model: string; sold: number; value: number }>();
    for (const s of sales) {
      const k = `${s.car.brand}|${s.car.model}`;
      const m = models.get(k) ?? { brand: s.car.brand, model: s.car.model, sold: 0, value: 0 };
      m.sold++; m.value += Number(s.dealerPrice); models.set(k, m);
    }
    const trend = Array.from({ length: 6 }, (_, i) => this.shift(periodOf(now), i - 5)).map((p) => {
      const g = trendSales.find((x) => x.period === p);
      const rs = trendRes.filter((x) => periodOf(x.createdAt) === p);
      return { period: p, sold: g?._count ?? 0, value: Number(g?._sum.dealerPrice ?? 0), reservations: rs.length, failed: rs.filter((x) => ['CANCELLED', 'EXPIRED', 'REJECTED'].includes(x.status)).length };
    });
    const failedList = reservations.filter((x) => ['CANCELLED', 'EXPIRED', 'REJECTED'].includes(x.status)).slice(0, 300).map((x) => ({
      id: x.id, dealer: x.dealer.name, car: [x.car.brand, x.car.model, x.car.trim].filter(Boolean).join(' '), year: x.car.year, vin: x.car.vin,
      status: x.status, createdAt: x.createdAt, endedAt: x.decidedAt ?? x.expiresAt, heldHours: round1(hours(x.createdAt, x.decidedAt ?? x.expiresAt)),
      ageAtReserve: x.ageAtReserve, note: x.note, decidedBy: x.decidedBy?.name ?? null,
    }));
    return {
      from: r.from, to: r.to,
      kpi: {
        sales: sales.length, salesValue, margin, avgAgeAtSale: sales.length ? Math.round(sales.reduce((a, s) => a + s.ageAtSale, 0) / sales.length) : null,
        reservations: reservations.length, conversion: decided ? Math.round((approved / decided) * 1000) / 10 : null,
        cancelled: reservations.filter((x) => x.status === 'CANCELLED').length, expired: reservations.filter((x) => x.status === 'EXPIRED').length,
        rejected: reservations.filter((x) => x.status === 'REJECTED').length,
        blockedHours: round1(perDealer.reduce((a, d) => a + d.blockedHours, 0)),
        riskyDealers: perDealer.filter((d) => d.risk).length,
        freeStock: stock.length, freeStockValue: stock.reduce((a, c) => a + Number(c.price), 0),
      },
      byTier: ([90, 80, 70, 60] as const).map((t) => ({ tier: t, ...byTier[t] })),
      models: [...models.values()].sort((a, b) => b.sold - a.sold),
      trend, dealers: perDealer, failed: failedList,
      ranking: rankDealers(dealers, sales, new Map(dealerStats(dealers, reservations, saleRows).map((d) => [d.dealerId, d.cancelled + d.expired + d.rejected])), r.periods.length),
      sales: sales.map((s) => ({ soldAt: s.soldAt, dealer: s.dealer.name, car: [s.car.brand, s.car.model, s.car.trim].filter(Boolean).join(' '), year: s.car.year, vin: s.car.vin, ageAtSale: s.ageAtSale, tier: tierForAge(s.ageAtSale)?.id ?? null, price: Number(s.car.price), dealerPrice: Number(s.dealerPrice), margin: cost ? Number(s.dealerPrice) - Number(s.car.promo3Price) : null })),
      risk: RISK,
    };
  }

  private shift(period: string, months: number) {
    const [y, m] = period.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + months, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  /** Excel workbook of the same report. */
  async exportXlsx(admin: AdminUser, from?: string, to?: string, ip?: string) {
    const a = await this.analytics(admin, from, to);
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'reports.export', { from: a.from, to: a.to });
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Group Motors Free Stock';
    const sheet = (name: string, cols: [string, string, number][], rows: Record<string, unknown>[]) => {
      const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
      ws.columns = cols.map(([header, key, width]) => ({ header, key, width }));
      ws.getRow(1).font = { bold: true };
      // Text cells starting with = + - @ are prefixed so Excel never runs them as formulas.
      for (const r of rows) ws.addRow(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v])));
      return ws;
    };
    const k = a.kpi;
    sheet('Xülasə', [['Göstərici', 'k', 38], ['Dəyər', 'v', 20]], [
      { k: 'Dövr', v: a.from === a.to ? a.from : `${a.from} – ${a.to}` },
      { k: 'Satış sayı', v: k.sales }, { k: 'Satış dəyəri (diler qiyməti), ₼', v: k.salesValue },
      ...(k.margin !== null ? [{ k: 'Marja (Promo 2 − Promo 3), ₼', v: k.margin }] : []),
      { k: 'Orta yaş satışda, gün', v: k.avgAgeAtSale }, { k: 'Rezerv sayı', v: k.reservations }, { k: 'Rezervdən satışa çevrilmə, %', v: k.conversion },
      { k: 'Diler ləğv etdi', v: k.cancelled }, { k: 'Vaxtı bitdi (48 saat)', v: k.expired }, { k: 'Rədd edildi', v: k.rejected },
      { k: 'Satışsız məşğul saxlanan saat', v: k.blockedHours }, { k: 'Riskli diler sayı', v: k.riskyDealers },
      { k: 'Hazırkı free stock, maşın', v: k.freeStock }, { k: 'Hazırkı free stock dəyəri, ₼', v: k.freeStockValue },
    ]);
    sheet('Dilerlər', [['Diler', 'dealer', 28], ['VÖEN', 'voen', 14], ['Rezerv', 'reservations', 9], ['Satış', 'sold', 8], ['Ləğv', 'cancelled', 8], ['Vaxtı bitdi', 'expired', 11], ['Rədd', 'rejected', 8], ['Çevrilmə, %', 'conv', 12], ['Satışsız məşğul saat', 'blockedHours', 20], ['Ləğvə qədər orta saat', 'avgHoursToCancel', 20], ['Satış dəyəri, ₼', 'salesValue', 16], ['Risk', 'riskText', 10]],
      a.dealers.map((d) => ({ ...d, conv: d.conversion === null ? null : Math.round(d.conversion * 100), riskText: d.risk ? 'Riskli' : '' })));
    sheet('Reytinq', [['Yer', 'rank', 6], ['Diler', 'dealer', 28], ['Satış', 'sold', 8], ['Orta yaş, gün', 'avgAge', 13], ['Uğursuz rezerv', 'failed', 14], ['Hədəf', 'target', 8], ['Hədəfin %-i', 'targetPct', 12]], a.ranking.map((r) => ({ ...r })));
    sheet('Satışlar', [['Tarix', 'date', 18], ['Diler', 'dealer', 26], ['Maşın', 'car', 32], ['İl', 'year', 6], ['VIN', 'vin', 20], ['Yaş, gün', 'ageAtSale', 9], ['Satış qiyməti', 'price', 14], ['Diler qiyməti', 'dealerPrice', 14], ...(k.margin !== null ? [['Marja', 'margin', 12] as [string, string, number]] : [])],
      a.sales.map((s) => ({ ...s, date: bakuDate(s.soldAt) })));
    const ST: Record<string, string> = { CANCELLED: 'Diler ləğv etdi', EXPIRED: 'Vaxtı bitdi', REJECTED: 'Rədd edildi' };
    sheet('Uğursuz rezervlər', [['Rezerv vaxtı', 'date', 18], ['Diler', 'dealer', 26], ['Maşın', 'car', 32], ['VIN', 'vin', 20], ['Nəticə', 'st', 16], ['Məşğul saat', 'heldHours', 12], ['Qeyd', 'note', 30]],
      a.failed.map((f) => ({ ...f, date: bakuDate(f.createdAt), st: ST[f.status] })));
    return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), name: `free-stock-hesabat-${a.from}${a.to !== a.from ? `_${a.to}` : ''}.xlsx` };
  }
}
