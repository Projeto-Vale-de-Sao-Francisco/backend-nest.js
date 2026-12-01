import { access, readFile, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { loadSources, type Manifest } from './importer.js';
import {
  HistoryConflict,
  importHistory,
  loadHistory,
  validateHistoryExecution,
  type HistoryConfig,
} from './history.js';

export function parseHistoryArgs(args: string[]) {
  const paths: Record<string, string> = {};
  let mode: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (
      ['--csv', '--config', '--manifest', '--report'].includes(args[i]) &&
      !paths[args[i]] &&
      args[i + 1] &&
      !args[i + 1].startsWith('--')
    )
      paths[args[i]] = args[++i];
    else if (['--apply', '--dry-run'].includes(args[i]) && !mode)
      mode = args[i];
    else
      throw new HistoryConflict(
        'Argumento histórico desconhecido, duplicado ou conflitante',
      );
  }
  if (
    !['--csv', '--config', '--manifest', '--report'].every((key) => paths[key])
  )
    throw new HistoryConflict('Informe --csv, --config, --manifest e --report');
  const local = resolve('import-data/local') + sep;
  for (const key of ['--csv', '--config', '--manifest', '--report'])
    if (!resolve(paths[key]).startsWith(local))
      throw new HistoryConflict(
        'CSV, configuração, manifesto e relatório devem ficar em import-data/local/',
      );
  const resolved = Object.values(paths).map((p) => resolve(p));
  if (new Set(resolved).size !== resolved.length)
    throw new HistoryConflict(
      'Entradas e relatório precisam ser arquivos distintos',
    );
  return {
    csv: paths['--csv'],
    config: paths['--config'],
    manifest: paths['--manifest'],
    report: paths['--report'],
    apply: mode === '--apply',
  };
}

export async function historyMain(args = process.argv.slice(2)) {
  const options = parseHistoryArgs(args);
  try {
    await access(resolve(options.report));
    throw new HistoryConflict(
      'Relatório já existe; escolha outro nome antes de executar',
    );
  } catch (error: unknown) {
    if (
      !error ||
      typeof error !== 'object' ||
      !('code' in error) ||
      error.code !== 'ENOENT'
    )
      throw error;
  }
  const config = JSON.parse(
    await readFile(resolve(options.config), 'utf8'),
  ) as HistoryConfig;
  validateHistoryExecution(
    config,
    options.apply,
    process.env.HISTORY_DATA_PLATFORM_CONFIRM,
  );
  const source = await loadHistory(resolve(options.csv), config.sha256Esperado);
  const sources = await loadSources(resolve('import-data/data-platform'));
  const manifest = JSON.parse(
    await readFile(resolve(options.manifest), 'utf8'),
  ) as Manifest;
  // No dotenv/DATABASE_URL fallback; TLS CA + hostname verification is mandatory.
  const raw = process.env.HISTORY_DATABASE_URL,
    ca = process.env.HISTORY_SSL_ROOT_CERT;
  if (!raw || !ca)
    throw new HistoryConflict(
      'Informe HISTORY_DATABASE_URL e HISTORY_SSL_ROOT_CERT explicitamente',
    );
  let target: URL;
  try {
    target = new URL(raw);
    if (
      !['postgres:', 'postgresql:'].includes(target.protocol) ||
      !target.hostname ||
      !target.pathname.slice(1) ||
      !target.username ||
      !target.password
    )
      throw new Error();
  } catch {
    throw new HistoryConflict('Conexão histórica inválida');
  }
  const prisma = new PrismaClient({
    adapter: new PrismaPg({
      host: target.hostname,
      port: Number(target.port || 5432),
      database: decodeURIComponent(target.pathname.slice(1)),
      user: decodeURIComponent(target.username),
      password: decodeURIComponent(target.password),
      // Do not pass URI sslmode/search options that could override this SSL object.
      ssl: {
        ca: await readFile(resolve(ca), 'utf8'),
        rejectUnauthorized: true,
      },
      application_name: 'sivale-history-data-platform',
      connectionTimeoutMillis: 20000,
      max: 1,
      options: options.apply
        ? '-c statement_timeout=30000'
        : '-c default_transaction_read_only=on -c statement_timeout=30000',
    }),
  });
  try {
    const identity = (
      await prisma.$queryRaw<{ database: string; ssl: boolean }[]>(
        Prisma.sql`SELECT current_database() AS database,(SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) AS ssl`,
      )
    )[0];
    if (
      identity.database !== decodeURIComponent(target.pathname.slice(1)) ||
      identity.ssl !== true
    )
      throw new HistoryConflict(
        'Identidade/TLS do banco histórico não confirmado',
      );
    const result = await importHistory(
      prisma,
      source,
      sources,
      manifest,
      config,
      {
        apply: options.apply,
        confirmation: process.env.HISTORY_DATA_PLATFORM_CONFIRM,
      },
    );
    // Keep full line-level disposition outside Git, including all completely-null events.
    // Saving after COMMIT is not transactional with PostgreSQL. On output failure,
    // repeat dry-run; never assume the database was rolled back.
    await writeFile(
      resolve(options.report),
      JSON.stringify(result, null, 2) + '\n',
      { flag: 'wx' },
    );
    console.log(
      JSON.stringify(
        { ...result, completamenteNulos: result.completamenteNulos.length },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  historyMain().catch((error: unknown) => {
    console.error(
      error instanceof HistoryConflict
        ? error.message
        : 'Histórico não concluído. Falha dentro da transação reverte as linhas; falha de relatório após commit exige novo dry-run. Conexão e erro bruto omitidos.',
    );
    process.exitCode = 1;
  });
}
