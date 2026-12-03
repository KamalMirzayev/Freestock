import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AdminUser } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { config } from '../common/config';
import { PrismaService } from '../prisma/prisma.service';
import { composeCardImage } from './photo-auto.service';

export const PHOTO_MAX_BYTES = 8 * 1024 * 1024;
const key = (s: string) => s.replace(/İ/g, 'i').toLowerCase().replace(/ı/g, 'i').replace(/\s+/g, ' ').trim();
export const photoKey = (brand: string, model: string) => `${key(brand)}|${key(model)}`;

/** Exact year, else nearest year; a newer year wins a tie. */
export function nearestYear<T extends { year: number }>(opts: T[], year: number): T {
  return opts.reduce((best, o) => {
    const d = Math.abs(o.year - year), bd = Math.abs(best.year - year);
    return d < bd || (d === bd && o.year > best.year) ? o : best;
  });
}

/** Accept only real JPEG/PNG/WebP by magic bytes (never SVG or HTML). */
export function isRasterImage(b: Buffer) {
  if (b.length < 12) return false;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true;
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true;
  return b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
}

@Injectable()
export class PhotoService {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService) {}

  /**
   * Resolver for the catalog: exact brand+model+year photo, otherwise the same model's nearest year
   * (a newer year wins a tie), otherwise null.
   */
  async resolver() {
    const list = await this.db.modelPhoto.findMany({ select: { id: true, brandKey: true, modelKey: true, year: true, updatedAt: true, credit: true, images: { select: { id: true }, orderBy: { idx: 'asc' } } } });
    const byModel = new Map<string, { year: number; url: string; urls: string[]; credit: string | null }[]>();
    for (const p of list) {
      const k = `${p.brandKey}|${p.modelKey}`;
      const url = `/api/photos/${p.id}?v=${p.updatedAt.getTime()}`;
      byModel.set(k, [...(byModel.get(k) ?? []), { year: p.year, url, urls: [url, ...p.images.map((i) => `/api/photos/i/${i.id}`)], credit: p.credit }]);
    }
    return (brand: string, model: string, year: number) => {
      const opts = byModel.get(photoKey(brand, model));
      if (!opts?.length) return null;
      const o = nearestYear(opts, year);
      return { url: o.url, urls: o.urls, credit: o.credit };
    };
  }

  /** Every brand/model/year in active stock with its exact photo, or the fallback in use. */
  async list() {
    const [groups, photos, resolve] = await Promise.all([
      this.db.car.groupBy({ by: ['brand', 'model', 'year'], where: { status: { in: ['AVAILABLE', 'RESERVED'] } }, _count: true, orderBy: [{ brand: 'asc' }, { model: 'asc' }, { year: 'desc' }] }),
      this.db.modelPhoto.findMany({ select: { id: true, brandKey: true, modelKey: true, brand: true, model: true, year: true, updatedAt: true, updatedBy: true, source: true, credit: true, sourceUrl: true } }),
      this.resolver(),
    ]);
    const k3 = (b: string, m: string, y: number) => `${photoKey(b, m)}|${y}`;
    const exact = new Map(photos.map((p) => [`${p.brandKey}|${p.modelKey}|${p.year}`, p]));
    type Row = { brand: string; model: string; year: number; cars: number; photoId: string | null; url: string | null; fallback: boolean; source: string | null; credit: string | null; sourceUrl: string | null; updatedAt: Date | null; updatedBy: string | null };
    const rows = new Map<string, Row>();
    const meta = (p?: (typeof photos)[number]) => ({ source: p?.source ?? null, credit: p?.credit ?? null, sourceUrl: p?.sourceUrl ?? null });
    for (const g of groups) {
      const k = k3(g.brand, g.model, g.year);
      const cur = rows.get(k);
      if (cur) { cur.cars += g._count; continue; }
      const p = exact.get(k);
      const url = p ? `/api/photos/${p.id}?v=${p.updatedAt.getTime()}` : resolve(g.brand, g.model, g.year)?.url ?? null;
      rows.set(k, { brand: g.brand, model: g.model, year: g.year, cars: g._count, photoId: p?.id ?? null, url, fallback: !p && !!url, ...meta(p), updatedAt: p?.updatedAt ?? null, updatedBy: p?.updatedBy ?? null });
    }
    // Photos for model years not currently in stock stay listed so they can be replaced or removed.
    for (const p of photos) {
      const k = `${p.brandKey}|${p.modelKey}|${p.year}`;
      if (!rows.has(k)) rows.set(k, { brand: p.brand, model: p.model, year: p.year, cars: 0, photoId: p.id, url: `/api/photos/${p.id}?v=${p.updatedAt.getTime()}`, fallback: false, ...meta(p), updatedAt: p.updatedAt, updatedBy: p.updatedBy });
    }
    return [...rows.values()];
  }

  async upsert(admin: AdminUser, brand: string, model: string, year: number, buf: Buffer, ip?: string) {
    if (!isRasterImage(buf)) throw new BadRequestException('Yalnız JPG, PNG və ya WebP şəkil qəbul olunur');
    let data: Uint8Array<ArrayBuffer>;
    try {
      // Same look as the automatic photos: the car is cut out and placed whole on the uniform card
      // background. If the cut-out fails, the whole photo is shown over a blurred copy (never cropped).
      // Re-encoding also strips metadata (EXIF/GPS) and neutralises crafted files.
      data = await composeCardImage(buf, config.IMGPROC_URL, false).catch(() => composeCardImage(buf, undefined, true));
    } catch {
      throw new BadRequestException('Şəkil oxunmadı');
    }
    const [brandKey, modelKey] = photoKey(brand, model).split('|');
    const p = await this.db.modelPhoto.upsert({
      where: { brandKey_modelKey_year: { brandKey, modelKey, year } },
      create: { brandKey, modelKey, year, brand: brand.trim(), model: model.trim(), data, bytes: data.length, updatedBy: admin.name },
      update: { data, bytes: data.length, updatedBy: admin.name, source: 'UPLOAD', credit: null, sourceUrl: null },
    });
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'photo.uploaded', { brand, model, year, bytes: data.length });
    return { id: p.id };
  }

  async remove(admin: AdminUser, id: string, ip?: string) {
    const p = await this.db.modelPhoto.delete({ where: { id } }).catch(() => null);
    if (!p) throw new NotFoundException('Şəkil tapılmadı');
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'photo.removed', { brand: p.brand, model: p.model, year: p.year });
    return { ok: true };
  }

  async image(id: string) {
    const p = await this.db.modelPhotoImage.findUnique({ where: { id }, select: { data: true } });
    if (!p) throw new NotFoundException();
    return Buffer.from(p.data);
  }

  async get(id: string) {
    const p = await this.db.modelPhoto.findUnique({ where: { id }, select: { data: true } });
    if (!p) throw new NotFoundException();
    return Buffer.from(p.data);
  }
}
