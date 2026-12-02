/**
 * Prints a new one-time setup link (24 h) for the admin panel, e.g. after losing access:
 *   docker compose -p freestock exec api node dist/cli/setup-token.js
 * Opening it lets you create or restore a super admin and allows your current IP.
 */
import { PrismaClient } from '@prisma/client';
import { issueSetupToken, setupLink } from '../settings/setup.service';

const db = new PrismaClient();
issueSetupToken(db)
  .then((t) => console.log(`Setup link (valid 24 h, single use):\n${setupLink(t)}`))
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => db.$disconnect());
