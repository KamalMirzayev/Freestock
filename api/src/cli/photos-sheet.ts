/**
 * Contact sheet of the photos in a folder (one row per subfolder, file name over each thumbnail), small
 * enough to send in chat so someone can say which model each photo shows:
 *   docker compose -p freestock exec api node dist/cli/photos-sheet.js "/tmp/modeller/4 Brend üzrə şəkillər" /tmp/sheet.jpg
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp, { OverlayOptions } from 'sharp';

const [root, out = '/tmp/sheet.jpg'] = process.argv.slice(2);
if (!root) { console.error('Usage: node dist/cli/photos-sheet.js /folder [/tmp/sheet.jpg]'); process.exit(2); }
const W = 400, H = 260, L = 24;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const tiles: { dir: string; label: string; file: string; row: number; col: number }[] = [];
let row = 0;
const addRow = (dir: string, label: string) => {
  const files = readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort();
  files.forEach((f, col) => tiles.push({ dir, label, file: f, row, col }));
  if (files.length) row++;
};
addRow(root, '');
for (const d of readdirSync(root).sort()) if (statSync(join(root, d)).isDirectory()) addRow(join(root, d), `${d} / `);

(async () => {
  if (!tiles.length) throw new Error('No photos found');
  const cols = Math.max(...tiles.map((t) => t.col)) + 1;
  const parts: OverlayOptions[] = [];
  for (const t of tiles) {
    parts.push({ input: await sharp(join(t.dir, t.file), { limitInputPixels: 300_000_000 }).rotate().resize(W, H, { fit: 'cover' }).jpeg().toBuffer(), left: t.col * W, top: t.row * (H + L) + L });
    parts.push({ input: Buffer.from(`<svg width="${W}" height="${L}"><rect width="100%" height="100%" fill="#fff"/><text x="6" y="17" font-size="15" font-family="sans-serif">${esc(t.label + t.file)}</text></svg>`), left: t.col * W, top: t.row * (H + L) });
  }
  await sharp({ create: { width: cols * W, height: row * (H + L), channels: 3, background: '#fff' } }).composite(parts).jpeg({ quality: 80 }).toFile(out);
  console.log(`${tiles.length} photos → ${out}`);
})().catch((e) => { console.error((e as Error).message); process.exitCode = 1; });
