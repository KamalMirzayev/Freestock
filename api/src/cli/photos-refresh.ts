/**
 * Searches again for all automatic model photos with the current rules and card layout
 * (photos uploaded by admins are never touched):
 *   docker compose -p freestock exec api node dist/cli/photos-refresh.js
 */
import { PrismaService } from '../prisma/prisma.service';
import { PhotoAutoService } from '../photos/photo-auto.service';

const db = new PrismaService();
new PhotoAutoService(db).refreshAuto()
  .then((r) => console.log(`Refreshed ${r.done} of ${r.total} automatic photos`))
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => db.$disconnect());
