/**
 * Free stock tier rules (confirmed with business, 2026-12-01):
 *  - 90+ days in stock: always open to every active dealer.
 *  - 70–89: opens after 1 sale of a 90+ car in the current calendar month.
 *  - 50–69: opens after 2 sales of 70+ cars (90+ sales count) in the month, and 70–89 open.
 *  - 30–49: opens after 3 sales of 50+ cars (70+ and 90+ count) in the month, and 50–69 open.
 *  (Ranges changed 2026-12-03 from 80–89 / 70–79 / 60–69.)
 *  - Period is the calendar month in Asia/Baku; it resets on the 1st.
 */
export type TierId = 90 | 70 | 50 | 30;

export interface Tier {
  id: TierId;
  minAge: number;
  maxAge: number | null;
  /** Requirement to unlock: `count` sales of cars aged at least `fromAge` this month. */
  unlock: { count: number; fromAge: number } | null;
}

export const TIERS: readonly Tier[] = [
  { id: 90, minAge: 90, maxAge: null, unlock: null },
  { id: 70, minAge: 70, maxAge: 89, unlock: { count: 1, fromAge: 90 } },
  { id: 50, minAge: 50, maxAge: 69, unlock: { count: 2, fromAge: 70 } },
  { id: 30, minAge: 30, maxAge: 49, unlock: { count: 3, fromAge: 50 } },
];

export const MIN_FREE_STOCK_AGE = 30;

export function tierForAge(age: number): Tier | null {
  return TIERS.find((t) => age >= t.minAge && (t.maxAge === null || age <= t.maxAge)) ?? null;
}

export interface TierProgress {
  open: Record<TierId, boolean>;
  counts: { from90: number; from70: number; from50: number };
  highestOpen: TierId;
}

/** `saleAges` are the ages (days) of the dealer's cars sold in the current period. */
export function computeProgress(saleAges: number[]): TierProgress {
  const from90 = saleAges.filter((a) => a >= 90).length;
  const from70 = saleAges.filter((a) => a >= 70).length;
  const from50 = saleAges.filter((a) => a >= 50).length;
  const open = { 90: true, 70: false, 50: false, 30: false } as Record<TierId, boolean>;
  open[70] = from90 >= 1;
  open[50] = open[70] && from70 >= 2;
  open[30] = open[50] && from50 >= 3;
  const highestOpen = ([30, 50, 70, 90] as TierId[]).find((t) => open[t])!;
  return { open, counts: { from90, from70, from50 }, highestOpen };
}

export interface NextUnlock { tier: TierId; fromAge: number; need: number; have: number; remaining: number }

/** The next locked tier and how many more qualifying sales open it; null when all are open. */
export function nextUnlock(p: TierProgress): NextUnlock | null {
  const t = TIERS.find((x) => x.unlock && !p.open[x.id]);
  if (!t || !t.unlock) return null;
  const have = t.unlock.fromAge === 90 ? p.counts.from90 : t.unlock.fromAge === 70 ? p.counts.from70 : p.counts.from50;
  return { tier: t.id, fromAge: t.unlock.fromAge, need: t.unlock.count, have: Math.min(have, t.unlock.count), remaining: Math.max(0, t.unlock.count - have) };
}
