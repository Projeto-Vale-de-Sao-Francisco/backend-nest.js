import assert from 'node:assert/strict';
import { Prisma } from '../../src/generated/prisma/client.js';
import { OwnershipDatabase } from './ownership-database.js';

// Reuse the existing fail-closed URL/identity guards and real single-connection
// Prisma/pg pools. This helper never supplies fake persistence or query results.
export { OwnershipDatabase as CatalogDatabase };

export async function catalogState(db: OwnershipDatabase) {
  return {
    empresas: await db.empresa.findMany({ orderBy: { id: 'asc' } }),
    propriedades: await db.propriedade.findMany({ orderBy: { id: 'asc' } }),
    culturas: await db.cultura.findMany({ orderBy: { id: 'asc' } }),
    talhoes: await db.talhao.findMany({ orderBy: { id: 'asc' } }),
    plantios: await db.talhao_Cultura.findMany({ orderBy: { id: 'asc' } }),
    colheitas: await db.colheita.findMany({ orderBy: { id: 'asc' } }),
    dispositivos: await db.dispositivo.findMany({ orderBy: { id: 'asc' } }),
    sensores: await db.sensor.findMany({ orderBy: { id: 'asc' } }),
  };
}

export async function sequenceState(db: OwnershipDatabase) {
  return db.$queryRaw`
    SELECT sequencename::text, last_value FROM pg_sequences
    WHERE schemaname = 'public' ORDER BY sequencename`;
}

export async function contendOnCatalog(
  gate: OwnershipDatabase,
  observer: OwnershipDatabase,
  table: 'preliminary' | 'import' | 'import-devices',
  names: string[],
  operations: [() => Promise<unknown>, () => Promise<unknown>],
) {
  let ready!: () => void;
  let failReady!: (error: unknown) => void;
  const started = new Promise<void>((resolve, reject) => {
    ready = resolve;
    failReady = reject;
  });
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const lock = gate
    .$transaction(
      async (tx) => {
        // Preliminary operations wait before reading; importer operations wait at
        // their real Talhao snapshot reads. Both schedules are observed, not guessed.
        if (table === 'preliminary')
          await tx.$executeRaw`LOCK TABLE public."Cultura" IN SHARE ROW EXCLUSIVE MODE`;
        else if (table === 'import-devices')
          await tx.$executeRaw`LOCK TABLE public."Dispositivo" IN ACCESS EXCLUSIVE MODE`;
        else
          await tx.$executeRaw`LOCK TABLE public."Talhao" IN ACCESS EXCLUSIVE MODE`;
        ready();
        await released;
      },
      { timeout: 15000 },
    )
    .catch((error) => {
      failReady(error);
      throw error;
    });
  void lock.catch(() => {});
  await started;
  const results = Promise.allSettled(
    operations.map((operation) => Promise.resolve().then(operation)),
  );
  try {
    const deadline = Date.now() + 5000;
    let bothWaiting = false;
    while (Date.now() < deadline) {
      const waiting = await observer.$queryRaw<
        { application_name: string; blocked: boolean }[]
      >`
        SELECT application_name::text AS application_name,
          wait_event_type = 'Lock' AND cardinality(pg_blocking_pids(pid)) > 0 AS blocked
        FROM pg_stat_activity
        WHERE application_name IN (${Prisma.join(names)}) AND state = 'active'`;
      if (waiting.length === 2 && waiting.every((row) => row.blocked)) {
        bothWaiting = true;
        break;
      }
      await new Promise((done) => setTimeout(done, 15));
    }
    assert(
      bothWaiting,
      'Both real tool transactions must reach an observed PostgreSQL lock wait',
    );
  } finally {
    release();
    try {
      await lock;
    } finally {
      await results;
    }
  }
  return results;
}

export function allowedRaceFailure(error: unknown) {
  // Serialization and actual unique violations are legitimate no-retry outcomes.
  // Never accept deadlocks, timeouts, arbitrary errors or a duplicate final state.
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code === 'P2034')
    return !/deadlock detected|40P01/i.test(
      error.message + JSON.stringify(error.meta),
    );
  return error.code === 'P2002';
}
