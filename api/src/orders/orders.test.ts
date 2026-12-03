import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { orderStatusOf, parseOrdersWorkbook } from './orders.service';

async function book(rows: unknown[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('S');
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('orders import', () => {
  it('maps status text', () => {
    expect(orderStatusOf('Yoldadır')).toBe('IN_TRANSIT');
    expect(orderStatusOf('Təhvil verildi')).toBe('DELIVERED');
    expect(orderStatusOf('IN_PRODUCTION')).toBe('IN_PRODUCTION');
    expect(orderStatusOf('Ləğv edildi')).toBe('CANCELLED');
    expect(orderStatusOf('Damaged')).toBeNull();
    expect(orderStatusOf('')).toBeNull();
  });

  it('reads the stock-file layout plus Diler VÖEN; VIN is the key when there is no order number', async () => {
    const buf = await book([
      ['VIN', 'Brand', 'Model', 'Grade', 'Produc. Year', 'Color', 'Location', 'Status', 'Diler VÖEN', 'Təxmini gəliş'],
      ['JTMAB3FV50D123456', 'toyota', 'RAV4', 'Prestige', 2026, 'White', 'Yolda', 'Yoldadır', '3105038051', '20.01.2027'],
      ['', '', '', '', '', '', '', '', '', ''],
      ['JTMAB3FV50D654321', 'Toyota', 'Camry', '', 2026, 'Black', '', 'Damaged', '310503', ''],
      ['', 'Opel', 'Astra', '', 2026, '', '', '', '3105038051', ''],
    ]);
    const { rows, errors } = await parseOrdersWorkbook(buf, new Date('2026-12-03T10:00:00Z'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ orderNo: 'JTMAB3FV50D123456', brand: 'Toyota', trim: 'Prestige', year: 2026, status: 'IN_TRANSIT', location: 'Yolda', voen: '3105038051' });
    expect(rows[0].eta?.toISOString().slice(0, 10)).toBe('2027-01-20');
    expect(rows[0].orderDate.toISOString().slice(0, 10)).toBe('2026-12-03');
    expect(errors.map((e) => e.row)).toEqual([4, 5]);
  });

  it('needs VÖEN, brand, model and an order number or VIN', async () => {
    await expect(parseOrdersWorkbook(await book([['Brand', 'Model']]))).rejects.toThrow(/Diler VÖEN.*Sifariş № və ya VIN/);
  });
});
