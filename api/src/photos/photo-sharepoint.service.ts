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

  /** Imports one photo per model folder. Never replaces a photo an admin uploaded by hand. */
  async run(target: { host: string; site: string; path: string }, by: string, onResult?: (r: SpResult) => void) {
    const tok = await this.token();
    const root: Item = await this.graph(tok, `/sites/${target.host}:${target.site}:/drive/root:/${target.path.split('/').map(encodeURIComponent).join('/')}`);
    const driveId = root.parentReference?.driveId;
    if (!driveId || !root.folder) throw new BadRequestException('Link qovluğa aparmır');

    const groups = await this.db.car.groupBy({ by: ['brand', 'model', 'year'], where: { status: { in: ['AVAILABLE', 'RESERVED'] } } });
    const brandKey = (s: string) => s.replace(/İ/g, 'i').toLowerCase().replace(/[^a-z]/g, '');
    const byBrand = new Map<string, typeof groups>();
    for (const g of groups) byBrand.set(brandKey(g.brand), [...(byBrand.get(brandKey(g.brand)) ?? []), g]);

    // The link may point at the brands' parent folder, a brand folder, or one model folder.
    const level = await this.children(tok, driveId, root.id);
    const brandFolders = level.filter((x) => x.folder && byBrand.has(brandKey(x.name)));
    const work: { brand: string; folder: Item }[] = [];
    if (brandFolders.length) {
      for (const b of brandFolders) for (const f of (await this.children(tok, driveId, b.id)).filter((x) => x.folder)) work.push({ brand: brandKey(b.name), folder: f });
    } else {
      const parentBrand = [...byBrand.keys()].find((b) => brandKey(root.name).includes(b));
      for (const f of level.filter((x) => x.folder)) work.push({ brand: parentBrand ?? '', folder: f });
    }

    const used = new Set<string>();
    for (const { brand, folder } of work) {
      const cars = brand ? byBrand.get(brand) ?? [] : groups;
      const models = matchFolder(folder.name, [...new Set(cars.map((c) => c.model))]).filter((m) => !used.has(`${brand}|${normName(m)}`));
      const push = (r: SpResult) => { this.state.results.push(r); onResult?.(r); };
      if (!models.length) { push({ folder: folder.name, status: 'no_match' }); continue; }
      models.forEach((m) => used.add(`${brand}|${normName(m)}`));
      const targets = cars.filter((c) => models.includes(c.model));
      const label = `${targets[0].brand} ${models.join(', ')}`;
      const years = [...new Set(targets.map((t) => t.year))].sort();
      try {
        const files = (await this.children(tok, driveId, folder.id)).filter((x) => x.file && /\.(jpe?g|png|webp)$/i.test(x.name) && (x.size ?? 0) <= MAX_BYTES);
        if (!files.length) { push({ folder: folder.name, model: label, years, status: 'no_photo' }); continue; }
        let data: Uint8Array<ArrayBuffer> | null = null;
        let picked: Item | null = null;
        for (const f of files.slice(0, TRIES)) {
          try { data = await composeCardImage(await this.download(f), config.IMGPROC_URL, false); picked = f; break; } catch { /* next photo */ }
        }
        if (!data) { picked = files[0]; data = await composeCardImage(await this.download(files[0]), config.IMGPROC_URL, true); }
        let stored = 0;
        for (const t of targets) {
          const [bk, mk] = photoKey(t.brand, t.model).split('|');
          const existing = await this.db.modelPhoto.findUnique({ where: { brandKey_modelKey_year: { brandKey: bk, modelKey: mk, year: t.year } } });
          // A photo an admin uploaded by hand stays; an earlier import from SharePoint is replaced.
          if (existing?.source === 'UPLOAD' && existing.credit !== 'Group Motors') continue;
          const fields = { data, bytes: data.length, source: 'UPLOAD', credit: 'Group Motors', sourceUrl: picked!.webUrl ?? null, updatedBy: by };
          await this.db.modelPhoto.upsert({ where: { brandKey_modelKey_year: { brandKey: bk, modelKey: mk, year: t.year } }, create: { brandKey: bk, modelKey: mk, year: t.year, brand: t.brand, model: t.model, ...fields }, update: fields });
          stored++;
        }
        push({ folder: folder.name, model: label, years, photo: picked!.name, status: stored ? 'done' : 'kept', note: stored ? undefined : 'əl ilə yüklənmiş şəkil saxlanıldı' });
      } catch (e) {
        push({ folder: folder.name, model: label, years, status: 'failed', note: (e as Error).message.slice(0, 160) });
      }
    }
    this.log.log(`SharePoint import: ${this.state.results.filter((r) => r.status === 'done').length} folders imported`);
    return this.state.results;
  }
}
