import { Injectable, Logger, OnApplicationBootstrap, ServiceUnavailableException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import sharp from 'sharp';
import { config } from '../common/config';
import { PrismaService } from '../prisma/prisma.service';
import { photoKey } from './photo.service';

/** Wikimedia asks automated clients to identify themselves; no personal data here. */
const UA = 'GroupMotorsFreeStock/1.0 (https://diler.groupmotors.az; photo lookup)';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
/** Licences that allow commercial use and modification (background removal). */
const LICENCE_OK = /^(cc0|public domain|pd|cc[ -]by(-sa)?[ -](2\.0|2\.5|3\.0|4\.0))/i;
const BAD_WORDS = /\b(rear|back|heck|interior|inside|cockpit|dashboard|dash|engine|motor bay|seat|seats|trunk|boot|wheel|rim|badge|emblem|logo|light|lamp|taillight|headlight|grille|detail|steering|crash|accident|wreck|damaged|race|rally|police|taxi|ambulance|ambulans|krankenwagen|rettungswagen|pace car|safety car|fire|firefighter|rescue|bev|modified|tuning|model car|toy|scale|diecast|lego|drawing|sketch|render|patent|brochure|concept|prototype)\b/i;
const GOOD_WORDS = /\b(front|front[- ]left|front[- ]right|frontal|3\/4|three[- ]quarter|side|profile|exterior)\b/i;
export const BG = '#f4f6f5';

export interface Candidate { title: string; url: string; width: number; height: number; licence: string; artist: string; page: string; /** Year the photo was taken, when known. */ taken?: number }

const stripHtml = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();

const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9а-я]+/gi, ' ').trim().split(' ').filter(Boolean);
/** Words that, right after the model name, mean a different model ("Corolla Cross", "Corolla Concept"). */
/** Words that, right before the model name, mean a different model. */
const PREFIX_VARIANTS = new Set(['gr', 'amg', 'rs']);
const VARIANTS = new Set(['cross', 'concept', 'prototype', 'sport', 'sportback', 'van', 'coupe', 'cabrio', 'convertible']);
/** Dates like 05-24-2025 or 2025-04-09 are when the photo was taken, not the model year. */
const stripDates = (s: string) => s.replace(/\b\d{1,2}[-./]\d{1,2}[-./](19|20)\d{2}\b/g, ' ').replace(/\b(19|20)\d{2}[-./]\d{2}[-./]\d{2}\b/g, ' ').replace(/\(\d{8}[^)]*\)/g, ' ')
  // "May 2026" in a title is when the photo was taken, not the model year.
  .replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.? (19|20)\d{2}\b/gi, ' ');

/** Year a photo was taken: from the file's metadata, else from a date in its title (20260202, 2026-02-02, 02-02-2026). */
export function takenYear(title: string, meta: string): number | undefined {
  const m = /\b((?:19|20)\d{2})[-:./]\d{2}[-:./]\d{2}/.exec(meta) ?? /\b((?:19|20)\d{2})\b/.exec(meta);
  if (m) return Number(m[1]);
  const t = /\b((?:19|20)\d{2})(?:[01]\d)(?:[0-3]\d)\b/.exec(title) ?? /\b((?:19|20)\d{2})[-.](?:[01]\d)[-.](?:[0-3]\d)\b/.exec(title) ?? /\b(?:[0-3]?\d)[-.](?:[01]?\d)[-.]((?:19|20)\d{2})\b/.exec(title);
  return t ? Number(t[1]) : undefined;
}

/** Higher is better; null = unusable. Pure so it can be unit tested. */
export function scoreCandidate(c: Candidate, brand: string, model: string, year: number, gen: Generation | undefined = generationOf(brand, model), stockModel = model): number | null {
  if (!LICENCE_OK.test(c.licence)) return null;
  const t = c.title.replace(/\.(jpe?g|png|webp|tiff?)$/i, '').replace(/_/g, ' ');
  if (BAD_WORDS.test(t)) return null;
  // An electric model must not get its plug-in hybrid sibling's photo (Sealion 6 EV vs DM-i).
  if (/\b(ev|bev)\b/i.test(stockModel) && /\b(dm-?i|phev|hybrid)\b/i.test(t)) return null;
  if (c.width < 1200 || c.width / c.height < 1.2 || c.width / c.height > 2.4) return null;
  // The model name must appear as whole words in order ("Seal U" must not match "Sealion").
  const tt = tokens(t), mt = tokens(model);
  const at = tt.findIndex((_, i) => mt.every((w, j) => tt[i + j] === w));
  if (at < 0) return null;
  // "GR Corolla", "GR Yaris": a performance model of its own, not the stock car.
  const before = tt[at - 1];
  if (before && PREFIX_VARIANTS.has(before) && !mt.includes(before)) return null;
  const after = tt[at + mt.length];
  if (after && VARIANTS.has(after) && !mt.includes(after)) return null;
  let score = 0;
  if (tt.includes(tokens(brand)[0])) score += 2;
  // Same model year only: the title names the year, or the photo was taken around it (a launch car the
  // year before counts) and the title names no other year. Undated photos are skipped: they are
  // too often an older generation.
  const years = titleYears(t);
  if (gen?.exclude?.test(t)) return null;
  // Known generation: its code in the title (Camry XV80, Prado J250) proves it is the current car,
  // even when the photo was taken a year or two before the model year.
  const genOk = !!gen && (gen.require.test(t) || (!!gen.since && years.some((y) => y >= gen.since! && y <= year + 1)));
  const titled = years.includes(year);
  const takenOk = !gen?.strict && !!c.taken && c.taken >= year - 1 && c.taken <= year + 1 && years.every((y) => Math.abs(y - year) <= 1);
  if (!titled && !takenOk && !genOk) return null;
  if (gen?.strict && !genOk) return null;
  if (titled) score += 6;
  if (takenOk) score += 4;
  if (genOk) score += 6;
  if (GOOD_WORDS.test(t)) score += 3;
  if (/\bfront\b/i.test(t) && /\b(left|right)\b/i.test(t)) score += 2;
  score += Math.min(2, c.width / 2000);
  return score;
}

/** Model years in a title: 2026, and the short form '26 ("Mazda CX-5 L AWD '26"). Photo dates are ignored. */
export function titleYears(t: string): number[] {
  const s = stripDates(t);
  return [...[...s.matchAll(/\b(19|20)\d{2}\b/g)].map((m) => Number(m[0])), ...[...s.matchAll(/(?:['’]|^\s*)(\d{2})\b(?![-./]\d)/g)].map((m) => 2000 + Number(m[1]))];
}

/** Same car under other names on Commons (market names, "New"/"EV" words that photo titles rarely carry). */
const ALIASES: Record<string, string[]> = {
  'byd|yuan up': ['Atto 2'],
  'byd|sealion 6': ['Seal U', 'Song Plus'],
  'mitsubishi|l200': ['Triton'],
  'toyota|prado': ['Land Cruiser Prado', 'Land Cruiser 250'],
  'toyota|land cruiser prado': ['Land Cruiser 250'],
};
const baseName = (model: string, brand = '') => model.replace(brand ? new RegExp(`^\\s*${brand.replace(/[^a-z0-9]/gi, '')}\\b`, 'i') : /^$/, ' ').replace(/\b(new|yeni)\b/gi, ' ').replace(/\b(ev|bev|dm-?i|phev|hev)\b/gi, ' ').replace(/\s+/g, ' ').trim();
export function searchNames(brand: string, model: string): string[] {
  const base = baseName(model, brand);
  const key = `${brand.toLowerCase()}|${base.toLowerCase()}`;
  // Mazda writes "CX-5" where stock files say "CX5" (and the other way round).
  const cx = /^cx-?(\d+)$/i.exec(base);
  const cxNames = cx ? [`CX-${cx[1]}`, `CX${cx[1]}`] : [];
  return [...new Set([model.trim(), base, ...cxNames, ...(ALIASES[key] ?? [])].filter(Boolean))];
}

/**
 * Current generation of models whose older generations look alike on photos. `require`: the generation's
 * code in a title proves the photo shows it; `since`: a model year in the title from then on also does
 * (left out where older generations were still sold under the same years); `exclude`:
 * older generations' codes. `strict`: the photo date alone is not enough (old cars are still photographed).
 */
interface Generation { since?: number; require: RegExp; exclude?: RegExp; strict?: boolean }
const GENERATIONS: Record<string, Generation> = {
  'toyota|prado': { require: /\b(j ?250|250 series|land cruiser 250|lc ?250)\b/i, exclude: /\b(j ?90|j ?95|j ?120|j ?150|kdj|vzj|grj|trj|kzj|lc ?150)\b/i, strict: true },
  'toyota|land cruiser prado': { require: /\b(j ?250|250 series|land cruiser 250|lc ?250)\b/i, exclude: /\b(j ?90|j ?95|j ?120|j ?150|kdj|vzj|grj|trj|kzj|lc ?150)\b/i, strict: true },
  'toyota|land cruiser 250': { since: 2024, require: /\b250\b/i, exclude: /\b(j ?150|j ?120)\b/i },
  'toyota|camry': { since: 2025, require: /\bxv ?80\b/i, exclude: /\b(xv ?70|xv ?50|xv ?40|xv ?30)\b/i, strict: true },
};
export function generationOf(brand: string, model: string): Generation | undefined {
  return GENERATIONS[`${brand.toLowerCase()}|${baseName(model, brand).toLowerCase()}`];
}

@Injectable()
export class PhotoAutoService implements OnApplicationBootstrap {
  private readonly log = new Logger('PhotoAuto');
  private running = false;

  constructor(private readonly db: PrismaService) {}

  /** Also look for missing photos shortly after start-up (e.g. after a deploy). */
  onApplicationBootstrap() {
    setTimeout(() => void this.fillMissing().catch((e) => this.log.warn(`photo fill failed: ${(e as Error).message}`)), 30_000).unref();
  }

  private async commons(query: string): Promise<Candidate[]> {
    const p = new URLSearchParams({
      action: 'query', format: 'json', generator: 'search', gsrsearch: `${query} filetype:bitmap`, gsrnamespace: '6', gsrlimit: '50',
      prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiextmetadatafilter: 'LicenseShortName|Artist|DateTimeOriginal|DateTime', iiurlwidth: '2400',
    });
    const res = await fetch(`${COMMONS}?${p}`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`commons ${res.status}`);
    const j = (await res.json()) as { query?: { pages?: Record<string, { title: string; imageinfo?: { thumburl?: string; url: string; width: number; height: number; descriptionurl: string; extmetadata?: Record<string, { value: string }> }[] }> } };
    return Object.values(j.query?.pages ?? {}).flatMap((pg) => {
      const i = pg.imageinfo?.[0];
      if (!i) return [];
      return [{ title: pg.title.replace(/^File:/, ''), url: i.thumburl ?? i.url, width: i.width, height: i.height, page: i.descriptionurl,
        licence: stripHtml(i.extmetadata?.LicenseShortName?.value ?? ''), artist: stripHtml(i.extmetadata?.Artist?.value ?? 'Wikimedia Commons').slice(0, 80),
        taken: takenYear(pg.title, stripHtml(i.extmetadata?.DateTimeOriginal?.value ?? i.extmetadata?.DateTime?.value ?? '')) }];
    });
  }

  /** Openverse (openverse.org): openly licensed images from Flickr and other collections, commercial use and changes allowed. */
  private async openverse(query: string): Promise<Candidate[]> {
    const p = new URLSearchParams({ q: query, license_type: 'commercial,modification', page_size: '40', mature: 'false' });
    const res = await fetch(`https://api.openverse.org/v1/images/?${p}`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`openverse ${res.status}`);
    const j = (await res.json()) as { results?: { title?: string; url: string; width?: number; height?: number; creator?: string; license: string; license_version?: string; foreign_landing_url?: string; source?: string; tags?: { name: string }[] }[] };
    return (j.results ?? []).filter((r) => r.source !== 'wikimedia' && r.url).map((r) => ({
      title: `${r.title ?? ''} ${(r.tags ?? []).map((x) => x.name).filter((n) => /^(19|20)\d{2}$/.test(n)).join(' ')}`.trim(),
      url: r.url, width: r.width ?? 0, height: r.height ?? 1, page: r.foreign_landing_url ?? r.url,
      licence: r.license === 'cc0' ? 'CC0' : r.license === 'pdm' ? 'Public domain' : `CC ${r.license.toUpperCase()} ${r.license_version ?? ''}`.trim(),
      artist: (r.creator ?? r.source ?? 'Openverse').slice(0, 80),
    }));
  }

  /** Best candidates for a model-year, best first. */
  async candidates(brand: string, model: string, year: number, exclude: string[] = []) {
    const seen = new Map<string, { c: Candidate; name: string }>();
    for (const name of searchNames(brand, model)) {
      for (const q of [`${brand} ${name} ${year}`, `${brand} ${name}`]) {
        for (const c of await this.commons(q)) if (!exclude.includes(c.page) && !seen.has(c.page)) seen.set(c.page, { c, name });
      }
      // Other open collections; a failure there never blocks Wikimedia results.
      for (const c of await this.openverse(`${brand} ${name} ${year}`).catch(() => [] as Candidate[])) if (!exclude.includes(c.page) && !seen.has(c.page)) seen.set(c.page, { c, name });
    }
    return [...seen.values()]
      .map(({ c, name }) => ({ c, s: scoreCandidate(c, brand, name, year, generationOf(brand, model) ?? generationOf(brand, name), model) }))
      .filter((x): x is { c: Candidate; s: number } => x.s !== null)
      .sort((a, b) => b.s - a.s)
      .map((x) => ({ ...x.c, score: x.s }));
  }

  /** Downloads, removes the background (if the service is configured) and composes a uniform 16:10 card image. */
  async render(url: string, allowPlain = true): Promise<Uint8Array<ArrayBuffer>> {
    // Only download from Wikimedia's and Flickr's image hosts, whatever the search response says.
    const u = new URL(url);
    if (u.protocol !== 'https:' || !(['upload.wikimedia.org', 'thumb.wikimedia.org', 'live.staticflickr.com'].includes(u.hostname) || /^farm\d+\.staticflickr\.com$/.test(u.hostname))) throw new Error('unexpected image host');
    const res = await fetch(url, { headers: { 'user-agent': UA }, redirect: 'error', signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`download ${res.status}`);
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > 15 * 1024 * 1024) throw new Error('too large');
    const src = Buffer.from(await res.arrayBuffer());
    return composeCardImage(src, config.IMGPROC_URL, allowPlain);
  }

  /** Finds and stores a photo for one model-year. Returns true when one was stored. Never replaces an admin upload. */
  async fill(brand: string, model: string, year: number, opts: { exclude?: string[]; by?: string; next?: boolean; force?: boolean } = {}) {
    const [brandKey, modelKey] = photoKey(brand, model).split('|');
    const existing = await this.db.modelPhoto.findUnique({ where: { brandKey_modelKey_year: { brandKey, modelKey, year } } });
    // An admin upload is only replaced when the admin explicitly asks for another photo.
    if (existing?.source === 'UPLOAD' && !opts.next) return false;
    const exclude = [...new Set([...(existing?.rejected ?? []), ...(opts.exclude ?? []), ...(opts.next && existing?.sourceUrl ? [existing.sourceUrl] : [])])].slice(-50);
    // force: re-pick an automatic photo from scratch; the current one stays if nothing better renders.
    let list: Awaited<ReturnType<PhotoAutoService['candidates']>>;
    try { list = await this.candidates(brand, model, year, exclude); }
    catch (e) { throw new ServiceUnavailableException(`Şəkil axtarışı əlçatan deyil: ${(e as Error).message}`); }
    // First pass: only clean cut-outs (uniform white cards). Second pass: the best photo as it is.
    const tries = [...list.slice(0, 6).map((c) => ({ c, plain: false })), ...list.slice(0, 1).map((c) => ({ c, plain: true }))];
    for (const { c, plain } of tries) {
      try {
        const data = await this.render(c.url, plain);
        const credit = `${c.artist}, ${c.licence}`.slice(0, 160);
        const fields = { data, bytes: data.length, source: 'AUTO', credit, sourceUrl: c.page, rejected: exclude, updatedBy: opts.by ?? 'Avtomatik' };
        await this.db.modelPhoto.upsert({
          where: { brandKey_modelKey_year: { brandKey, modelKey, year } },
          create: { brandKey, modelKey, year, brand, model, ...fields },
          update: fields,
        });
        await this.db.photoMiss.deleteMany({ where: { key: `${brandKey}|${modelKey}|${year}` } });
        this.log.log(`photo ${brand} ${model} ${year}: ${c.title} (${c.licence})`);
        return true;
      } catch (e) {
        this.log.warn(`photo ${brand} ${model} ${year}: ${c.title} failed: ${(e as Error).message}`);
      }
    }
    // Remember a miss (no retry for 7 days) only when nothing suitable was found, not when downloads failed.
    if (!list.length) await this.db.photoMiss.upsert({ where: { key: `${brandKey}|${modelKey}|${year}` }, create: { key: `${brandKey}|${modelKey}|${year}` }, update: { triedAt: new Date() } });
    return false;
  }

  /** Fills every model-year in active stock without a photo. Runs after each import and nightly. */
  async fillMissing() {
    if (!config.PHOTO_AUTO || this.running || config.NODE_ENV === 'test') return { filled: 0, skipped: true };
    this.running = true;
    let filled = 0;
    try {
      const [groups, photos, misses] = await Promise.all([
        this.db.car.groupBy({ by: ['brand', 'model', 'year'], where: { status: { in: ['AVAILABLE', 'RESERVED'] } } }),
        this.db.modelPhoto.findMany({ select: { brandKey: true, modelKey: true, year: true } }),
        this.db.photoMiss.findMany({ where: { triedAt: { gt: new Date(Date.now() - 7 * 864e5) } } }),
      ]);
      const have = new Set(photos.map((p) => `${p.brandKey}|${p.modelKey}|${p.year}`));
      const skip = new Set(misses.map((m) => m.key));
      for (const g of groups) {
        const k = `${photoKey(g.brand, g.model)}|${g.year}`;
        if (have.has(k) || skip.has(k)) continue;
        have.add(k);
        try { if (await this.fill(g.brand, g.model, g.year)) filled++; } catch (e) { this.log.warn(`photo search failed: ${(e as Error).message}`); }
        await new Promise((r) => setTimeout(r, 1000)); // be polite to the Commons API
      }
    } finally {
      this.running = false;
    }
    return { filled, skipped: false };
  }

  /** Searches again for every automatic photo under the current rules (admin uploads are kept). */
  async refreshAuto() {
    const rows = await this.db.modelPhoto.findMany({ where: { source: 'AUTO' }, select: { brand: true, model: true, year: true, sourceUrl: true } });
    let done = 0;
    for (const r of rows) {
      try {
        if (await this.fill(r.brand, r.model, r.year, { by: 'Avtomatik (yeniləndi)', force: true })) done++;
        else {
          // Nothing passes the current rules (e.g. no same-year photo): an older generation is worse than none.
          const [brandKey, modelKey] = photoKey(r.brand, r.model).split('|');
          await this.db.modelPhoto.deleteMany({ where: { brandKey, modelKey, year: r.year, source: 'AUTO' } });
          this.log.log(`refresh ${r.brand} ${r.model} ${r.year}: no photo passes, removed`);
        }
      } catch (e) { this.log.warn(`refresh ${r.brand} ${r.model} ${r.year} failed: ${(e as Error).message}`); }
      await new Promise((res) => setTimeout(res, 1000));
    }
    return { total: rows.length, done };
  }

  /** Re-composes automatic photos from their Commons source (e.g. after the card layout changed). Admin uploads are left alone. */
  async rerenderAuto() {
    const rows = await this.db.modelPhoto.findMany({ where: { source: 'AUTO' }, select: { id: true, brand: true, model: true, year: true, sourceUrl: true } });
    let done = 0;
    for (const r of rows) {
      try {
        const c = (await this.candidates(r.brand, r.model, r.year)).find((x) => x.page === r.sourceUrl);
        if (!c) { this.log.warn(`rerender ${r.brand} ${r.model} ${r.year}: source not found, kept`); continue; }
        const data = await this.render(c.url);
        await this.db.modelPhoto.update({ where: { id: r.id }, data: { data, bytes: data.length } });
        done++;
      } catch (e) { this.log.warn(`rerender ${r.brand} ${r.model} ${r.year} failed: ${(e as Error).message}`); }
      await new Promise((res) => setTimeout(res, 1000));
    }
    return { total: rows.length, done };
  }

  @Cron('0 30 4 * * *', { timeZone: 'Asia/Baku' })
  nightly() { return this.fillMissing(); }
}

/**
 * Card image: background removed (via rembg when available), trimmed to the car, centred on a
 * light uniform background with a soft shadow, 1280x800 WebP.
 */
/** One of our own photos as photographed: upright, at most 1600×1000, WebP, metadata (EXIF/GPS) stripped. */
export async function originalImage(src: Buffer): Promise<Uint8Array<ArrayBuffer>> {
  const b = await sharp(src, { limitInputPixels: 120_000_000 }).rotate().resize({ width: 1600, height: 1000, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
  return new Uint8Array(b);
}

export async function composeCardImage(src: Buffer, imgprocUrl?: string, allowPlain = true): Promise<Uint8Array<ArrayBuffer>> {
  const W = 1600, H = 1000;
  const base = await sharp(src, { limitInputPixels: 120_000_000 }).rotate().resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  let cut: Buffer | null = null;
  if (imgprocUrl) {
    try {
      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array(base)], { type: 'image/png' }), 'car.png');
      fd.append('model', 'isnet-general-use');
      fd.append('ppm', 'true');
      const r = await fetch(`${imgprocUrl.replace(/\/$/, '')}/api/remove`, { method: 'POST', body: fd, signal: AbortSignal.timeout(90_000) });
      if (r.ok) cut = Buffer.from(await r.arrayBuffer());
    } catch { /* fall back to the original photo */ }
  }
  if (cut) cut = await keepLargestSubject(cut);
  // A car cut off by the photo's own frame looks broken on a card: let the caller try the next photo.
  if (cut && (await touchesFrame(cut))) { if (!allowPlain) throw new Error('car is cut off by the photo frame'); cut = null; }
  // A clean car cut-out is wide and low. A tall one means something (a sign, a person, a roof box) was kept
  // with the car: the original photo then looks better than a messy cut-out.
  if (cut) {
    const t = await sharp(cut).trim({ threshold: 10 }).toBuffer({ resolveWithObject: true });
    const ratio = t.info.width / t.info.height;
    if (ratio < 1.4 || ratio > 3.4) { if (!allowPlain) throw new Error('messy cut-out'); cut = null; }
  }
  if (cut) {
    const car = await sharp(cut).trim({ threshold: 10 }).resize({ width: Math.round(W * 0.9), height: Math.round(H * 0.8), fit: 'inside' }).png().toBuffer();
    const m = await sharp(car).metadata();
    const cw = m.width!, ch = m.height!;
    const left = Math.round((W - cw) / 2), top = Math.round(Math.min(H * 0.53 - ch / 2, H - ch - 14));
    const shadow = Buffer.from(`<svg width="${W}" height="${H}"><defs><filter id="b"><feGaussianBlur stdDeviation="14"/></filter></defs><ellipse cx="${W / 2}" cy="${top + ch - 6}" rx="${cw * 0.46}" ry="${Math.max(10, ch * 0.05)}" fill="#000" opacity=".18" filter="url(#b)"/></svg>`);
    const out = await sharp({ create: { width: W, height: H, channels: 3, background: BG } })
      .composite([{ input: shadow, left: 0, top: 0 }, { input: car, left, top }])
      .webp({ quality: 90 }).toBuffer();
      return new Uint8Array(out);
  }
  if (imgprocUrl && !allowPlain) throw new Error('background could not be removed');
  // The whole photo, never cropped: fitted inside the card over a blurred copy of itself.
  const bg = await sharp(base).resize({ width: W, height: H, fit: 'cover' }).blur(30).modulate({ brightness: 1.05 }).toBuffer();
  const fg = await sharp(base).resize({ width: W, height: H, fit: 'inside' }).toBuffer({ resolveWithObject: true });
  const out = await sharp(bg).composite([{ input: fg.data, left: Math.round((W - fg.info.width) / 2), top: Math.round((H - fg.info.height) / 2) }]).webp({ quality: 90 }).toBuffer();
  return new Uint8Array(out);
}

/** True when the visible subject reaches the left, right or top edge of the image (part of the car is outside the photo). */
export async function touchesFrame(cut: Buffer): Promise<boolean> {
  const { data, info } = await sharp(cut).ensureAlpha().extractChannel(3).resize({ width: 400, height: 400, fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height;
  let left = 0, right = 0, top = 0;
  for (let y = 0; y < h; y++) { if (data[y * w] > 128) left++; if (data[y * w + w - 1] > 128) right++; }
  for (let x = 0; x < w; x++) if (data[x] > 128) top++;
  // A few pixels can be a mirror or antenna; a real cut leaves a long edge.
  return left > h * 0.08 || right > h * 0.08 || top > w * 0.15;
}

/**
 * Keeps only the largest connected subject of a cut-out (drops people or a second car next to it).
 * Returns null when the cut-out kept too little or almost nothing was removed.
 */
export async function keepLargestSubject(cut: Buffer): Promise<Buffer | null> {
  const img = sharp(cut).ensureAlpha();
  const { width: W0, height: H0 } = await img.metadata();
  // Labels at up to 800 px; the mask is only a coarse "which blob" filter, the original alpha keeps the edge.
  const s = Math.min(1, 800 / Math.max(W0!, H0!));
  const w = Math.max(1, Math.round(W0! * s)), h = Math.max(1, Math.round(H0! * s));
  const a = await sharp(cut).ensureAlpha().extractChannel(3).resize(w, h, { fit: 'fill' }).raw().toBuffer();
  const label = new Int32Array(w * h).fill(-1);
  let best = -1, bestSize = 0, total = 0;
  for (let i = 0; i < w * h; i++) {
    if (a[i] <= 128 || label[i] !== -1) continue;
    const stack = [i]; label[i] = i; let size = 0;
    while (stack.length) {
      const p = stack.pop()!; size++;
      const x = p % w, y = (p - x) / w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q >= 0 && label[q] === -1 && a[q] > 128) { label[q] = i; stack.push(q); }
      }
    }
    total += size;
    if (size > bestSize) { bestSize = size; best = i; }
  }
  const ratio = bestSize / (w * h);
  if (best < 0 || ratio < 0.06 || total / (w * h) > 0.92) return null;
  // Small mask of the largest component, upscaled and blurred, multiplied into the alpha channel.
  const mask = Buffer.alloc(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = label[i] === best ? 255 : 0;
  const big = await sharp(mask, { raw: { width: w, height: h, channels: 1 } }).dilate(6).resize(W0!, H0!, { fit: 'fill' }).blur(3).extractChannel(0).raw().toBuffer();
  const rgba = await sharp(cut).ensureAlpha().raw().toBuffer();
  for (let i = 0, j = 3; i < big.length; i++, j += 4) rgba[j] = Math.min(rgba[j], big[i]);
  return sharp(rgba, { raw: { width: W0!, height: H0!, channels: 4 } }).png().toBuffer();
}
