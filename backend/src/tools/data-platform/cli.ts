import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import { catalogImportDiagnostic } from './import-diagnostics.js';
import { importCatalog, ImportConflict, loadSources, type Manifest } from './importer.js';

async function main() {
  const args = process.argv.slice(2);
  const allowed = new Set(['--apply', '--dry-run', '--manifest', '--data-dir']);
  for (let i = 0; i < args.length; i++) {
    if (!allowed.has(args[i])) throw new ImportConflict('Argumento desconhecido');
    if (args[i] === '--manifest' || args[i] === '--data-dir') {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new ImportConflict('Valor de argumento ausente');
      i++;
    }
  }
  if (args.includes('--apply') && args.includes('--dry-run')) throw new ImportConflict('Escolha --apply ou --dry-run');
  const manifestIndex = args.indexOf('--manifest');
  if (manifestIndex < 0) throw new ImportConflict('Informe --manifest com correspondências e campos revisados');
  const sourcesIndex = args.indexOf('--data-dir');
  const sources = await loadSources(resolve(sourcesIndex < 0 ? 'import-data/data-platform' : args[sourcesIndex + 1]));
  const manifest = JSON.parse(await readFile(resolve(args[manifestIndex + 1]), 'utf8')) as Manifest;
  const dryRun = !args.includes('--apply');
  if (!dryRun && process.env.IMPORT_DATA_PLATFORM_CONFIRM !== 'CADASTROS_DEMONSTRATIVOS_REVISADOS') throw new ImportConflict('Escrita exige IMPORT_DATA_PLATFORM_CONFIRM=CADASTROS_DEMONSTRATIVOS_REVISADOS');
  // Intentionally do not load .env/DATABASE_URL: no accidental fallback to production.
  const connectionString = process.env.IMPORT_DATABASE_URL;
  if (!connectionString) throw new ImportConflict('IMPORT_DATABASE_URL deve indicar explicitamente o banco de destino');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try { console.log(JSON.stringify(await importCatalog(prisma, sources, manifest, dryRun), null, 2)); }
  finally {
    // Cleanup must not replace a primary transaction error.
    await prisma.$disconnect().catch((error: unknown) => {
      console.error(JSON.stringify({ status: 'failed', stage: 'disconnect', diagnostic: catalogImportDiagnostic(error) }));
      process.exitCode = 1;
    });
  }
}

main().catch((error: unknown) => {
  console.error(JSON.stringify({ status: 'failed', diagnostic: catalogImportDiagnostic(error) }));
  process.exitCode = 1;
});
