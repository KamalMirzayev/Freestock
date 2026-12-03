import { describe, expect, it } from 'vitest';
import { FreeStockService } from './dealer/free-stock.service';
import { needsSecondApproval } from './admin/admin.service';
import { inSegment } from './admin/announcement.service';
import { matchesWaitlist } from './dealer/dealer-alerts.service';
import { hashApiKey, newApiKey, parseCidrs } from './integration/integration.service';
import { digestEmailHtml } from './reports/digest.service';
import { rankDealers } from './reports/reports.service';
import { diffSnap, validateRows } from './stock/stock-import.service';
import { computeProgress, nextUnlock } from './tiers/tiers';

describe('next tier to unlock', () => {
  it('starts with 70–89 needing one 90+ sale', () => expect(nextUnlock(computeProgress([]))).toMatchObject({ tier: 70, need: 1, have: 0, remaining: 1 }));
  it('counts toward 50–69 after the first sale', () => expect(nextUnlock(computeProgress([95]))).toMatchObject({ tier: 50, fromAge: 70, have: 1, remaining: 1 }));
  it('is null when everything is open', () => expect(nextUnlock(computeProgress([95, 75, 55]))).toBeNull());
});

describe('waitlist matching', () => {
  const car = { brand: 'Toyota', model: 'RAV4', trim: 'Hybrid Comfort' };
  it('any trim matches when the entry has none', () => expect(matchesWaitlist({ brand: 'toyota', model: 'rav4 ', trim: '' }, car)).toBe(true));
  it('trim must match when given', () => expect(matchesWaitlist({ brand: 'Toyota', model: 'RAV4', trim: 'Prestige' }, car)).toBe(false));
  it('model must match exactly, not by prefix', () => expect(matchesWaitlist({ brand: 'Toyota', model: 'RAV', trim: '' }, car)).toBe(false));
});

describe('price change four-eyes rule', () => {
  it('Promo 2 below cost needs a second admin', () => expect(needsSecondApproval(49_000, 50_000)).toBe(true));
  it('at or above cost does not', () => { expect(needsSecondApproval(50_000, 50_000)).toBe(false); expect(needsSecondApproval(51_000, 50_000)).toBe(false); });
});

describe('dealer segments', () => {
  const d = { id: 'd1', accountManagerId: 'am1', monthlyTarget: 3 };
  it('no sales means only 90+ is open and behind target', () => {
    expect(inSegment('NO_SALES', d, 'x', [], false)).toBe(true);
    expect(inSegment('ONLY_90', d, 'x', [], false)).toBe(true);
    expect(inSegment('BEHIND_TARGET', d, 'x', [], false)).toBe(true);
    expect(inSegment('OPEN_70', d, 'x', [], false)).toBe(false);
  });
  it('tiers follow the unlock rules', () => {
    expect(inSegment('OPEN_70', d, 'x', [92], false)).toBe(true);
    expect(inSegment('OPEN_50', d, 'x', [92, 75], false)).toBe(true);
    expect(inSegment('BEHIND_TARGET', d, 'x', [92, 75, 55], false)).toBe(false);
  });
  it('"mine" is by account manager', () => expect(inSegment('MINE', d, 'am1', [], false)).toBe(true));
});

describe('dealer ranking', () => {
  const dealers = [
    { id: 'a', name: 'A', active: true, monthlyTarget: 4 },
    { id: 'b', name: 'B', active: true, monthlyTarget: null },
    { id: 'c', name: 'C', active: false, monthlyTarget: null },
  ];
  it('ranks by sales, then older stock sold', () => {
    const r = rankDealers(dealers, [{ dealerId: 'a', ageAtSale: 91 }, { dealerId: 'b', ageAtSale: 120 }], new Map(), 1);
    expect(r.map((x) => [x.dealer, x.rank])).toEqual([['B', 1], ['A', 2]]);
    expect(r.find((x) => x.dealer === 'A')).toMatchObject({ target: 4, targetPct: 25 });
  });
  it('leaves out blocked dealers and scales targets over several months', () => {
    const r = rankDealers(dealers, [], new Map(), 3);
    expect(r).toHaveLength(2);
    expect(r.find((x) => x.dealer === 'A')?.target).toBe(12);
  });
});

describe('import history', () => {
  it('records only changed fields', () => {
    expect(diffSnap({ price: 100, color: 'Ağ' }, { price: 90, color: 'Ağ' })).toEqual({ before: { price: 100 }, after: { price: 90 } });
    expect(diffSnap({ price: 100 }, { price: 100 })).toBeNull();
  });
  it('API rows share the Excel validation', () => {
    const base = { vin: 'JTMABC12345678901', brand: 'tayota', model: 'Camry', trim: '', year: 2025, color: '', mileageKm: 0, arrivalDate: new Date('2026-01-01T00:00:00Z'), price: 60000, promo1Price: 58000, promo3Price: 50000 };
    const { rows, errors } = validateRows([{ n: 1, r: base }, { n: 2, r: { ...base, vin: 'BAD' } }, { n: 3, r: { ...base, vin: 'JTMABC12345678902', brand: 'Honda' } }], new Date('2026-06-01'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ brand: 'Toyota', color: '—', promo2Price: 57420 });
    expect(errors.map((e) => e.row)).toEqual([2, 3]);
  });
});

describe('integration keys', () => {
  it('keys are random and only their HMAC is stored', () => {
    const k = newApiKey();
    expect(k).toMatch(/^fsk_[\w-]{43}$/);
    expect(newApiKey()).not.toBe(k);
    expect(hashApiKey(k)).not.toContain(k);
  });
  it('rejects bad or open-to-all networks', () => {
    expect(parseCidrs('10.0.0.0/8, 192.168.1.10')).toEqual(['10.0.0.0/8', '192.168.1.10']);
    expect(() => parseCidrs('0.0.0.0/0')).toThrow();
    expect(() => parseCidrs('evil.com')).toThrow();
  });
});

describe('daily summary e-mail', () => {
  it('escapes data from the database', () => {
    const car = { id: '1', vin: 'V1', brand: 'Toyota', model: '<script>x</script>', trim: '', year: 2025, age: 31, price: 1000, status: 'AVAILABLE', tier: 30 as const };
    const html = digestEmailHtml({ date: '2026-12-01', days: 1, newlyFree: [car], olderTier: [], alerts: [], oldest: [], over: [], byTier: [], pendingReservations: 0, expiringSoon: 0 }, 'https://diler.groupmotors.az');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('automatic limit for risky dealers', () => {
  const svc = new FreeStockService(null as never, null as never, null as never, null as never, null as never, null as never);
  const now = new Date('2026-12-01T12:00:00Z');
  const r = (status: string, daysAgo: number) => {
    const createdAt = new Date(now.getTime() - daysAgo * 86_400_000);
    return { dealerId: 'd1', status, createdAt, decidedAt: status === 'ACTIVE' ? null : createdAt, expiresAt: new Date(createdAt.getTime() + 48 * 3_600_000) };
  };
  const tx = (rows: ReturnType<typeof r>[]) => ({ reservation: { findMany: async () => rows } }) as never;
  const dealer = { id: 'd1', name: 'X', voen: '1', active: true, riskExempt: false };
  const failing = [r('EXPIRED', 3), r('CANCELLED', 5), r('REJECTED', 9), r('APPROVED', 12)];
  it('keeps 2 × 48h for a normal dealer', async () => expect(await svc.limitsFor(dealer, tx([r('APPROVED', 2), r('EXPIRED', 4)]), now)).toMatchObject({ max: 2, hours: 48, restricted: false }));
  it('drops to 1 × 24h after 3 failures and conversion under 40%', async () => expect(await svc.limitsFor(dealer, tx(failing), now)).toMatchObject({ max: 1, hours: 24, restricted: true, risky: true, failed: 3 }));
  it('an admin exemption keeps the normal limit', async () => expect(await svc.limitsFor({ ...dealer, riskExempt: true }, tx(failing), now)).toMatchObject({ max: 2, restricted: false, risky: true }));
});

describe('config', () => {
  it('treats empty optional values as not set', async () => {
    const { loadConfig } = await import('./common/config');
    const cfg = loadConfig({ ...process.env, NODE_ENV: 'test', MAIL_SENDER: '', TEAMS_WEBHOOK_URL: '' } as NodeJS.ProcessEnv);
    expect(cfg.MAIL_SENDER).toBeUndefined();
    expect(cfg.TEAMS_WEBHOOK_URL).toBeUndefined();
  });
});

describe('panel settings', () => {
  it('seals secrets so only the same APP_SECRET can read them', async () => {
    const { seal, unseal } = await import('./common/crypto');
    const s = seal('soft-line-key', 'a'.repeat(40));
    expect(s).not.toContain('soft-line-key');
    expect(unseal(s, 'a'.repeat(40))).toBe('soft-line-key');
    expect(unseal(s, 'b'.repeat(40))).toBeNull();
    const parts = s.split('.'); parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('A') ? 'BB' : 'AA');
    expect(unseal(parts.join('.'), 'a'.repeat(40))).toBeNull();
    expect(seal('x', 'a'.repeat(40))).not.toBe(seal('x', 'a'.repeat(40)));
  });
  it('treats private and Docker addresses as not public', async () => {
    const { isPublicIp } = await import('./settings/setup.service');
    for (const ip of ['172.18.0.1', '10.1.2.3', '192.168.1.5', '127.0.0.1', '::1', 'fd00::1', '']) expect(isPublicIp(ip)).toBe(false);
    for (const ip of ['91.107.161.76', '85.132.1.1', '2a01:4f8::1']) expect(isPublicIp(ip)).toBe(true);
  });
  it('validates values before saving', async () => {
    const { SETTINGS } = await import('./settings/settings.service');
    expect(SETTINGS['entra.tenantId'].check.safeParse('not-a-guid').success).toBe(false);
    expect(SETTINGS['entra.tenantId'].check.safeParse('6f1c2b4e-1111-4a2b-9c3d-0123456789ab').success).toBe(true);
    expect(SETTINGS['teams.webhookUrl'].check.safeParse('http://x.y').success).toBe(false);
    expect(SETTINGS['sms.sender'].check.safeParse('Twelve-chars').success).toBe(false);
  });
});

describe('stock file in dollars', () => {
  it('reads the Central Bank USD rate', async () => {
    const { cbarUsdRate } = await import('./settings/fx.service');
    expect(cbarUsdRate('<ValCurs><ValType Type="Xarici valyutalar"><Valute Code="EUR"><Nominal>1</Nominal><Value>1.98</Value></Valute><Valute Code="USD"><Nominal>1</Nominal><Name>1 ABŞ dolları</Name><Value>1.7</Value></Valute></ValType></ValCurs>')).toBe('1.7');
    expect(cbarUsdRate('<ValCurs></ValCurs>')).toBeNull();
  });
  it('converts prices at the rate and keeps damaged cars', () => {
    const r = { vin: 'JTMABC12345678901', brand: 'TOYOTA', model: 'RAV4', trim: '', year: 2025, color: '', mileageKm: 0, arrivalDate: new Date('2026-01-01'), price: NaN, promo1Price: 30000, promo2Price: 29800, promo3Price: 27000.4, location: 'Baku', condition: 'Damaged' };
    const { rows, errors } = validateRows([{ n: 1, r }, { n: 2, r: { ...r, vin: 'JTMABC12345678902', brand: 'Trade in' } }], new Date('2026-06-01'), 1.7);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ price: 51000, promo1Price: 51000, promo2Price: 50660, promo3Price: 45901, location: 'Baku', condition: 'DAMAGED' });
    expect(errors[0].message).toBe('Trade-in maşın, yüklənmədi');
  });
});
