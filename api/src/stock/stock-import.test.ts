import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { parseStockWorkbook } from './stock-import.service';

async function book(rows: unknown[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Stok');
  ws.addRow(['VIN', 'Marka', 'Model', 'İstehsal ili', 'Rəng', 'Stokda qalma günü', 'Satış qiyməti', 'Promo 1', 'Promo 3']);
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('stock import', () => {
  it('normalises brand and computes Promo 2', async () => {
    const { rows, errors } = await parseStockWorkbook(await book([['JTMABC12345678901', 'TOYOTA', 'Camry', 2025, 'Ağ', 95, 62000, 57660, 52700]]));
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({ brand: 'Toyota', promo2Price: 57083 });
  });
  it('reads Komplektasiya (trim)', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('S');
    ws.addRow(['VIN', 'Marka', 'Model', 'Komplektasiya', 'İl', 'Rəng', 'Stokda qalma günü', 'Satış qiyməti', 'Promo 1', 'Promo 3']);
    ws.addRow(['JTMABC12345678906', 'Toyota', 'Camry', 'Prestige', 2025, 'Ağ', 95, 62000, 57660, 52700]);
    const { rows } = await parseStockWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(rows[0]).toMatchObject({ model: 'Camry', trim: 'Prestige' });
  });
  it('rejects brands outside the four', async () => {
    const { rows, errors } = await parseStockWorkbook(await book([['JTMABC12345678902', 'Honda', 'CR-V', 2025, 'Ağ', 95, 62000, 57660, 52700]]));
    expect(rows).toHaveLength(0);
    expect(errors[0].message).toMatch(/Marka dəstəklənmir/);
  });
  it('rejects Promo 1 above sale price and duplicate VINs', async () => {
    const { rows, errors } = await parseStockWorkbook(await book([
      ['JTMABC12345678903', 'Mazda', 'CX-5', 2025, 'Ağ', 95, 50000, 60000, 40000],
      ['JTMABC12345678904', 'BYD', 'Seal U', 2025, 'Ağ', 95, 50000, 45000, 40000],
      ['JTMABC12345678904', 'BYD', 'Seal U', 2025, 'Ağ', 95, 50000, 45000, 40000],
    ]));
    expect(rows).toHaveLength(1);
    expect(errors.map((e) => e.row)).toEqual([2, 4]);
  });
  it('does not evaluate formula cells as text injection', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('S');
    ws.addRow(['VIN', 'Marka', 'Model', 'İl', 'Rəng', 'Stokda qalma günü', 'Satış qiyməti', 'Promo 1', 'Promo 3']);
    ws.addRow(['JTMABC12345678905', 'Mitsubishi', { formula: 'HYPERLINK("http://x","L200")', result: 'L200' }, 2025, 'Ağ', 95, 50000, 45000, 40000]);
    const { rows } = await parseStockWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(rows[0].model).toBe('L200');
  });
});
