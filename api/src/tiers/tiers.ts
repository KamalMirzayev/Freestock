/**
 * Free stock tier rules (confirmed with business, 2026-12-01):
 *  - 90+ days in stock: always open to every active dealer.
 *  - 80–89: opens after 1 sale of a 90+ car in the current calendar month.
 *  - 70–79: opens after 2 sales of 80+ cars (90+ sales count) in the month, and 80–89 open.
 *  - 60–69: opens after 3 sales of 70+ cars (80+ and 90+ count) in the month, and 70–79 open.
 *  - Period is the calendar month in Asia/Baku; it resets on the 1st.
 */
export type TierId = 90 | 80 | 70 | 60;

export interface Tier {
  id: TierId;
  minAge: number;
  maxAge: number | null;
  /** Requirement to unlock: `count` sales of cars aged at least `fromAge` this month. */
  unlock: { count: number; fromAge: number } | null;
}

export const TIERS: readonly Tier[] = [
  { id: 90, minAge: 90, maxAge: null, unlock: null },
  { id: 80, minAge: 80, maxAge: 89, unlock: { count: 1, fromAge: 90 } },
  { id: 70, minAge: 70, maxAge: 79, unlock: { count: 2, fromAge: 80 } },
  { id: 60, minAge: 60, maxAge: 69, unlock: { count: 3, fromAge: 70 } },
];

export const MIN_FREE_STOCK_AGE = 60;

export function tierForAge(age: number): Tier | null {
  return TIERS.find((t) => age >= t.minAge && (t.maxAge === null || age <= t.maxAge)) ?? null;
}

export interface TierProgress {
  open: Record<TierId, boolean>;
  counts: { from90: number; from80: number; from70: number };
  highestOpen: TierId;
}

/** `saleAges` are the ages (days) of the dealer's cars sold in the current period. */
export function computeProgress(saleAges: number[]): TierProgress {
  const from90 = saleAges.filter((a) => a >= 90).length;
  const from80 = saleAges.filter((a) => a >= 80).length;
  const from70 = saleAges.filter((a) => a >= 70).length;
  const open = { 90: true, 80: false, 70: false, 60: false } as Record<TierId, boolean>;
  open[80] = from90 >= 1;
  open[70] = open[80] && from80 >= 2;
  open[60] = open[70] && from70 >= 3;
  const highestOpen = ([60, 70, 80, 90] as TierId[]).find((t) => open[t])!;
  return { open, counts: { from90, from80, from70 }, highestOpen };
}

export interface NextUnlock { tier: TierId; fromAge: number; need: number; have: number; remaining: number }

/** The next locked tier and how many more qualifying sales open it; null when all are open. */
export function nextUnlock(p: TierProgress): NextUnlock | null {
  const t = TIERS.find((x) => x.unlock && !p.open[x.id]);
  if (!t || !t.unlock) return null;
  const have = t.unlock.fromAge === 90 ? p.counts.from90 : t.unlock.fromAge === 80 ? p.counts.from80 : p.counts.from70;
  return { tier: t.id, fromAge: t.unlock.fromAge, need: t.unlock.count, have: Math.min(have, t.unlock.count), remaining: Math.max(0, t.unlock.count - have) };
}
