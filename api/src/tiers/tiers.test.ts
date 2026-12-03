import { describe, expect, it } from 'vitest';
import { computeProgress, tierForAge } from './tiers';
import { ageInDays, periodOf } from '../common/time';

describe('tiers', () => {
  it('maps ages to tiers', () => {
    expect(tierForAge(29)).toBeNull();
    expect(tierForAge(30)?.id).toBe(30);
    expect(tierForAge(49)?.id).toBe(30);
    expect(tierForAge(50)?.id).toBe(50);
    expect(tierForAge(69)?.id).toBe(50);
    expect(tierForAge(70)?.id).toBe(70);
    expect(tierForAge(89)?.id).toBe(70);
    expect(tierForAge(90)?.id).toBe(90);
    expect(tierForAge(400)?.id).toBe(90);
  });
  it('only 90+ is open with no sales', () => {
    expect(computeProgress([]).open).toEqual({ 90: true, 70: false, 50: false, 30: false });
  });
  it('one 90+ sale opens 70-89', () => {
    const p = computeProgress([95]);
    expect(p.open[70]).toBe(true);
    expect(p.open[50]).toBe(false);
  });
  it('a 70-89 sale alone does not open anything (needs a 90+ first)', () => {
    expect(computeProgress([85]).open[70]).toBe(false);
  });
  it('90+ sales count toward the 70+ requirement', () => {
    expect(computeProgress([95, 120]).open[50]).toBe(true);
    expect(computeProgress([95, 72]).open[50]).toBe(true);
  });
  it('three 50+ sales open 30-49 only when 50-69 is open', () => {
    expect(computeProgress([95, 75, 52]).open[30]).toBe(true);
    expect(computeProgress([55, 55, 55]).open[30]).toBe(false);
    expect(computeProgress([95, 55, 55]).open[30]).toBe(false);
  });
  it('reports highest open tier', () => {
    expect(computeProgress([95, 75, 52]).highestOpen).toBe(30);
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
