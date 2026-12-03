import { Stats } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { originalImage as galleryImage } from './photo-auto.service';
import { photoKey } from './photo.service';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const MAX_BYTES = 40 * 1024 * 1024;
/** Photos tried per model folder before falling back to the first one as it is. */
const TRIES = 8;

interface Item { id: string; name: string; size?: number; folder?: { childCount: number }; file?: { mimeType?: string }; webUrl?: string; parentReference?: { driveId?: string }; '@microsoft.graph.downloadUrl'?: string }
interface Node { name: string; dir: boolean; size: number; url?: string; children(): Promise<Node[]>; read(): Promise<Buffer> }
export interface SpResult { folder: string; model?: string; years?: number[]; photo?: string; status: 'done' | 'kept' | 'no_match' | 'no_photo' | 'failed'; note?: string }

/**
 * Where a SharePoint / OneDrive folder link points: the site (host + server-relative site path) and the
 * folder path inside its "Documents" library. Accepts the browser address of a folder, including the
 * "shared?listurl=…&id=…" form that OneDrive shows for shared folders.
 */
export function parseFolderLink(link: string): { host: string; site: string; path: string } {
  let u: URL;
  try { u = new URL(link.trim()); } catch { throw new BadRequestException('Link oxunmadı'); }
  if (u.protocol !== 'https:' || !/\.sharepoint\.com$/i.test(u.hostname)) throw new BadRequestException('SharePoint/OneDrive linki olmalıdır');
  const full = decodeURIComponent(u.searchParams.get('id') ?? u.pathname);
  const m = /^(\/(?:personal|sites|teams)\/[^/]+)\/(?:Documents|Shared Documents|Shared%20Documents)\/(.+?)\/?$/i.exec(full);
  if (!m) throw new BadRequestException('Linkdə qovluq yolu tapılmadı');
  return { host: u.hostname, site: m[1], path: m[2] };
}

const BRANDS = /\b(toyota|mazda|mitsubishi|byd|lexus)\b/g;
const POWERTRAIN = /(dmi|phev|hev|ev|hybrid)$/;
/** "Yeni Mazda CX-5" → "cx5", "Toyota Camry - Silver - Orta" → "camry", "NEW L200" → "l200". */
export function normName(s: string): string {
  return s.split(' - ')[0].replace(/İ/g, 'i').toLowerCase().replace(/ı/g, 'i').replace(BRANDS, ' ').replace(/\b(yeni|new)\b/g, ' ').replace(/[^a-z0-9]+/g, '');
}
/** Folder names that mean a stock model by another name. */
const FOLDER_ALIASES: Record<string, string> = { lc250: 'prado', landcruiser250: 'prado', landcruiserprado: 'prado', sealiondmi: 'sealion6dmi' };
/** Carousel photos kept per model besides the main card photo. */
const GALLERY_MAX = 5;
const OLD = /(?<!\p{L})(köhnə|kohne|old|archive|arxiv)(?!\p{L})/iu;

/** Which stock models (normalised) a folder is for: an exact name, else the name without its powertrain if that is unique. */
export function matchFolder(folder: string, models: string[]): string[] {
  if (OLD.test(folder)) return [];
  let f = normName(folder);
  f = FOLDER_ALIASES[f] ?? f;
  const exact = models.filter((m) => normName(m) === f);
  if (exact.length) return exact;
  const strip = (s: string) => s.replace(POWERTRAIN, '');
  const loose = models.filter((m) => strip(normName(m)) === strip(f));
  if (new Set(loose.map(normName)).size === 1) return loose;
  // A short name for the only model that starts with it ("Yaris" for Yaris Cross).
  const prefix = f.length >= 3 ? models.filter((m) => normName(m).startsWith(f)) : [];
  return new Set(prefix.map(normName)).size === 1 ? prefix : [];
}

@Injectable()
export class PhotoSharepointService {
  private readonly log = new Logger('PhotoSharepoint');
  private state: { running: boolean; startedAt?: Date; by?: string; results: SpResult[]; error?: string } = { running: false, results: [] };

  constructor(private readonly db: PrismaService, private readonly settings: SettingsService) {}

  status() { return this.state; }

  private async token() {
    const m = await this.settings.msal();
    if (!m) throw new ServiceUnavailableException('Microsoft 365 (Entra) parametrləri paneldə qurulmayıb');
    const t = await m.app.acquireTokenByClientCredential({ scopes: ['https://graph.microsoft.com/.default'] });
    if (!t?.accessToken) throw new ServiceUnavailableException('Microsoft 365 token alınmadı');
    return t.accessToken;
  }

  private async graph<T>(tok: string, url: string): Promise<T> {
    const res = await fetch(url.startsWith('http') ? url : `${GRAPH}${url}`, { headers: { authorization: `Bearer ${tok}` }, redirect: 'error', signal: AbortSignal.timeout(30_000) });
    if (res.status === 403 || res.status === 401) throw new ServiceUnavailableException('Microsoft 365 tətbiqinin bu qovluğu oxumaq icazəsi yoxdur (Files.Read.All və ya Sites.Read.All, admin razılığı ilə)');
    if (!res.ok) throw new ServiceUnavailableException(`Graph ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
    return (await res.json()) as T;
  }

  private async children(tok: string, driveId: string, id: string): Promise<Item[]> {
    const out: Item[] = [];
    let next: string | undefined = `/drives/${driveId}/items/${id}/children?$top=200&$select=id,name,size,folder,file,webUrl,parentReference,@microsoft.graph.downloadUrl`;
    while (next && out.length < 2000) {
      const j: { value: Item[]; '@odata.nextLink'?: string } = await this.graph(tok, next);
      out.push(...j.value);
      next = j['@odata.nextLink'];
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  }

  private async download(it: Item): Promise<Buffer> {
    const url = it['@microsoft.graph.downloadUrl'];
    if (!url) throw new Error('no download url');
    const u = new URL(url);
    if (u.protocol !== 'https:' || !/\.sharepoint\.com$/i.test(u.hostname)) throw new Error('unexpected download host');
    if ((it.size ?? 0) > MAX_BYTES) throw new Error('too large');
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`download ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new Error('too large');
    return buf;
  }

  /** Starts the import in the background; the panel polls status(). */
  start(link: string, by: string) {
    if (this.state.running) throw new BadRequestException('İdxal artıq gedir');
    const target = parseFolderLink(link);
    this.state = { running: true, startedAt: new Date(), by, results: [] };
    void this.run(target, by)
      .catch((e) => { this.state.error = (e as Error).message; this.log.warn(`import failed: ${(e as Error).message}`); })
      .finally(() => { this.state.running = false; });
    return { started: true };
  }

  /** Imports one photo per model folder of a SharePoint/OneDrive folder. */
  async run(target: { host: string; site: string; path: string }, by: string, onResult?: (r: SpResult) => void) {
    const tok = await this.token();
    const root: Item = await this.graph(tok, `/sites/${target.host}:${target.site}:/drive/root:/${target.path.split('/').map(encodeURIComponent).join('/')}`);
    const driveId = root.parentReference?.driveId;
    if (!driveId || !root.folder) throw new BadRequestException('Link qovluğa aparmır');
    const node = (it: Item): Node => ({
      name: it.name, dir: !!it.folder, size: it.size ?? 0, url: it.webUrl,
      children: async () => (await this.children(tok, driveId, it.id)).map(node),
      read: () => this.download(it),
    });
    return this.importTree(node(root), by, onResult);
  }

  /** Imports from a directory on the server: model folders (as on SharePoint) or files named after models ("Toyota RAV4.jpg"). */
  async runLocal(dir: string, by: string, onResult?: (r: SpResult) => void) {
    const node = (p: string, st: Stats): Node => ({
      name: basename(p), dir: st.isDirectory(), size: st.size,
      children: async () => {
        const names = (await readdir(p)).filter((n) => !n.startsWith('.')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
        return Promise.all(names.map(async (n) => node(join(p, n), await stat(join(p, n)))));
      },
      read: () => readFile(p),
    });
    const st = await stat(dir).catch(() => null);
    if (!st?.isDirectory()) throw new BadRequestException(`Qovluq tapılmadı: ${dir}`);
    return this.importTree(node(dir, st), by, onResult);
  }

  /** One photo per model: from each model folder, or each file named after a model. Never replaces a hand upload. */
  private async importTree(root: Node, by: string, onResult?: (r: SpResult) => void) {
    const isImg = (n: Node) => !n.dir && /\.(jpe?g|png|webp)$/i.test(n.name) && n.size <= MAX_BYTES;
    const groups = await this.db.car.groupBy({ by: ['brand', 'model', 'year'], where: { status: { in: ['AVAILABLE', 'RESERVED'] } } });
    const brandKey = (s: string) => s.replace(/İ/g, 'i').toLowerCase().replace(/[^a-z]/g, '');
    const byBrand = new Map<string, typeof groups>();
    for (const g of groups) byBrand.set(brandKey(g.brand), [...(byBrand.get(brandKey(g.brand)) ?? []), g]);
    const brandIn = (name: string) => [...byBrand.keys()].find((b) => new RegExp(`\\b${b}\\b`, 'i').test(name.replace(/[_-]/g, ' ')));

    const used = new Set<string>();
    const push = (r: SpResult) => { this.state.results.push(r); onResult?.(r); };

    // Units of work: a model folder (all photos under it, in order), or a single photo named after a model.
    // Brand and model folders are found at any depth, so wrapper folders ("4 Brend üzrə şəkillər",
    // "Turbo.az çəkilişləri") around them do not matter. Old/archive folders are skipped.
    const work: { brand: string; name: string; files: () => Promise<Node[]> }[] = [];
    const allImages = async (n: Node, depth = 0): Promise<Node[]> => {
      const out: Node[] = [];
      for (const x of await n.children()) {
        if (x.dir) { if (depth < 3 && !OLD.test(x.name)) out.push(...(await allImages(x, depth + 1))); }
        else if (isImg(x)) out.push(x);
      }
      return out;
    };
    // A model folder without a brand around it ("Corolla", "CX-30"): the brand whose stock has that model, if only one does.
    const brandOfModel = (name: string) => {
      const hits = [...byBrand.entries()].filter(([, cs]) => matchFolder(name, [...new Set(cs.map((c) => c.model))]).length).map(([k]) => k);
      return hits.length === 1 ? hits[0] : '';
    };
    const modelsOf = (brand: string) => [...new Set((brand ? byBrand.get(brand) ?? [] : groups).map((c) => c.model))];
    const walk = async (n: Node, brand: string, depth: number) => {
      const unmatched: string[] = [];
      for (const x of await n.children()) {
        if (x.dir) {
          if (OLD.test(x.name)) continue;
          // A brand folder is named just the brand ("Mazda"); "Mazda 3" is a model folder.
          const bk = brandKey(x.name);
          if (byBrand.has(bk) && x.name.replace(/İ/g, 'i').toLowerCase().replace(/[^a-z0-9]/g, '') === bk) { await walk(x, bk, depth + 1); continue; }
          const b = brand || brandIn(x.name) || brandOfModel(x.name);
          if (b && matchFolder(x.name, modelsOf(b)).length) { work.push({ brand: b, name: x.name, files: () => allImages(x) }); continue; }
          const before = work.length;
          if (depth < 5) await walk(x, brand, depth + 1);
          if (brand && work.length === before) push({ folder: x.name, status: 'no_match', note: 'stokda bu adda model yoxdur' });
        } else if (isImg(x)) {
          // Loose photos named after a model ("RAV4 1.jpg", "Toyota RAV4 (2).jpg"): one carousel per model.
          const name = x.name.replace(/\.[a-z]+$/i, '').replace(/(\s*\(\d+\)|[\s_-]+\d{1,3})+$/, '');
          const b = brand || brandIn(name) || brandOfModel(name);
          const models = b ? matchFolder(name, modelsOf(b)) : [];
          if (!models.length) { unmatched.push(x.name); continue; }
          const key = `${b}|${models.map(normName).sort().join(',')}`;
          const g = loose.get(key);
          if (g) g.push(x);
          else { const list = [x]; loose.set(key, list); work.push({ brand: b, name, files: async () => list }); }
        }
      }
      if (unmatched.length) push({ folder: n.name, status: 'no_match', note: `${unmatched.length} şəklin adı modelə uyğun deyil: ${unmatched.slice(0, 5).join(', ')}${unmatched.length > 5 ? ', …' : ''}` });
    };
    const loose = new Map<string, Node[]>();
    // The folder given may itself be one model's folder ("…/RAV4").
    const rootBrand = brandIn(root.name) || brandOfModel(root.name);
    if (rootBrand && matchFolder(root.name, modelsOf(rootBrand)).length) work.push({ brand: rootBrand, name: root.name, files: () => allImages(root) });
    else await walk(root, brandIn(root.name) ?? '', 0);
    if (!work.length) push({ folder: root.name, status: 'no_match', note: 'heç bir marka/model qovluğu və ya model adlı şəkil tapılmadı' });

    for (const w of work) {
      const cars = w.brand ? byBrand.get(w.brand) ?? [] : groups;
      const models = matchFolder(w.name, [...new Set(cars.map((c) => c.model))]).filter((m) => !used.has(`${w.brand}|${normName(m)}`));
      if (!models.length) { push({ folder: w.name, status: 'no_match' }); continue; }
      const targets = cars.filter((c) => models.includes(c.model));
      const label = `${targets[0].brand} ${models.join(', ')}`;
      const years = [...new Set(targets.map((t) => t.year))].sort();
      try {
        const files = await w.files();
        if (!files.length) { push({ folder: w.name, model: label, years, status: 'no_photo' }); continue; }
        models.forEach((m) => used.add(`${w.brand}|${normName(m)}`));
        // Our own photos stay as photographed (no background removal): the first readable one is the card photo.
        let data: Uint8Array<ArrayBuffer> | null = null;
        let picked: Node | null = null;
        for (const f of files.slice(0, TRIES)) {
          try { data = await galleryImage(await f.read()); picked = f; break; } catch { /* unreadable: next photo */ }
        }
        if (!data || !picked) throw new Error('şəkillər oxunmadı');
        // The rest of the folder becomes the card's carousel.
        const gallery: Uint8Array<ArrayBuffer>[] = [];
        for (const f of files) {
          if (gallery.length >= GALLERY_MAX) break;
          if (f === picked) continue;
          try { gallery.push(await galleryImage(await f.read())); } catch { /* unreadable photo: skip */ }
        }
        let stored = 0;
        for (const t of targets) {
          const [bk, mk] = photoKey(t.brand, t.model).split('|');
          const existing = await this.db.modelPhoto.findUnique({ where: { brandKey_modelKey_year: { brandKey: bk, modelKey: mk, year: t.year } } });
          // A photo an admin uploaded by hand stays; an earlier Group Motors import is replaced.
          if (existing?.source === 'UPLOAD' && existing.credit !== 'Group Motors') continue;
          const fields = { data, bytes: data.length, source: 'UPLOAD', credit: 'Group Motors', sourceUrl: picked!.url ?? null, updatedBy: by };
          const saved = await this.db.modelPhoto.upsert({ where: { brandKey_modelKey_year: { brandKey: bk, modelKey: mk, year: t.year } }, create: { brandKey: bk, modelKey: mk, year: t.year, brand: t.brand, model: t.model, ...fields }, update: fields });
          await this.db.$transaction([
            this.db.modelPhotoImage.deleteMany({ where: { photoId: saved.id } }),
            this.db.modelPhotoImage.createMany({ data: gallery.map((g, i) => ({ photoId: saved.id, idx: i + 1, data: g, bytes: g.length })) }),
          ]);
          stored++;
        }
        push({ folder: w.name, model: label, years, photo: `${picked!.name}${gallery.length ? ` +${gallery.length}` : ''}`, status: stored ? 'done' : 'kept', note: stored ? undefined : 'əl ilə yüklənmiş şəkil saxlanıldı' });
      } catch (e) {
        push({ folder: w.name, model: label, years, status: 'failed', note: (e as Error).message.slice(0, 160) });
      }
    }
    this.log.log(`photo import: ${this.state.results.filter((r) => r.status === 'done').length} models imported`);
    return this.state.results;
  }
}
