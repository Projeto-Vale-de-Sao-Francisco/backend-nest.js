import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import {
  loadPreliminarySources,
  PreliminaryConflict,
  preparePreliminary,
  validateExecution,
  type PreliminaryConfig,
} from './preliminary.js';

export function parsePreliminaryArgs(args: string[]) {
  let configPath: string | undefined;
  let mode: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (
      args[i] === '--config' &&
      !configPath &&
      args[i + 1] &&
      !args[i + 1].startsWith('--')
    )
      configPath = args[++i];
    else if (['--apply', '--dry-run'].includes(args[i]) && !mode)
      mode = args[i];
    else
      throw new PreliminaryConflict(
        'Argumento inválido, repetido ou modos conflitantes',
      );
  }
  if (!configPath)
    throw new PreliminaryConflict('Informe --config com decisões revisadas');
  return { configPath, apply: mode === '--apply' };
}
export async function preliminaryMain(args = process.argv.slice(2)) {
  const { configPath, apply } = parsePreliminaryArgs(args);
  const config = JSON.parse(
    await readFile(resolve(configPath), 'utf8'),
  ) as PreliminaryConfig;
  const confirmation = process.env.PRELIMINARY_DATA_PLATFORM_CONFIRM;
  validateExecution(config, apply, confirmation);
  const sources = await loadPreliminarySources(
    resolve('import-data/data-platform'),
  );
  // No dotenv and no DATABASE_URL fallback. Never log connection details.
  const connectionString = process.env.PRELIMINARY_DATABASE_URL;
  if (!connectionString)
    throw new PreliminaryConflict(
      'Informe PRELIMINARY_DATABASE_URL explicitamente',
    );
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    const result = await preparePreliminary(prisma, sources, config, {
      apply,
      confirmation,
    });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  preliminaryMain().catch((error: unknown) => {
    console.error(
      error instanceof PreliminaryConflict
        ? error.message
        : 'Preparação não concluída. Verifique entradas e destino. Falha durante a transação reverte as inserções; falha de saída após commit exige reconferência por dry-run.',
    );
    process.exitCode = 1;
  });
}
