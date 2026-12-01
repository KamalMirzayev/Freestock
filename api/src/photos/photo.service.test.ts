import { describe, expect, it } from 'vitest';
import { isRasterImage, nearestYear, photoKey } from './photo.service';

describe('model photos', () => {
  const o = [{ year: 2023 }, { year: 2025 }];
  it('exact year wins', () => expect(nearestYear([...o, { year: 2024 }], 2024).year).toBe(2024));
  it('nearest year, newer on tie', () => expect(nearestYear(o, 2024).year).toBe(2025));
  it('older stock uses closest', () => expect(nearestYear(o, 2019).year).toBe(2023));
  it('key ignores case and Azerbaijani İ/ı', () => expect(photoKey(' TOYOTA ', 'Land  Cruiser')).toBe(photoKey('toyota', 'land cruiser')));
  it('rejects svg and html', () => {
    expect(isRasterImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe(false);
    expect(isRasterImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(true);
  });
});
