import { describe, expect, it } from 'vitest';
import { dealerStats, monthStart } from './reports.service';

const t0 = new Date('2026-12-05T08:00:00Z');
const h = (n: number) => new Date(t0.getTime() + n * 3_600_000);
const r = (dealerId: string, status: 'APPROVED' | 'CANCELLED' | 'EXPIRED' | 'REJECTED' | 'ACTIVE', end: number) =>
  ({ dealerId, status, createdAt: t0, decidedAt: status === 'EXPIRED' ? h(48) : h(end), expiresAt: h(48) });

describe('dealer behaviour report', () => {
  const dealers = [{ id: 'a', name: 'A', voen: '1', active: true }, { id: 'b', name: 'B', voen: '2', active: true }];
  const stats = dealerStats(dealers, [
    r('a', 'CANCELLED', 40), r('a', 'CANCELLED', 20), r('a', 'EXPIRED', 48), r('a', 'APPROVED', 5),
    r('b', 'APPROVED', 2), r('b', 'APPROVED', 3), r('b', 'CANCELLED', 1),
  ], [{ dealerId: 'a', dealerPrice: 50000 }, { dealerId: 'b', dealerPrice: 40000 }, { dealerId: 'b', dealerPrice: 30000 }]);
  const a = stats.find((s) => s.dealerId === 'a')!, b = stats.find((s) => s.dealerId === 'b')!;
  it('counts outcomes and conversion', () => {
    expect([a.reservations, a.sold, a.cancelled, a.expired]).toEqual([4, 1, 2, 1]);
    expect(a.conversion).toBe(0.25);
    expect(b.conversion).toBeCloseTo(0.67, 2);
  });
  it('sums hours stock was held without a sale', () => {
    expect(a.blockedHours).toBe(108);
    expect(a.avgHoursToCancel).toBe(30);
  });
  it('flags dealers who keep blocking stock and lists them first', () => {
    expect(a.risk).toBe(true);
    expect(b.risk).toBe(false);
    expect(stats[0].dealerId).toBe('a');
    expect(b.salesValue).toBe(70000);
  });
  it('months start at Baku midnight', () => expect(monthStart('2026-12').toISOString()).toBe('2026-11-30T20:00:00.000Z'));
});
