import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AdminUser, Car, ImportMode, Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { Actor, AuditService } from '../audit/audit.service';
import { hasPermission } from '../auth/guards';
import { DealerAlertsService } from '../dealer/dealer-alerts.service';
import { arrivalCutoff } from '../common/time';
import { BRANDS, canonicalBrand } from './brands';
import { SettingsService } from '../settings/settings.service';
import { PrismaService } from '../prisma/prisma.service';

/** Accepted column headers (Azerbaijani or English, case-insensitive). */
const COLUMNS: Record<string, string[]> = {
  vin: ['vin', 'şassi', 'sassi'],
  brand: ['marka', 'brend', 'brand', 'make'],
  model: ['model'],
  trim: ['komplektasiya', 'komplektasiyası', 'kompl.', 'trim', 'grade', 'versiya'],
  year: ['il', 'istehsal ili', 'buraxılış ili', 'year', 'produc. year', 'production year', 'product year', 'model year'],
  color: ['rəng', 'reng', 'color', 'colour'],
  mileageKm: ['yürüş', 'yurus', 'yürüş (km)', 'km', 'mileage'],
  arrivalDate: ['anbara giriş tarixi', 'giriş tarixi', 'giris tarixi', 'arrival date', 'stock date'],
  daysInStock: ['stokda qalma günü', 'stokda qalma gunu', 'stok günü', 'ageing', 'aging', 'days in stock'],
  price: ['satış qiyməti', 'satis qiymeti', 'qiymət', 'qiymet', 'price', 'sale price'],
  promo1Price: ['promo 1', 'promo1', 'promo 1 qiyməti'],
  promo2Price: ['promo 2', 'promo2', 'promo 2 qiyməti'],
  promo3Price: ['promo 3', 'promo3', 'promo 3 qiyməti'],
  location: ['location', 'yer', 'məkan', 'lokasiya', 'anbar'],
  condition: ['status', 'vəziyyət', 'veziyyet', 'condition'],
};
/**
 * Columns that may be absent: promo 2 is computed from Promo 1, the sale price defaults to Promo 1,
 * and one of arrival date / days in stock is enough.
 */
const OPTIONAL = new Set(['trim', 'mileageKm', 'promo2Price', 'arrivalDate', 'daysInStock', 'color', 'price', 'location', 'condition']);

/** Default Promo 2: Promo 1 less 1%, rounded to whole currency units. */
export const promo2From = (promo1: number) => Math.round(promo1 * 0.99);

export interface ImportRow {
  vin: string; brand: string; model: string; trim: string; year: number; color: string; mileageKm: number; arrivalDate: Date;
  price: number; promo1Price: number; promo2Price: number; promo3Price: number;
  location: string;
  condition: '' | 'DAMAGED';
}
/** One row as read from Excel or the integration API, before validation. */
export interface RawRow {
  vin: string; brand: string; model: string; trim: string; year: number; color: string; mileageKm: number; arrivalDate: Date | null;
  /** NaN or 0 when the file has no sale price: Promo 1 is used. */
  price: number; promo1Price: number; promo3Price: number;
  /** NaN when absent: computed from Promo 1. */
  promo2Price?: number;
  location?: string;
  /** e.g. "Damaged": such cars are not loaded. */
  condition?: string;
}
export interface RowError { row: number; message: string; warning?: boolean }

export const text = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v instanceof Date) return v.toISOString();
    if ('text' in v && typeof v.text === 'string') return v.text;
    if ('result' in v) return text(v.result as ExcelJS.CellValue);
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
  }
  return String(v).trim();
};

export function toDate(v: ExcelJS.CellValue): Date | null {
  if (v instanceof Date) return new Date(Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate()));
  const s = text(v);
  let m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s); // 31.08.2026
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (/^\d{5}$/.test(s)) return new Date(Date.UTC(1899, 11, 30) + +s * 86_400_000); // Excel serial
  return null;
}

/** Lower-cases headers safely for Azerbaijani (İ/ı) without breaking Latin I. */
export const normHeader = (h: string) => h.replace(/İ/g, 'i').toLowerCase().replace(/\u0307/g, '').replace(/ı/g, 'i').replace(/\s+/g, ' ').trim();

export const num = (v: ExcelJS.CellValue) => {
  const n = Number(text(v).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
};

/** Validates and normalises rows from any source (Excel or the integration API). */
/** `rate` converts the source prices to manats (the USD rate for files in dollars, 1 for manats). */
export function validateRows(raw: { n: number; r: RawRow }[], today = new Date(), rate = 1): { rows: ImportRow[]; errors: RowError[] } {
  const rows: ImportRow[] = [];
  const errors: RowError[] = [];
  const seen = new Set<string>();
  for (const { n, r: x } of raw) {
    const { condition, ...rest } = x;
    const m = (v: number) => Math.round(v * rate);
    const r: ImportRow = {
      ...rest, vin: x.vin.toUpperCase().replace(/\s/g, ''), brand: x.brand.trim(), model: x.model.trim(), trim: x.trim.trim().slice(0, 80), color: x.color.trim() || '—',
      mileageKm: Math.round(x.mileageKm || 0), arrivalDate: x.arrivalDate as Date,
      promo1Price: m(x.promo1Price), promo3Price: m(x.promo3Price),
      price: m(x.price > 0 ? x.price : x.promo1Price),
      promo2Price: x.promo2Price !== undefined && x.promo2Price > 0 ? m(x.promo2Price) : promo2From(m(x.promo1Price)),
      location: (x.location ?? '').trim().slice(0, 40),
      condition: /damage|zədə|zede|hasar/i.test(condition ?? '') ? 'DAMAGED' : '',
    };
    const problem = (() => {
      if (!/^[A-HJ-NPR-Z0-9]{11,17}$/.test(r.vin)) return 'VIN düzgün deyil';
      if (seen.has(r.vin)) return 'VIN faylda təkrarlanır';
      if (!r.brand || !r.model) return 'Marka və ya model boşdur';
      if (/trade[\s-]*in/i.test(`${r.brand} ${r.location}`)) return 'Trade-in maşın, yüklənmədi';
      const brand = canonicalBrand(r.brand);
      if (!brand) return `Marka dəstəklənmir: ${r.brand} (yalnız ${BRANDS.join(', ')})`;
      r.brand = brand;
      if (r.model.length > 80) return 'Model adı çox uzundur';
      if (!Number.isInteger(r.year) || r.year < 2000 || r.year > today.getFullYear() + 1) return 'İstehsal ili düzgün deyil';
      if (!r.arrivalDate || Number.isNaN(r.arrivalDate.getTime()) || r.arrivalDate > today) return 'Anbara giriş tarixi / stokda qalma günü düzgün deyil';
      if (!(x.promo1Price > 0)) return 'Promo 1 boşdur';
      if (!(r.price > 0) || r.price > 10_000_000) return 'Satış qiyməti düzgün deyil';
      if (!(r.promo1Price > 0) || r.promo1Price > r.price) return 'Promo 1 boşdur və ya satış qiymətindən böyükdür';
      if (!(r.promo3Price > 0) || r.promo3Price > 10_000_000) return 'Promo 3 boşdur';
      if (r.promo2Price > r.promo1Price) return 'Promo 2 Promo 1-dən böyük ola bilməz';
      return null;
    })();
    if (problem) { errors.push({ row: n, message: problem }); continue; }
    // Allowed (old stock can go below cost) but flagged for review.
    if (r.promo3Price > r.promo2Price) errors.push({ row: n, message: 'Xəbərdarlıq: Promo 2 maya dəyərindən (Promo 3) aşağıdır', warning: true });
    seen.add(r.vin);
    rows.push(r);
  }
  return { rows, errors };
}

export async function parseStockWorkbook(buf: Buffer, rate = 1): Promise<{ rows: ImportRow[]; errors: RowError[] }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new BadRequestException('Fayl oxunmadı. Yalnız .xlsx formatı qəbul olunur.');
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new BadRequestException('Faylda vərəq yoxdur');
  const header = ws.getRow(1);
  const idx: Record<string, number> = {};
  header.eachCell((cell, col) => {
    const h = normHeader(text(cell.value));
    for (const [key, names] of Object.entries(COLUMNS)) if (names.map(normHeader).includes(h)) idx[key] = col;
  });
  const missing = Object.keys(COLUMNS).filter((k) => !idx[k] && !OPTIONAL.has(k));
  if (!idx.arrivalDate && !idx.daysInStock) missing.push('Anbara giriş tarixi və ya Stokda qalma günü');
  if (missing.length) throw new BadRequestException(`Sütunlar tapılmadı: ${missing.join(', ')}`);

  const raw: { n: number; r: RawRow }[] = [];
  const today = new Date();
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const g = (k: string) => (idx[k] ? row.getCell(idx[k]).value : null);
    const vin = text(g('vin'));
    if (!vin && !text(g('model'))) return; // blank line
    const days = idx.daysInStock ? num(g('daysInStock')) : NaN;
    const arrival = idx.arrivalDate && text(g('arrivalDate')) ? toDate(g('arrivalDate')) : Number.isFinite(days) && days >= 0 ? arrivalCutoff(Math.round(days), today) : null;
    raw.push({ n, r: {
      vin, brand: text(g('brand')), model: text(g('model')), trim: text(g('trim')), year: num(g('year')), color: text(g('color')),
      mileageKm: num(g('mileageKm')) || 0, arrivalDate: arrival, price: idx.price ? num(g('price')) : NaN, promo1Price: num(g('promo1Price')), promo3Price: num(g('promo3Price')),
      promo2Price: idx.promo2Price ? num(g('promo2Price')) : undefined, location: text(g('location')), condition: text(g('condition')),
    } });
  });
  return validateRows(raw, today, rate);
}

/** Fields an import writes, in the form stored in the change history. */
const TRACKED = ['brand', 'model', 'trim', 'year', 'color', 'mileageKm', 'location', 'condition', 'arrivalDate', 'price', 'promo1Price', 'promo2Price', 'promo3Price'] as const;
type Snap = Record<(typeof TRACKED)[number] | 'status', string | number>;
const snapOf = (c: Pick<Car, (typeof TRACKED)[number] | 'status'>): Snap => ({
  brand: c.brand, model: c.model, trim: c.trim, year: c.year, color: c.color, mileageKm: c.mileageKm, location: c.location, condition: c.condition, arrivalDate: c.arrivalDate.toISOString().slice(0, 10),
  price: Number(c.price), promo1Price: Number(c.promo1Price), promo2Price: Number(c.promo2Price), promo3Price: Number(c.promo3Price), status: c.status,
});
const rowSnap = (r: ImportRow): Omit<Snap, 'status'> => ({
  brand: r.brand, model: r.model, trim: r.trim, year: r.year, color: r.color, mileageKm: r.mileageKm, location: r.location, condition: r.condition, arrivalDate: r.arrivalDate.toISOString().slice(0, 10),
  price: r.price, promo1Price: r.promo1Price, promo2Price: r.promo2Price, promo3Price: r.promo3Price,
});

/** Changed fields between two snapshots, as {before, after}; null when nothing changed. Pure for tests. */
export function diffSnap(before: Partial<Snap>, after: Partial<Snap>) {
  const b: Partial<Snap> = {}, a: Partial<Snap> = {};
  for (const k of Object.keys(after) as (keyof Snap)[]) if (before[k] !== after[k]) { b[k] = before[k]; a[k] = after[k]; }
  return Object.keys(a).length ? { before: b, after: a } : null;
}

/** Converts stored snapshot fields back into Prisma update data. */
const toData = (s: Partial<Snap>): Prisma.CarUpdateInput => {
  const d: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'status') continue;
    d[k] = k === 'arrivalDate' ? new Date(`${v}T00:00:00Z`) : v;
  }
  return d as Prisma.CarUpdateInput;
};

export interface ImportSource { kind: 'EXCEL' | 'API'; fileName: string; createdById: string; createdBy: string }

@Injectable()
export class StockImportService {
  private readonly log = new Logger('StockImport');
  constructor(private readonly db: PrismaService, private readonly audit: AuditService, private readonly alerts: DealerAlertsService, private readonly settings: SettingsService) {}

  /** Currency of incoming stock prices and the rate that turns them into manats. */
  rate() {
    return this.settings.stockRate();
  }

  /** Excel upload from the admin panel. */
  async import(admin: AdminUser, fileName: string, buf: Buffer, mode: ImportMode, ip?: string) {
    const fx = await this.rate();
    const { rows, errors } = await parseStockWorkbook(buf, fx.rate);
    return this.apply({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, { kind: 'EXCEL', fileName, createdById: admin.id, createdBy: admin.name }, rows, errors, mode, fx);
  }

  /**
   * FULL: initial load / full refresh. Cars missing from the file that are still AVAILABLE become REMOVED.
   * DAILY: adds new cars and updates existing ones by VIN; nothing is removed.
   * Reserved and sold cars keep their status; only their data fields are updated.
   * Every change is stored so the batch can be reviewed and rolled back.
   */
  async apply(actor: Actor, src: ImportSource, rows: ImportRow[], errors: RowError[], mode: ImportMode, fx: { currency: 'USD' | 'AZN'; rate: number } = { currency: 'AZN', rate: 1 }) {
    if (!rows.length) throw new BadRequestException({ message: 'Faylda düzgün sətir tapılmadı', errors: errors.slice(0, 50) });
    const dropped: string[] = [];
    const result = await this.db.$transaction(async (tx) => {
      const existing = new Map((await tx.car.findMany({ where: { vin: { in: rows.map((r) => r.vin) } } })).map((c) => [c.vin, c]));
      const changes: Prisma.ImportChangeCreateManyInput[] = [];
      let added = 0, updated = 0, removed = 0, unchanged = 0;
      const batch = await tx.importBatch.create({ data: { fileName: src.fileName.slice(0, 200), mode, added: 0, updated: 0, errors: [], createdById: src.createdById, createdBy: src.createdBy.slice(0, 120), source: src.kind } });
      for (const r of rows) {
        const D = (n: number) => new Prisma.Decimal(n);
        const data = {
          brand: r.brand, model: r.model, trim: r.trim, year: r.year, color: r.color, mileageKm: r.mileageKm, location: r.location, condition: r.condition, arrivalDate: r.arrivalDate,
          price: D(r.price), promo1Price: D(r.promo1Price), promo2Price: D(r.promo2Price), promo3Price: D(r.promo3Price),
        };
        const cur = existing.get(r.vin);
        if (cur) {
          const reactivate = cur.status === 'REMOVED';
          const diff = diffSnap(snapOf(cur), { ...rowSnap(r), status: reactivate ? 'AVAILABLE' : cur.status });
          if (!diff) { unchanged++; continue; }
          // The dealer price is Promo 2; a drop keeps the old value so dealers see the discount.
          const old2 = Number(cur.promo2Price);
          const changed = old2 !== r.promo2Price;
          await tx.car.update({
            where: { vin: r.vin },
            data: { ...data, ...(reactivate ? { status: 'AVAILABLE' } : {}), ...(changed ? { previousPrice: r.promo2Price < old2 ? cur.promo2Price : null, priceChangedAt: new Date() } : {}) },
          });
          if (changed && r.promo2Price < old2) dropped.push(cur.id);
          changes.push({ batchId: batch.id, vin: r.vin, kind: 'UPDATED', before: diff.before, after: diff.after });
          updated++;
        } else {
          await tx.car.create({ data: { vin: r.vin, ...data } });
          changes.push({ batchId: batch.id, vin: r.vin, kind: 'ADDED', after: rowSnap(r) });
          added++;
        }
      }
      if (mode === 'FULL') {
        const gone = await tx.car.findMany({ where: { vin: { notIn: rows.map((r) => r.vin) }, status: 'AVAILABLE' }, select: { vin: true } });
        removed = (await tx.car.updateMany({ where: { vin: { in: gone.map((g) => g.vin) }, status: 'AVAILABLE' }, data: { status: 'REMOVED' } })).count;
        for (const g of gone) changes.push({ batchId: batch.id, vin: g.vin, kind: 'REMOVED', before: { status: 'AVAILABLE' }, after: { status: 'REMOVED' } });
      }
      if (changes.length) await tx.importChange.createMany({ data: changes });
      await tx.importBatch.update({ where: { id: batch.id }, data: { added, updated, removed, errors: errors.slice(0, 200) as unknown as Prisma.InputJsonValue } });
      return { id: batch.id, added, updated, removed, unchanged };
    }, { timeout: 120_000 });
    await this.audit.record(actor, 'stock.import', { fileName: src.fileName, source: src.kind, mode, ...result, errors: errors.length, currency: fx.currency, rate: fx.rate });
    void this.alerts.afterStockChange(dropped).catch((e) => this.log.error(`alerts failed: ${(e as Error).message}`));
    return { ...result, errors, fx };
  }

  async history() {
    const list = await this.db.importBatch.findMany({ orderBy: { createdAt: 'desc' }, take: 50 });
    const latest = list.find((b) => !b.rolledBackAt);
    return list.map((b) => ({
      id: b.id, at: b.createdAt, fileName: b.fileName, mode: b.mode, source: b.source, createdBy: b.createdBy, added: b.added, updated: b.updated, removed: b.removed,
      errors: Array.isArray(b.errors) ? (b.errors as unknown[]).length : 0, rolledBackAt: b.rolledBackAt, rolledBackBy: b.rolledBackBy,
      canRollback: b.id === latest?.id && Date.now() - b.createdAt.getTime() < ROLLBACK_DAYS * 86_400_000,
    }));
  }

  /** Changes of one batch. Promo 3 (cost) is removed for admins without COST_VIEW. */
  async changes(admin: AdminUser, id: string) {
    const b = await this.db.importBatch.findUnique({ where: { id }, include: { changes: { orderBy: [{ kind: 'asc' }, { vin: 'asc' }] } } });
    if (!b) throw new NotFoundException('Yükləmə tapılmadı');
    const cost = hasPermission(admin, 'COST_VIEW');
    const strip = (v: Prisma.JsonValue) => {
      if (!v || typeof v !== 'object' || Array.isArray(v) || cost) return v;
      const { promo3Price: _hidden, ...rest } = v as Record<string, unknown>;
      return rest;
    };
    return { id: b.id, errors: b.errors, changes: b.changes.map((c) => ({ vin: c.vin, kind: c.kind, before: strip(c.before), after: strip(c.after) })) };
  }

  /**
   * Undoes the most recent batch: added cars are withdrawn, updated cars get their previous values,
   * removed cars come back. Cars reserved or sold since then are left alone and reported.
   */
  async rollback(admin: AdminUser, id: string, ip?: string) {
    const latest = await this.db.importBatch.findFirst({ where: { rolledBackAt: null }, orderBy: { createdAt: 'desc' } });
    if (!latest || latest.id !== id) throw new ConflictException('Yalnız ən son yükləməni geri qaytarmaq olar');
    if (Date.now() - latest.createdAt.getTime() > ROLLBACK_DAYS * 86_400_000) throw new ConflictException(`${ROLLBACK_DAYS} gündən köhnə yükləmə geri qaytarılmır`);
    const out = await this.db.$transaction(async (tx) => {
      const changes = await tx.importChange.findMany({ where: { batchId: id } });
      const cars = new Map((await tx.car.findMany({ where: { vin: { in: changes.map((c) => c.vin) } } })).map((c) => [c.vin, c]));
      let restored = 0;
      const skipped: { vin: string; reason: string }[] = [];
      for (const ch of changes) {
        const car = cars.get(ch.vin);
        if (!car) { skipped.push({ vin: ch.vin, reason: 'Maşın tapılmadı' }); continue; }
        if (ch.kind === 'ADDED') {
          if (car.status !== 'AVAILABLE') { skipped.push({ vin: ch.vin, reason: car.status === 'SOLD' ? 'Artıq satılıb' : 'Rezervdədir' }); continue; }
          await tx.car.update({ where: { id: car.id }, data: { status: 'REMOVED' } });
        } else if (ch.kind === 'REMOVED') {
          if (car.status !== 'REMOVED') { skipped.push({ vin: ch.vin, reason: 'Statusu dəyişib' }); continue; }
          await tx.car.update({ where: { id: car.id }, data: { status: 'AVAILABLE' } });
        } else {
          if (car.status === 'SOLD') { skipped.push({ vin: ch.vin, reason: 'Artıq satılıb' }); continue; }
          const before = (ch.before ?? {}) as Partial<Snap>;
          const priceBack = before.promo2Price !== undefined;
          await tx.car.update({
            where: { id: car.id },
            data: { ...toData(before), ...(before.status === 'REMOVED' && car.status === 'AVAILABLE' ? { status: 'REMOVED' } : {}), ...(priceBack ? { previousPrice: null, priceChangedAt: new Date() } : {}) },
          });
        }
        restored++;
      }
      await tx.importBatch.update({ where: { id }, data: { rolledBackAt: new Date(), rolledBackBy: admin.name } });
      return { restored, skipped };
    }, { timeout: 120_000 });
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'stock.import_rolled_back', { batchId: id, fileName: latest.fileName, restored: out.restored, skipped: out.skipped.length });
    return out;
  }
}

export const ROLLBACK_DAYS = 7;
