import { describe, expect, it } from 'vitest';
import { computeProgress, tierForAge } from './tiers';
import { ageInDays, periodOf } from '../common/time';

describe('tiers', () => {
  it('maps ages to tiers', () => {
    expect(tierForAge(59)).toBeNull();
    expect(tierForAge(60)?.id).toBe(60);
    expect(tierForAge(79)?.id).toBe(70);
    expect(tierForAge(89)?.id).toBe(80);
    expect(tierForAge(90)?.id).toBe(90);
    expect(tierForAge(400)?.id).toBe(90);
  });
  it('only 90+ is open with no sales', () => {
    expect(computeProgress([]).open).toEqual({ 90: true, 80: false, 70: false, 60: false });
  });
  it('one 90+ sale opens 80-89', () => {
    const p = computeProgress([95]);
    expect(p.open[80]).toBe(true);
    expect(p.open[70]).toBe(false);
  });
  it('an 80-89 sale alone does not open anything (needs a 90+ first)', () => {
    expect(computeProgress([85]).open[80]).toBe(false);
  });
  it('90+ sales count toward the 80+ requirement', () => {
    expect(computeProgress([95, 120]).open[70]).toBe(true);
    expect(computeProgress([95, 82]).open[70]).toBe(true);
  });
  it('three 70+ sales open 60-69 only when 70-79 is open', () => {
    expect(computeProgress([95, 85, 72]).open[60]).toBe(true);
    expect(computeProgress([75, 75, 75]).open[60]).toBe(false);
    expect(computeProgress([95, 75, 75]).open[60]).toBe(false);
  });
  it('reports highest open tier', () => {
    expect(computeProgress([95, 85, 72]).highestOpen).toBe(60);
    expect(computeProgress([]).highestOpen).toBe(90);
  });
});

describe('time', () => {
  it('uses Baku calendar for period and age', () => {
    // 2026-11-30 21:30 UTC is already 2026-12-01 01:30 in Baku
    const now = new Date('2026-11-30T21:30:00Z');
    expect(periodOf(now)).toBe('2026-12');
    expect(ageInDays(new Date('2026-09-02'), now)).toBe(90);
  });
});
