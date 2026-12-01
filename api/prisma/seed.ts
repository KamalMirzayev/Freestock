/**
 * Seeds the first super admin (required) and, when SEED_DEMO=true, demo data for local testing.
 *   SEED_ADMIN_EMAIL=it@groupmotors.az SEED_ADMIN_NAME="Ad Soyad" npm run seed
 * Never run with SEED_DEMO=true in production.
 */
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';

const db = new PrismaClient();

async function main() {
  const email = process.env.SEED_ADMIN_EMAIL?.toLowerCase();
  const name = process.env.SEED_ADMIN_NAME ?? 'Super Admin';
  if (!email) throw new Error('SEED_ADMIN_EMAIL is required');
  const admin = await db.adminUser.upsert({ where: { email }, update: {}, create: { email, name, role: 'SUPER_ADMIN' } });
  console.log(`super admin: ${admin.email}`);

  if (process.env.SEED_DEMO !== 'true') return;
  if (process.env.NODE_ENV === 'production') throw new Error('SEED_DEMO is not allowed in production');

  const am = await db.adminUser.upsert({ where: { email: 'am.demo@groupmotors.az' }, update: {}, create: { email: 'am.demo@groupmotors.az', name: 'Leyla Həsənova', role: 'ACCOUNT_MANAGER' } });
  const hash = (pw: string) => argon2.hash(pw, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
  const dealers = [
    { name: 'Xəzər Avto', voen: '1402233581', contactName: 'Rəşad Quliyev', phone: '+994505551234', pw: 'Xezer#Avto2026', must: false },
    { name: 'Bakı Premium Cars', voen: '1500123456', contactName: 'Səbinə Rzayeva', phone: '+994775559045', pw: 'K7mQ-2p9x-T4ab', must: true },
  ];
  for (const d of dealers) {
    await db.dealer.upsert({
      where: { voen: d.voen }, update: {},
      create: { name: d.name, voen: d.voen, contactName: d.contactName, phone: d.phone, accountManagerId: am.id, passwordHash: await hash(d.pw), mustChangePassword: d.must, tempPasswordExpiresAt: d.must ? new Date(Date.now() + 864e5) : null },
    });
  }
  const models: [string, string, string, number, string, number][] = [
    ['Toyota', 'Camry', 'Prestige', 2025, 'Ağ', 62000], ['Toyota', 'RAV4', 'Hybrid Comfort', 2025, 'Boz', 71000], ['BYD', 'Song Plus', 'DM-i Flagship', 2025, 'Qara', 52000],
    ['Toyota', 'Land Cruiser 300', 'VX', 2024, 'Ağ', 178000], ['Mazda', 'CX-5', 'Active', 2025, 'Gümüşü', 52000], ['Mazda', 'CX-60', 'PHEV Takumi', 2025, 'Qırmızı', 89000],
    ['Toyota', 'Hilux', 'Double Cab Adventure', 2025, 'Ağ', 68000], ['Mitsubishi', 'Outlander', 'PHEV Instyle', 2025, 'Boz', 74000], ['Mitsubishi', 'L200', 'Double Cab Intense', 2025, 'Mavi', 56000],
    ['Mazda', 'CX-30', 'Supreme', 2025, 'Yaşıl', 44000], ['BYD', 'Seal U', 'DM-i Design', 2025, 'Ağ', 58000], ['Toyota', 'Land Cruiser Prado 250', 'Prestige', 2025, 'Bej', 121000],
  ];
  const ages = [134, 121, 112, 104, 97, 93, 91, 88, 86, 84, 81, 79, 77, 74, 71, 69, 67, 64, 62, 45];
  for (let i = 0; i < ages.length; i++) {
    const m = models[i % models.length];
    const vin = `DEMX${String(100000000000 + i * 7919).slice(-13)}`;
    const arrival = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()) - ages[i] * 864e5);
    const p = m[5];
    const prices = { price: p, promo1Price: Math.round(p * 0.93), promo2Price: Math.round(Math.round(p * 0.93) * 0.99), promo3Price: Math.round(p * 0.85) };
    await db.car.upsert({ where: { vin }, update: prices, create: { vin, brand: m[0], model: m[1], trim: m[2], year: m[3], color: m[4], mileageKm: 5 + i * 3, arrivalDate: arrival, ...prices } });
  }
  console.log('demo data seeded');
}

main().finally(() => db.$disconnect());
