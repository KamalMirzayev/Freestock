/**
 * Imports Group Motors' own model photos from a folder on the server. The folder holds either files named
 * after the models ("Toyota RAV4.jpg", "Mazda CX-5.jpg") or model folders as on SharePoint:
 *   docker compose -p freestock cp /tmp/modeller api:/tmp/modeller
 *   docker compose -p freestock exec api node dist/cli/photos-import-dir.js /tmp/modeller
 * Each photo's background is removed like the automatic photos; hand uploads in the panel are kept.
 */
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { PhotoSharepointService } from '../photos/photo-sharepoint.service';
import { SettingsService } from '../settings/settings.service';

const dir = process.argv[2];
if (!dir) { console.error('Usage: node dist/cli/photos-import-dir.js /path/to/folder'); process.exit(2); }
const db = new PrismaService();
new PhotoSharepointService(db, new SettingsService(db, new AuditService(db))).runLocal(dir, 'Şəkil idxalı', (r) =>
  console.log(`${r.status.padEnd(8)} ${r.folder}${r.model ? ` → ${r.model} ${r.years?.join('/')}` : ''}${r.photo ? ` (${r.photo})` : ''}${r.note ? ` — ${r.note}` : ''}`))
  .catch((e) => { console.error((e as Error).message); process.exitCode = 1; })
  .finally(() => db.$disconnect());
