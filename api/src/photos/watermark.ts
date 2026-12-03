import sharp from 'sharp';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);

/**
 * Burns the viewer's name into the image: a diagonal repeated pattern over the whole photo (hard to crop out)
 * plus a clear label in the corner. Done on the server, so it cannot be removed in the browser.
 */
export async function watermark(img: Buffer, label: string): Promise<Buffer> {
  const meta = await sharp(img).metadata();
  const w = meta.width ?? 1600, h = meta.height ?? 1000;
  const text = esc(label);
  const size = Math.max(14, Math.round(Math.min(w, h) / 28));
  const step = Math.round(size * (0.62 * label.length + 4)); // label width plus a gap
  const rows: string[] = [];
  const diag = Math.ceil(Math.hypot(w, h));
  for (let y = -diag; y < diag; y += Math.round(size * 5)) {
    for (let x = -diag + ((y / Math.round(size * 5)) % 2 ? step / 2 : 0); x < diag; x += step) rows.push(`<text x="${x}" y="${y}">${text}</text>`);
  }
  const corner = Math.round(size * 1.1);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
<g transform="translate(${w / 2} ${h / 2}) rotate(-30)" font-family="DejaVu Sans, sans-serif" font-size="${size}" font-weight="700" fill="#ffffff" fill-opacity="0.22" stroke="#000000" stroke-opacity="0.12" stroke-width="${Math.max(1, size / 18)}">${rows.join('')}</g>
<text x="${w - corner * 0.8}" y="${h - corner * 0.8}" text-anchor="end" font-family="DejaVu Sans, sans-serif" font-size="${corner}" font-weight="700" fill="#ffffff" fill-opacity="0.85" stroke="#000000" stroke-opacity="0.55" stroke-width="${Math.max(1, corner / 14)}" paint-order="stroke">${text}</text>
</svg>`;
  return sharp(img).composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).webp({ quality: 82 }).toBuffer();
}

/** Small LRU so a dealer paging through the catalogue does not re-render the same photo. */
export class LruCache<V> {
  private map = new Map<string, V>();
  constructor(private readonly max: number) {}
  get(k: string) { const v = this.map.get(k); if (v !== undefined) { this.map.delete(k); this.map.set(k, v); } return v; }
  set(k: string, v: V) { this.map.delete(k); this.map.set(k, v); while (this.map.size > this.max) this.map.delete(this.map.keys().next().value!); }
}
