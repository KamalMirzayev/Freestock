import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { composeCardImage, keepLargestSubject, scoreCandidate } from './photo-auto.service';

const c = (title: string, licence = 'CC BY-SA 4.0', width = 4000, height = 2600) => ({ title, licence, width, height, url: 'u', artist: 'a', page: title });

describe('photo candidate scoring', () => {
  it('prefers the exact year and a front view', () => {
    const a = scoreCandidate(c('2025 Toyota Camry LE, front left.jpg'), 'Toyota', 'Camry', 2025)!;
    const b = scoreCandidate(c('2025 Toyota Camry LE.jpg'), 'Toyota', 'Camry', 2025)!;
    expect(a).toBeGreaterThan(b);
    expect(scoreCandidate(c('Toyota Camry Hong Kong (2019).jpg'), 'Toyota', 'Camry', 2025)).toBeNull();
  });
  it('rejects rear, interior and non-commercial licences', () => {
    expect(scoreCandidate(c('2025 Toyota Camry rear.jpg'), 'Toyota', 'Camry', 2025)).toBeNull();
    expect(scoreCandidate(c('Toyota Camry interior 2025.jpg'), 'Toyota', 'Camry', 2025)).toBeNull();
    expect(scoreCandidate(c('2025 Toyota Camry.jpg', 'CC BY-NC 4.0'), 'Toyota', 'Camry', 2025)).toBeNull();
  });
  it('ignores photo dates and sibling models', () => {
    expect(scoreCandidate(c('2003 Toyota RAV4 L, front left, 06-15-2025.jpg'), 'Toyota', 'RAV4', 2025)).toBeNull();
    expect(scoreCandidate(c('2025 Toyota RAV4 Hybrid Adventure.jpg'), 'Toyota', 'RAV4', 2025)).not.toBeNull();
    expect(scoreCandidate(c('2025 Toyota Corolla Cross Red Bull.jpg'), 'Toyota', 'Corolla', 2025)).toBeNull();
    expect(scoreCandidate(c('BYD Sealion 6 DM-i 2025.jpg'), 'BYD', 'Seal U', 2025)).toBeNull();
    expect(scoreCandidate(c('BYD Seal U DM-i (2025).jpg'), 'BYD', 'Seal U', 2025)).not.toBeNull();
  });
  it('requires the model name and a landscape photo', () => {
    expect(scoreCandidate(c('2025 Toyota Corolla.jpg'), 'Toyota', 'Camry', 2025)).toBeNull();
    expect(scoreCandidate(c('2025 Mazda CX-60.jpg', 'CC0', 2000, 3000), 'Mazda', 'CX-60', 2025)).toBeNull();
    expect(scoreCandidate(c('Mazda CX-60 2025 front.jpg', 'CC0'), 'Mazda', 'CX-60', 2025)).not.toBeNull();
  });
});

describe('card image', () => {
  it('keeps only the largest subject', async () => {
    const W = 400, H = 200, px = Buffer.alloc(W * H * 4);
    const box = (x0: number, y0: number, w: number, h: number) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const i = (y * W + x) * 4; px[i] = 200; px[i + 3] = 255; } };
    box(20, 60, 220, 100); // car
    box(320, 40, 30, 140); // person
    const png = await sharp(px, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
    const out = await keepLargestSubject(png);
    const a = await sharp(out!).extractChannel(3).raw().toBuffer();
    expect(a[100 * W + 100]).toBeGreaterThan(200);
    expect(a[100 * W + 335]).toBeLessThan(30);
  });
  it('falls back to the whole photo without the background service', async () => {
    const src = await sharp({ create: { width: 1600, height: 1000, channels: 3, background: '#888' } }).jpeg().toBuffer();
    const meta = await sharp(Buffer.from(await composeCardImage(src))).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 1600, 1000]);
  });
});

describe('searchNames', () => {
  it('drops New/EV and adds market names', async () => {
    const { searchNames } = await import('./photo-auto.service');
    expect(searchNames('BYD', 'Yuan Up EV')).toEqual(['Yuan Up EV', 'Yuan Up', 'Atto 2']);
    expect(searchNames('Mitsubishi', 'NEW L200')).toEqual(['NEW L200', 'L200', 'Triton']);
    expect(searchNames('Toyota', 'RAV4')).toEqual(['RAV4']);
  });
});

describe('model generation', () => {
  const base = { url: 'u', width: 3000, height: 2000, licence: 'CC BY-SA 4.0', artist: 'a', page: 'p' };
  it('rejects photos taken years before the model year', async () => {
    const { scoreCandidate, takenYear } = await import('./photo-auto.service');
    expect(takenYear('Toyota RAV4 2026 20260202.jpg', '')).toBe(2026);
    expect(takenYear('x.jpg', '2019:05:01 10:00:00')).toBe(2019);
    expect(scoreCandidate({ ...base, title: 'Toyota Land Cruiser Prado front.jpg', taken: 2017 }, 'Toyota', 'Land Cruiser Prado', 2026)).toBeNull();
    expect(scoreCandidate({ ...base, title: 'Toyota Land Cruiser Prado 2018 front.jpg' }, 'Toyota', 'Land Cruiser Prado', 2026)).toBeNull();
    expect(scoreCandidate({ ...base, title: 'Toyota RAV4 front.jpg', taken: 2025 }, 'Toyota', 'RAV4', 2026)).not.toBeNull();
    expect(scoreCandidate({ ...base, title: 'Toyota Land Cruiser Prado front.jpg' }, 'Toyota', 'Land Cruiser Prado', 2026)).toBeNull();
  });
});

describe('names and generations', () => {
  const base = { url: 'u', width: 3000, height: 2000, licence: 'CC BY-SA 4.0', artist: 'a', page: 'p' };
  it('finds Mazda CX-5 written as CX5, and reads short years', async () => {
    const { searchNames, scoreCandidate, titleYears } = await import('./photo-auto.service');
    expect(searchNames('Mazda', 'CX5')).toEqual(['CX5', 'CX-5']);
    expect(titleYears("Mazda CX-5 L AWD '26 front")).toContain(2026);
    expect(scoreCandidate({ ...base, title: "Mazda CX-5 L AWD '26 front.jpg" }, 'Mazda', 'CX-5', 2026)).not.toBeNull();
  });
  it('keeps the current Prado and Camry generation only', async () => {
    const { searchNames, scoreCandidate, generationOf } = await import('./photo-auto.service');
    expect(searchNames('Toyota', 'Prado')).toEqual(['Prado', 'Land Cruiser Prado', 'Land Cruiser 250']);
    const prado = generationOf('Toyota', 'Prado');
    expect(scoreCandidate({ ...base, title: 'Toyota Land Cruiser 250 front 2024.jpg', taken: 2024 }, 'Toyota', 'Land Cruiser 250', 2026, prado)).not.toBeNull();
    expect(scoreCandidate({ ...base, title: 'Toyota Land Cruiser Prado J150 front.jpg', taken: 2026 }, 'Toyota', 'Land Cruiser Prado', 2026, prado)).toBeNull();
    expect(scoreCandidate({ ...base, title: 'Toyota Land Cruiser Prado front.jpg', taken: 2026 }, 'Toyota', 'Land Cruiser Prado', 2026, prado)).toBeNull();
    expect(scoreCandidate({ ...base, title: 'TOYOTA CAMRY (XV80) China (41).jpg', taken: 2024 }, 'Toyota', 'Camry', 2026)).not.toBeNull();
    expect(scoreCandidate({ ...base, title: 'Toyota Camry XV70 front.jpg', taken: 2026 }, 'Toyota', 'Camry', 2026)).toBeNull();
    expect(scoreCandidate({ ...base, title: 'Toyota Camry front.jpg', taken: 2026 }, 'Toyota', 'Camry', 2026)).toBeNull();
  });
  it('handles the brand inside the model name, photo months and EV siblings', async () => {
    const { searchNames, scoreCandidate, generationOf } = await import('./photo-auto.service');
    expect(searchNames('Mazda', 'Mazda CX5')).toContain('CX-5');
    expect(generationOf('Toyota', 'Toyota Prado')).toBeDefined();
    expect(scoreCandidate({ ...base, title: 'Moscow, Toyota Landcruiser Prado, May 2026 01.jpg', taken: 2026 }, 'Toyota', 'Landcruiser Prado', 2026, generationOf('Toyota', 'Prado'))).toBeNull();
    expect(scoreCandidate({ ...base, title: 'BYD Sealion 6 DM-i 2026 front.jpg' }, 'BYD', 'Sealion 6 EV', 2026)).toBeNull();
    expect(scoreCandidate({ ...base, title: 'BYD Sealion 6 DM-i 1.5 Premium 2025.jpg' }, 'BYD', 'Sealion 6', 2025, undefined, 'Sealion 6 EV')).toBeNull();
    expect(scoreCandidate({ ...base, title: '25 Toyota GR Corolla Core.jpg' }, 'Toyota', 'Corolla', 2025)).toBeNull();
    expect(scoreCandidate({ ...base, title: '2026 Toyota Corolla Cross GR Sport front.jpg' }, 'Toyota', 'Corolla Cross', 2026)).not.toBeNull();
    expect(scoreCandidate({ ...base, title: '19 Mitsubishi Outlander Sport LE.jpg', taken: 2026 }, 'Mitsubishi', 'Outlander Sport', 2026)).toBeNull();
    expect(scoreCandidate({ ...base, title: 'Mitsubishi Outlander Sport \'19 front.jpg', taken: 2026 }, 'Mitsubishi', 'Outlander Sport', 2026)).toBeNull();
  });
});
