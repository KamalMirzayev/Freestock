import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AdminUser, Dealer, OrderStatus } from '@prisma/client';
import ExcelJS from 'exceljs';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { canonicalBrand } from '../stock/brands';
import { normHeader, num, RowError, text, toDate } from '../stock/stock-import.service';

/**
 * Accepted headers. The file follows the stock file's layout (VIN, Brand, Model, Grade, Produc. Year, Color, Location)
 * plus the dealer's VÖEN; order number, dates and order status are optional.
 */
const COLUMNS: Record<string, string[]> = {
  voen: ['diler vöen', 'diler voen', 'vöen', 'voen', 'dealer voen', 'dealer tin', 'tin'],
  orderNo: ['sifariş №', 'sifariş no', 'sifariş nömrəsi', 'sifaris no', 'order no', 'order no.', 'order number', 'order №'],
  vin: ['vin', 'şassi', 'sassi'],
  brand: ['marka', 'brend', 'brand', 'make'],
  model: ['model'],
  trim: ['komplektasiya', 'komplektasiyası', 'kompl.', 'trim', 'grade', 'versiya'],
  year: ['il', 'istehsal ili', 'buraxılış ili', 'year', 'produc. year', 'production year', 'product year', 'model year'],
  color: ['rəng', 'reng', 'color', 'colour'],
  location: ['location', 'yer', 'məkan', 'lokasiya', 'anbar'],
  orderDate: ['sifariş tarixi', 'sifaris tarixi', 'order date'],
  eta: ['təxmini gəliş', 'təxmini gəliş tarixi', 'gəliş tarixi', 'gelis tarixi', 'eta', 'expected arrival', 'arrival date'],
  status: ['sifariş statusu', 'sifaris statusu', 'order status', 'status', 'vəziyyət', 'veziyyet'],
  note: ['qeyd', 'note', 'notes', 'comment'],
};
const REQUIRED = ['voen', 'brand', 'model'];

export const ORDER_STATUSES: OrderStatus[] = ['ORDERED', 'IN_PRODUCTION', 'IN_TRANSIT', 'ARRIVED', 'DELIVERED', 'CANCELLED'];

/** Maps a status cell to an order status; null when the text is not one (e.g. the stock file's "Damaged"). Pure for tests. */
export function orderStatusOf(raw: string): OrderStatus | null {
  const s = normHeader(raw);
  if (!s) return null;
  const code = s.toUpperCase().replace(/[\s-]+/g, '_') as OrderStatus;
  if (ORDER_STATUSES.includes(code)) return code;
  if (/ləğv|legv|cancel/.test(s)) return 'CANCELLED';
  if (/təhvil|tehvil|verildi|deliver/.test(s)) return 'DELIVERED';
  if (/gəldi|geldi|anbarda|arriv|stokda/.test(s)) return 'ARRIVED';
  if (/yol|transit|ship|göndər|gonder|dəniz|deniz/.test(s)) return 'IN_TRANSIT';
  if (/istehsal|zavod|production|factory/.test(s)) return 'IN_PRODUCTION';
  if (/sifariş|sifaris|order|yeni|new|qəbul|qebul/.test(s)) return 'ORDERED';
  return null;
}

export interface OrderRow {
  orderNo: string; voen: string; vin: string; brand: string; model: string; trim: string; year: number | null; color: string; location: string;
  orderDate: Date; eta: Date | null; status: OrderStatus; note: string;
}

export async function parseOrdersWorkbook(buf: Buffer, today = new Date()): Promise<{ rows: OrderRow[]; errors: RowError[] }> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as unknown as ArrayBuffer); } catch { throw new BadRequestException('Fayl oxunmadı. Yalnız .xlsx formatı qəbul olunur.'); }
  const ws = wb.worksheets[0];
  if (!ws) throw new BadRequestException('Faylda vərəq yoxdur');
  const idx: Record<string, number> = {};
  ws.getRow(1).eachCell((cell, col) => {
    const h = normHeader(text(cell.value));
    for (const [key, names] of Object.entries(COLUMNS)) if (!idx[key] && names.map(normHeader).includes(h)) idx[key] = col;
  });
  const missing = REQUIRED.filter((k) => !idx[k]).map((k) => ({ voen: 'Diler VÖEN', brand: 'Brand', model: 'Model' })[k]);
  if (!idx.orderNo && !idx.vin) missing.push('Sifariş № və ya VIN');
  if (missing.length) throw new BadRequestException(`Sütunlar tapılmadı: ${missing.join(', ')}`);

  const rows: OrderRow[] = [];
  const errors: RowError[] = [];
  const seen = new Set<string>();
  const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const g = (k: string) => (idx[k] ? row.getCell(idx[k]).value : null);
    const vin = text(g('vin')).toUpperCase().replace(/\s/g, '');
    const r: OrderRow = {
      orderNo: text(g('orderNo')).slice(0, 60) || vin, voen: text(g('voen')).replace(/\s/g, ''), vin,
      brand: text(g('brand')), model: text(g('model')).slice(0, 80), trim: text(g('trim')).slice(0, 80),
      year: idx.year && text(g('year')) ? num(g('year')) : null, color: text(g('color')).slice(0, 40), location: text(g('location')).slice(0, 40),
      orderDate: (idx.orderDate && text(g('orderDate')) ? toDate(g('orderDate')) : null) ?? day,
      eta: idx.eta && text(g('eta')) ? toDate(g('eta')) : null,
      status: orderStatusOf(text(g('status'))) ?? 'ORDERED', note: text(g('note')).slice(0, 300),
    };
    if (!r.voen && !r.brand && !r.model && !vin) return; // blank line
    const problem = (() => {
      if (!/^\d{10}$/.test(r.voen)) return 'Diler VÖEN-i 10 rəqəm olmalıdır';
      if (!r.orderNo) return 'Sifariş № və ya VIN boşdur';
      if (vin && !/^[A-HJ-NPR-Z0-9]{11,17}$/.test(vin)) return 'VIN düzgün deyil';
      if (seen.has(r.orderNo)) return 'Sifariş faylda təkrarlanır';
      const brand = canonicalBrand(r.brand);
      if (!brand || !r.model) return 'Marka və ya model boşdur/dəstəklənmir';
      r.brand = brand;
      if (r.year !== null && (!Number.isInteger(r.year) || r.year < 2000 || r.year > today.getUTCFullYear() + 2)) return 'İstehsal ili düzgün deyil';
      if (idx.eta && text(g('eta')) && !r.eta) return 'Təxmini gəliş tarixi düzgün deyil';
      return null;
    })();
    if (problem) { errors.push({ row: n, message: problem }); return; }
    seen.add(r.orderNo);
    rows.push(r);
  });
  return { rows, errors };
}

const STATUS_AZ: Record<OrderStatus, string> = { ORDERED: 'Sifariş verildi', IN_PRODUCTION: 'İstehsalda', IN_TRANSIT: 'Yoldadır', ARRIVED: 'Gəldi', DELIVERED: 'Təhvil verildi', CANCELLED: 'Ləğv edildi' };

@Injectable()
export class OrdersService {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService) {}

  /** Adds new orders and updates existing ones (by order number). Rows with an unknown VÖEN are reported, not loaded. */
  async import(admin: AdminUser, fileName: string, buf: Buffer, ip?: string) {
    const { rows, errors } = await parseOrdersWorkbook(buf);
    const dealers = await this.db.dealer.findMany({ where: { voen: { in: [...new Set(rows.map((r) => r.voen))] } }, select: { id: true, voen: true } });
    const byVoen = new Map(dealers.map((d) => [d.voen, d.id]));
    const existing = new Set((await this.db.specialOrder.findMany({ where: { orderNo: { in: rows.map((r) => r.orderNo) } }, select: { orderNo: true } })).map((o) => o.orderNo));
    let added = 0, updated = 0;
    const unknown = new Set<string>();
    for (const r of rows) {
      const dealerId = byVoen.get(r.voen);
      if (!dealerId) { unknown.add(r.voen); continue; }
      const { voen: _v, ...data } = r;
      await this.db.specialOrder.upsert({ where: { orderNo: r.orderNo }, create: { ...data, dealerId }, update: { ...data, dealerId } });
      if (existing.has(r.orderNo)) updated++; else added++;
    }
    for (const v of unknown) errors.push({ row: 0, message: `VÖEN ${v} ilə diler tapılmadı, onun sifarişləri yüklənmədi` });
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'orders.imported', { fileName, added, updated, errors: errors.length });
    return { added, updated, errors };
  }

  async list(q?: string) {
    const s = q?.trim();
    const list = await this.db.specialOrder.findMany({
      where: s ? { OR: [{ orderNo: { contains: s, mode: 'insensitive' } }, { vin: { contains: s, mode: 'insensitive' } }, { model: { contains: s, mode: 'insensitive' } }, { dealer: { name: { contains: s, mode: 'insensitive' } } }, { dealer: { voen: { contains: s } } }] } : undefined,
      include: { dealer: { select: { name: true, voen: true } } }, orderBy: [{ orderDate: 'desc' }, { orderNo: 'asc' }], take: 1000,
    });
    return list.map(({ dealer, dealerId: _d, ...o }) => ({ ...o, dealerName: dealer.name, dealerVoen: dealer.voen }));
  }

  async update(admin: AdminUser, id: string, patch: { status?: OrderStatus; eta?: string | null; note?: string }, ip?: string) {
    const before = await this.db.specialOrder.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Sifariş tapılmadı');
    const o = await this.db.specialOrder.update({
      where: { id },
      data: { status: patch.status, note: patch.note, eta: patch.eta === undefined ? undefined : patch.eta ? new Date(`${patch.eta}T00:00:00Z`) : null },
    });
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'order.updated', { orderNo: o.orderNo, from: before.status, to: o.status });
    return { ok: true };
  }

  async remove(admin: AdminUser, id: string, ip?: string) {
    const o = await this.db.specialOrder.delete({ where: { id } }).catch(() => null);
    if (!o) throw new NotFoundException('Sifariş tapılmadı');
    await this.audit.record({ type: 'ADMIN', id: admin.id, label: admin.name, ip }, 'order.deleted', { orderNo: o.orderNo, vin: o.vin });
    return { ok: true };
  }

  /** The dealer's own special orders, newest first. */
  async forDealer(dealer: Dealer) {
    const list = await this.db.specialOrder.findMany({ where: { dealerId: dealer.id }, orderBy: [{ orderDate: 'desc' }, { orderNo: 'asc' }] });
    return list.map((o) => ({
      id: o.id, orderNo: o.orderNo, orderDate: o.orderDate, brand: o.brand, model: o.model, trim: o.trim, year: o.year, color: o.color, vin: o.vin,
      location: o.location, status: o.status, statusLabel: STATUS_AZ[o.status], eta: o.eta, note: o.note, updatedAt: o.updatedAt,
    }));
  }
}
