import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { LruCache, watermark } from './watermark';

describe('watermark', () => {
  it('burns the label into the photo and keeps its size', async () => {
    const img = process.env.WM_IN ? await sharp(process.env.WM_IN).resize(1600, 1000, { fit: 'inside' }).webp().toBuffer() : await sharp({ create: { width: 1600, height: 1000, channels: 3, background: '#7a8a99' } }).webp().toBuffer();
    const out = await watermark(img, 'Group Motors MMC · VÖEN 3105038051 <&>');
    if (process.env.WM_OUT) await sharp(out).png().toFile(process.env.WM_OUT);
    if (process.env.WM_IN) return;
    const m = await sharp(out).metadata();
    expect([m.width, m.height, m.format]).toEqual([1600, 1000, 'webp']);
    const { channels } = await sharp(out).stats();
    expect(channels[0].max).toBeGreaterThan(200); // white text drawn over a grey photo
  });

  it('LRU drops the oldest entry', () => {
    const c = new LruCache<number>(2);
    c.set('a', 1); c.set('b', 2); c.get('a'); c.set('c', 3);
    expect([c.get('a'), c.get('b'), c.get('c')]).toEqual([1, undefined, 3]);
  });
});
