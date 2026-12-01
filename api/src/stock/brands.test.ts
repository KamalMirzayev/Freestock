import { describe, expect, it } from 'vitest';
import { canonicalBrand } from './brands';

describe('brands', () => {
  it('normalises spelling variants', () => {
    expect(canonicalBrand(' TOYOTA ')).toBe('Toyota');
    expect(canonicalBrand('Tayota')).toBe('Toyota');
    expect(canonicalBrand('Mitsubishi Motors')).toBe('Mitsubishi');
    expect(canonicalBrand('byd')).toBe('BYD');
    expect(canonicalBrand('MAZDA')).toBe('Mazda');
  });
  it('rejects other brands', () => {
    expect(canonicalBrand('Honda')).toBeNull();
    expect(canonicalBrand('')).toBeNull();
  });
});
