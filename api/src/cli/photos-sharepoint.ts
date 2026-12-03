/**
 * Imports Group Motors' own model photos from a SharePoint/OneDrive folder (one photo per model folder):
 *   docker compose -p freestock exec api node dist/cli/photos-sharepoint.js "<folder link>"
 * Needs the Microsoft 365 (Entra) app from the panel, with Files.Read.All or Sites.Read.All (application) granted.
 */
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { parseFolderLink, PhotoSharepointService } from '../photos/photo-sharepoint.service';
import { SettingsService } from '../settings/settings.service';

const link = process.argv[2];
if (!link) { console.error('Usage: node dist/cli/photos-sharepoint.js "<SharePoint folder link>"'); process.exit(2); }
const db = new PrismaService();
const settings = new SettingsService(db, new AuditService(db));
new PhotoSharepointService(db, settings).run(parseFolderLink(link), 'SharePoint idxalı', (r) =>
  console.log(`${r.status.padEnd(8)} ${r.folder}${r.model ? ` → ${r.model} ${r.years?.join('/')}` : ''}${r.photo ? ` (${r.photo})` : ''}${r.note ? ` — ${r.note}` : ''}`))
  .catch((e) => { console.error((e as Error).message); process.exitCode = 1; })
  .finally(() => db.$disconnect());
