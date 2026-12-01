import { BadRequestException, Injectable } from '@nestjs/common';
import { AdminUser, ImportMode, Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { AuditService } from '../audit/audit.service';
import { arrivalCutoff } from '../common/time';
import { BRANDS, canonicalBrand } from './brands';
import { PrismaService } from '../prisma/prisma.service';

/** Accepted column headers (Azerbaijani or English, case-insensitive). */
const COLUMNS: Record<string, string[]> = {
  vin: ['vin', 'şassi', 'sassi'],
  brand: ['marka', 'brend', 'brand', 'make'],
  model: ['model'],
  trim: ['komplektasiya', 'komplektasiyası', 'kompl.', 'trim', 'grade', 'versiya'],
  year: ['il', 'istehsal ili', 'buraxılış ili', 'year'],
  color: ['rəng', 'reng', 'color', 'colour'],
  mileageKm: ['yürüş', 'yurus', 'yürüş (km)', 'km', 'mileage'],
  arrivalDate: ['anbara giriş tarixi', 'giriş tarixi', 'giris tarixi', 'arrival date', 'stock date'],
  daysInStock: ['stokda qalma günü', 'stokda qalma gunu', 'stok günü', 'ageing', 'aging', 'days in stock'],
  price: ['satış qiyməti', 'satis qiymeti', 'qiymət', 'qiymet', 'price', 'sale price'],
  promo1Price: ['promo 1', 'promo1', 'promo 1 qiyməti'],
  promo2Price: ['promo 2', 'promo2', 'promo 2 qiyməti'],
  promo3Price: ['promo 3', 'promo3', 'promo 3 qiyməti'],
};
/** Columns that may be absent: promo 2 is computed; one of arrival date / days in stock is enough. */
const OPTIONAL = new Set(['trim', 'mileageKm', 'promo2Price', 'arrivalDate', 'daysInStock', 'color']);

/** Promo 2 is Promo 1 less 1%, rounded to whole manats. */
export const promo2From = (promo1: number) => Math.round(promo1 * 0.99);

export interface ImportRow {
  vin: string; brand: string; model: string; trim: string; year: number; color: string; mileageKm: number; arrivalDate: Date;
  price: number; promo1Price: number; promo2Price: number; promo3Price: number;
}
export interface RowError { row: number; message: string; warning?: boolean }

const text = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v instanceof Date) return v.toISOString();
    if ('text' in v && typeof v.text === 'string') return v.text;
    if ('result' in v) return text(v.result as ExcelJS.CellValue);
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
  }
  return String(v).trim();
};

function toDate(v: ExcelJS.CellValue): Date | null {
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

const num = (v: ExcelJS.CellValue) => {
  const n = Number(text(v).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
};

export async function parseStockWorkbook(buf: Buffer): Promise<{ rows: ImportRow[]; errors: RowError[] }> {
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

  const rows: ImportRow[] = [];
  const errors: RowError[] = [];
  const seen = new Set<string>();
  const today = new Date();
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const g = (k: string) => (idx[k] ? row.getCell(idx[k]).value : null);
    const vin = text(g('vin')).toUpperCase().replace(/\s/g, '');
    if (!vin && !text(g('model'))) return; // blank line
    const days = idx.daysInStock ? num(g('daysInStock')) : NaN;
    const arrival = idx.arrivalDate && text(g('arrivalDate')) ? toDate(g('arrivalDate')) : Number.isInteger(days) && days >= 0 ? arrivalCutoff(days, today) : null;
    const promo1 = num(g('promo1Price'));
    const r: ImportRow = {
      vin, brand: text(g('brand')), model: text(g('model')), trim: text(g('trim')).slice(0, 80), year: num(g('year')), color: text(g('color')) || '—',
      mileageKm: Math.round(num(g('mileageKm')) || 0), arrivalDate: arrival as Date,
      price: num(g('price')), promo1Price: promo1, promo2Price: promo2From(promo1), promo3Price: num(g('promo3Price')),
    };
    const err = (m: string) => errors.push({ row: n, message: m });
    if (!/^[A-HJ-NPR-Z0-9]{11,17}$/.test(r.vin)) return err('VIN düzgün deyil');
    if (seen.has(r.vin)) return err('VIN faylda təkrarlanır');
    if (!r.brand || !r.model) return err('Marka və ya model boşdur');
    const brand = canonicalBrand(r.brand);
    if (!brand) return err(`Marka dəstəklənmir: ${r.brand} (yalnız ${BRANDS.join(', ')})`);
    r.brand = brand;
    if (!Number.isInteger(r.year) || r.year < 2000 || r.year > today.getFullYear() + 1) return err('İstehsal ili düzgün deyil');
    if (!r.arrivalDate || r.arrivalDate > today) return err('Anbara giriş tarixi / stokda qalma günü düzgün deyil');
    if (!(r.price > 0)) return err('Satış qiyməti düzgün deyil');
    if (!(r.promo1Price > 0) || r.promo1Price > r.price) return err('Promo 1 boşdur və ya satış qiymətindən böyükdür');
    if (!(r.promo3Price > 0)) return err('Promo 3 boşdur');
    // Allowed (old stock can go below cost) but flagged for review.
    if (r.promo3Price > r.promo2Price) errors.push({ row: n, message: 'Xəbərdarlıq: Promo 2 maya dəyərindən (Promo 3) aşağıdır', warning: true });
    seen.add(r.vin);
    rows.push(r);
  });
  return { rows, errors };
}

@Injectable()
export class StockImportService {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService) {}

  /**
   * FULL: initial load / full refresh. Cars missing from the file that are still AVAILABLE become REMOVED.
   * DAILY: adds new cars and updates existing ones by VIN; nothing is removed.
   * Reserved and sold cars keep their status; only their data fields are updated.
   */
  async import(admin: AdminUser, fileName: string, buf: Buffer, mode: ImportMode, ip?: string) {
    const { rows, errors } = await parseStockWorkbook(buf);
    if (!rows.length) throw new BadRequestException({ message: 'Faylda düzgün sətir tapılmadı', errors: errors.slice(0, 50) });
    const result = await this.db.$transaction(async (tx) => {
      const existing = new Set((await tx.car.findMany({ where: { vin: { in: rows.map((r) => r.vin) } }, select: { vin: true } })).map((c) => c.vin));
      let added = 0, updated = 0, removed = 0;
      for (const r of rows) {
        const D = (n: number) => new Prisma.Decimal(n);
        const data = {
          brand: r.brand, model: r.model, trim: r.trim, year: r.year, color: r.color, mileageKm: r.mileageKm, arrivalDate: r.arrivalDate,
          price: D(r.price), promo1Price: D(r.promo1Price), promo2Price: D(r.promo2Price), promo3Price: D(r.promo3Price),
        };
        if (existing.has(r.vin)) {
          // The dealer price is Promo 2; a drop keeps the old value so dealers see the discount.
          const cur = await tx.car.findUnique({ where: { vin: r.vin }, select: { promo2Price: true } });
          const changed = cur && Number(cur.promo2Price) !== r.promo2Price;
          await tx.car.update({
            where: { vin: r.vin },
            data: { ...data, ...(changed ? { previousPrice: r.promo2Price < Number(cur!.promo2Price) ? cur!.promo2Price : null, priceChangedAt: new Date() } : {}) },
          });
          await tx.car.updateMany({ where: { vin: r.vin, status: 'REMOVED' }, data: { status: 'AVAILABLE' } });
          updated++;
        } else {
          await tx.car.create({ data: { vin: r.vin, ...data } });
          added++;
        }
      }
      if (mode === 'FULL') {
        removed = (await tx.car.updateMany({ where: { vin: { notIn: rows.map((r) => r.vin) }, status: 'AVAILABLE' }, data: { status: 'REMOVED' } })).count;
      }
      const batch = await tx.importBatch.create({
        data: { fileName: fileName.slice(0, 200), mode, added, updated, removed, errors: errors.slice(0, 200) as unknown as Prisma.InputJsonValue, createdById: admin.id },
      });
      return { id: batch.id, added, updated, removed };
    }, { timeout: 120_000 });
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'stock.import', { fileName, mode, ...result, errors: errors.length });
    return { ...result, errors };
  }
}
