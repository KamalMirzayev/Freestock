import { Stats } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { config } from '../common/config';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { composeCardImage } from './photo-auto.service';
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
const OLD = /\b(köhnə|kohne|old|archive|arxiv)\b/i;

/** Which stock models (normalised) a folder is for: an exact name, else the name without its powertrain if that is unique. */
export function matchFolder(folder: string, models: string[]): string[] {
  if (OLD.test(folder)) return [];
  let f = normName(folder);
  f = FOLDER_ALIASES[f] ?? f;
  const exact = models.filter((m) => normName(m) === f);
  if (exact.length) return exact;
  const strip = (s: string) => s.replace(POWERTRAIN, '');
  const loose = models.filter((m) => strip(normName(m)) === strip(f));
  return new Set(loose.map(normName)).size === 1 ? loose : [];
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

    // Units of work: a model folder (its photos are tried in order), or a single photo named after a model.
    const work: { brand: string; name: string; files: () => Promise<Node[]> }[] = [];
    const addLevel = async (items: Node[], brand: string) => {
      for (const x of items) {
        if (x.dir) work.push({ brand: brand || brandIn(x.name) || '', name: x.name, files: async () => (await x.children()).filter(isImg) });
        else if (isImg(x)) work.push({ brand: brand || brandIn(x.name) || '', name: x.name.replace(/\.[a-z]+$/i, '').replace(/\s*\(\d+\)$|[\s_-]+\d+$/, ''), files: async () => [x] });
      }
    };
    const level = await root.children();
    const brandFolders = level.filter((x) => x.dir && byBrand.has(brandKey(x.name)));
    if (brandFolders.length) {
      for (const b of brandFolders) await addLevel(await b.children(), brandKey(b.name));
      await addLevel(level.filter((x) => !x.dir), '');
    } else {
      await addLevel(level, brandIn(root.name) ?? '');
    }

    const used = new Set<string>();
    const push = (r: SpResult) => { this.state.results.push(r); onResult?.(r); };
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
        let data: Uint8Array<ArrayBuffer> | null = null;
        let picked: Node | null = null;
        for (const f of files.slice(0, TRIES)) {
          try { data = await composeCardImage(await f.read(), config.IMGPROC_URL, false); picked = f; break; } catch { /* next photo */ }
        }
        if (!data) { picked = files[0]; data = await composeCardImage(await files[0].read(), config.IMGPROC_URL, true); }
        let stored = 0;
        for (const t of targets) {
          const [bk, mk] = photoKey(t.brand, t.model).split('|');
          const existing = await this.db.modelPhoto.findUnique({ where: { brandKey_modelKey_year: { brandKey: bk, modelKey: mk, year: t.year } } });
          // A photo an admin uploaded by hand stays; an earlier Group Motors import is replaced.
          if (existing?.source === 'UPLOAD' && existing.credit !== 'Group Motors') continue;
          const fields = { data, bytes: data.length, source: 'UPLOAD', credit: 'Group Motors', sourceUrl: picked!.url ?? null, updatedBy: by };
          await this.db.modelPhoto.upsert({ where: { brandKey_modelKey_year: { brandKey: bk, modelKey: mk, year: t.year } }, create: { brandKey: bk, modelKey: mk, year: t.year, brand: t.brand, model: t.model, ...fields }, update: fields });
          stored++;
        }
        push({ folder: w.name, model: label, years, photo: picked!.name, status: stored ? 'done' : 'kept', note: stored ? undefined : 'əl ilə yüklənmiş şəkil saxlanıldı' });
      } catch (e) {
        push({ folder: w.name, model: label, years, status: 'failed', note: (e as Error).message.slice(0, 160) });
      }
    }
    this.log.log(`photo import: ${this.state.results.filter((r) => r.status === 'done').length} models imported`);
    return this.state.results;
  }
}
