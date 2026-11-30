import assert from 'node:assert/strict';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { validationDatabaseUrl } from './connection.js';

// Real Prisma/pg pools. One connection per client makes backend PIDs stable and
// ensures operations A/B, the gate and the observer cannot share a connection.
export class OwnershipDatabase extends PrismaClient {
  constructor(readonly applicationName: string) {
    super({ adapter: new PrismaPg({
      connectionString: validationDatabaseUrl(), max: 1,
      application_name: applicationName, connectionTimeoutMillis: 3000,
    }) });
  }

  async onModuleInit() { await this.$connect(); }

  async verifyIdentity() {
    await this.$connect();
    const [row] = await this.$queryRaw<{ database: string; username: string; version: number; pid: number }[]>`
      SELECT current_database()::text AS database, current_user::text AS username,
             current_setting('server_version_num')::int AS version, pg_backend_pid()::int AS pid`;
    assert(row.database === 'sivale_validation' && row.username === 'sivale_ci', 'Unexpected test database identity');
    assert(row.version >= 180000 && row.version < 190000, 'PostgreSQL 18 required');
    return row.pid;
  }
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

export async function contendOnProperty(
  gate: OwnershipDatabase, observer: OwnershipDatabase, propertyId: number,
  names: string[], operations: [() => Promise<unknown>, () => Promise<unknown>],
) {
  const ready = deferred();
  const release = deferred();
  const blocking = gate.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM public."Propriedade" WHERE id = ${propertyId} FOR UPDATE`;
    ready.resolve();
    await release.promise;
  }, { timeout: 10000 }).catch((error) => { ready.reject(error); throw error; });
  // Attach immediately, including when acquiring the gate fails before ready.
  void blocking.catch(() => {});
  await ready.promise;
  const results = Promise.allSettled(operations.map((operation) => Promise.resolve().then(operation)));
  try {
    // Correctness depends on observed PostgreSQL lock waits, not a fixed sleep.
    // Release well before the services' unchanged 5s interactive-tx timeout.
    const deadline = Date.now() + 2000;
    let bothWaiting = false;
    while (Date.now() < deadline) {
      const waiting = await observer.$queryRaw<{ application_name: string; blocked: boolean }[]>`
        SELECT application_name::text AS application_name,
               wait_event_type = 'Lock' AND cardinality(pg_blocking_pids(pid)) > 0 AS blocked
        FROM pg_stat_activity
        WHERE application_name::text IN (${names[0]}, ${names[1]}) AND state = 'active'`;
      if (waiting.length === 2 && waiting.every((row) => row.blocked)) { bothWaiting = true; break; }
      await new Promise((done) => setTimeout(done, 15));
    }
    assert(bothWaiting, 'Both independent service transactions must reach a real PostgreSQL lock wait');
  } finally {
    release.resolve();
    try { await blocking; }
    finally {
      // Never let an operation leak into the next fixture, even after a failure.
      await results;
    }
  }
  return results;
}
