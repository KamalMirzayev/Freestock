/**
 * Gives an admin a one-time password for e-mail + password sign-in (changed at first login):
 *   docker compose -p freestock exec api node dist/cli/admin-password.js name@groupmotors.az
 */
import { PrismaClient } from '@prisma/client';
import { hashPassword, newTempPassword } from '../common/crypto';

const db = new PrismaClient();
(async () => {
  const email = (process.argv[2] ?? '').trim().toLowerCase();
  const admin = email ? await db.adminUser.findUnique({ where: { email } }) : null;
  if (!admin) { console.error(`Admin not found: ${email || '(no e-mail given)'}`); process.exitCode = 1; return; }
  const pw = newTempPassword();
  await db.adminUser.update({ where: { id: admin.id }, data: { passwordHash: await hashPassword(pw), mustChangePassword: true, failedLogins: 0, lockedUntil: null, active: true } });
  await db.auditLog.create({ data: { actorType: 'SYSTEM', actorLabel: 'CLI (server)', action: 'admin.password.reset', details: { email } } }).catch(() => undefined);
  console.log(`One-time password for ${admin.email} (change it at first sign-in):\n${pw}`);
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => db.$disconnect());
