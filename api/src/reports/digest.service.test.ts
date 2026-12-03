import { describe, expect, it } from 'vitest';
import { ageingChange } from './digest.service';

describe('daily ageing summary', () => {
  it('detects cars entering free stock', () => expect(ageingChange(30, 1)).toBe('NEW'));
  it('detects cars moving to an older tier', () => {
    expect(ageingChange(90, 1)).toBe('OLDER');
    expect(ageingChange(71, 3)).toBe('OLDER');
    expect(ageingChange(50, 1)).toBe('OLDER');
  });
  it('flags 120/150/180-day milestones', () => expect(ageingChange(120, 1)).toBe('ALERT'));
  it('ignores cars that did not change', () => {
    expect(ageingChange(95, 1)).toBeNull();
    expect(ageingChange(40, 1)).toBeNull();
    expect(ageingChange(20, 1)).toBeNull();
  });
});
