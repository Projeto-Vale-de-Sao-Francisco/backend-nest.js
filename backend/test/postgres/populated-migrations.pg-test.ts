import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { populatedDatabaseUrl } from './populated-connection.js';

const url = populatedDatabaseUrl();
const db = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: url,
    max: 1,
    connectionTimeoutMillis: 3000,
  }),
});
const root = fileURLToPath(new URL('../../', import.meta.url));
const originalMigrations = join(root, 'prisma', 'migrations');
const cache = join(root, '.tmp');
const migrations = [
  '20261011224616_init',
  '20261012150000_add_reading_pressure',
  '20261013111500_add_talhao_poligono',
  '20261127120000_add_official_user_roles',
  '20261128010000_add_talhao_codigo',
];
let temporary: string | undefined;
let oldColumns: {
  table_name: string;
  column_name: string;
  data_type: string;
  udt_name: string;
  is_nullable: string;
  column_default: string | null;
}[];
let before: Record<string, string[]>;
let after: Record<string, string[]>;
let oldIndexes: unknown;
let oldFks: unknown;
let originalHashes: string[];
let legacyCommon: unknown;

function resolvePrismaExecutable(): string {
  const packagePath = createRequire(import.meta.url).resolve(
    'prisma/package.json',
  );
  const manifest: unknown = JSON.parse(readFileSync(packagePath, 'utf8'));
  assert(manifest && typeof manifest === 'object' && 'bin' in manifest);
  const bin = manifest.bin;
  assert(
    bin &&
      typeof bin === 'object' &&
      'prisma' in bin &&
      typeof bin.prisma === 'string' &&
      bin.prisma.trim().length > 0,
    'Installed Prisma package must declare bin.prisma',
  );
  const executable = resolve(dirname(packagePath), bin.prisma);
  assert(
    statSync(executable, { throwIfNoEntry: false })?.isFile(),
    'Installed Prisma CLI executable does not exist',
  );
  return executable;
}

function migrate(command: 'deploy' | 'status') {
  assert(temporary);
  const cli = resolvePrismaExecutable();
  const result = spawnSync(
    process.execPath,
    [cli, 'migrate', command, '--config', join(temporary, 'prisma.config.ts')],
    {
      cwd: temporary,
      encoding: 'utf8',
      timeout: 90000,
      env: {
        ...process.env,
        DATABASE_URL: url,
        SIVALE_POPULATED_TEST_DATABASE_URL: url,
        PRISMA_HIDE_UPDATE_MESSAGE: '1',
        CHECKPOINT_DISABLE: '1',
      },
    },
  );
  assert(
    result.status === 0,
    `Prisma migrate ${command} failed: ${(result.stderr || result.stdout).replaceAll(url, '[disposable connection]')}`,
  );
}
async function history() {
  return db.$queryRaw<
    {
      migration_name: string;
      checksum: string;
      finished_at: Date | null;
      rolled_back_at: Date | null;
      applied_steps_count: number;
    }[]
  >`
    SELECT migration_name,checksum,finished_at,rolled_back_at,applied_steps_count FROM public._prisma_migrations ORDER BY migration_name`;
}
async function columns() {
  return db.$queryRaw<NonNullable<typeof oldColumns>>`
    SELECT table_name::text,column_name::text,data_type::text,udt_name::text,is_nullable::text,column_default::text
    FROM information_schema.columns WHERE table_schema='public' AND table_name <> '_prisma_migrations'
    ORDER BY table_name,column_name`;
}
async function indexes() {
  return db.$queryRaw<
    { tablename: string; indexname: string; indexdef: string }[]
  >`
    SELECT tablename::text,indexname::text,indexdef FROM pg_indexes
    WHERE schemaname='public' AND tablename <> '_prisma_migrations' AND indexname <> 'Talhao_codigo_key' ORDER BY tablename,indexname`;
}
async function fks() {
  return db.$queryRaw`
    SELECT c.conname::text,c.convalidated,pg_get_constraintdef(c.oid)::text AS definition
    FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace
    WHERE n.nspname='public' AND c.contype='f' ORDER BY c.conname`;
}
async function projectedData() {
  const result: Record<string, string[]> = {};
  const tables = [...new Set(oldColumns.map((column) => column.table_name))];
  for (const table of tables) {
    assert(/^[A-Za-z_][A-Za-z0-9_]*$/.test(table));
    const fields = oldColumns
      .filter((column) => column.table_name === table)
      .map((column) => {
        assert(/^[A-Za-z_][A-Za-z0-9_]*$/.test(column.column_name));
        return `"${column.column_name}"`;
      });
    // Identifiers are verified catalog names, not external input. JSON stays TEXT
    // to preserve numeric precision and null/date/JSON distinctions exactly.
    const rows = await db.$queryRawUnsafe<{ row: string }[]>(
      `SELECT row_to_json(t)::text AS row FROM (SELECT ${fields.join(',')} FROM public."${table}") t ORDER BY row_to_json(t)::text`,
    );
    result[table] = rows.map((row) => row.row);
  }
  return result;
}

beforeAll(async () => {
  const [identity] = await db.$queryRaw<
    { database: string; username: string; version: number }[]
  >`
    SELECT current_database()::text AS database,current_user::text AS username,current_setting('server_version_num')::int AS version`;
  assert(
    identity.database === 'sivale_populated_validation' &&
      identity.username === 'sivale_ci',
  );
  assert(identity.version >= 180000 && identity.version < 190000);
  const existing = await db.$queryRaw`
    SELECT tablename FROM pg_tables WHERE schemaname='public'`;
  assert(
    Array.isArray(existing) && existing.length === 0,
    'Refusing to migrate a previously used database',
  );
  const local = (await readdir(originalMigrations, { withFileTypes: true }))
    .filter((item) => item.isDirectory())
    .map((item) => item.name)
    .sort();
  assert.deepEqual(local, migrations);
  originalHashes = await Promise.all(
    migrations.map(async (name) =>
      createHash('sha256')
        .update(await readFile(join(originalMigrations, name, 'migration.sql')))
        .digest('hex'),
    ),
  );
  await mkdir(cache, { recursive: true });
  temporary = await mkdtemp(join(cache, 'populated-ci-'));
  await mkdir(join(temporary, 'migrations'));
  await cp(
    join(root, 'prisma', 'schema.prisma'),
    join(temporary, 'schema.prisma'),
  );
  await cp(
    join(originalMigrations, 'migration_lock.toml'),
    join(temporary, 'migrations', 'migration_lock.toml'),
  );
  await writeFile(
    join(temporary, 'prisma.config.ts'),
    "import { defineConfig } from 'prisma/config';\nexport default defineConfig({schema:'./schema.prisma',migrations:{path:'./migrations'},datasource:{url:process.env.SIVALE_POPULATED_TEST_DATABASE_URL}});\n",
  );
  for (const name of migrations.slice(0, 3))
    await cp(
      join(originalMigrations, name),
      join(temporary, 'migrations', name),
      { recursive: true },
    );
  migrate('deploy');
  expect((await history()).map((row) => row.migration_name)).toEqual(
    migrations.slice(0, 3),
  );
  const labels = await db.$queryRaw<{ label: string }[]>`
    SELECT e.enumlabel::text AS label FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid
    JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='TipoUsuario' ORDER BY e.enumsortorder`;
  expect(labels.map((row) => row.label)).toEqual(['ADMIN', 'COMUM']);
  oldColumns = await columns();
  expect(
    oldColumns.some(
      (column) =>
        column.table_name === 'Talhao' && column.column_name === 'codigo',
    ),
  ).toBe(false);
  expect(oldColumns).toContainEqual(
    expect.objectContaining({
      table_name: 'Talhao',
      column_name: 'poligono',
      udt_name: 'jsonb',
    }),
  );
  expect(oldColumns).toContainEqual(
    expect.objectContaining({
      table_name: 'Medicao',
      column_name: 'pressao',
      data_type: 'double precision',
    }),
  );
  const fixture = await readFile(
    new URL('./fixtures/populated-legacy.sql', import.meta.url),
    'utf8',
  );
  await db.$transaction(async (tx) => {
    for (const statement of fixture.split(/^-- statement-breakpoint\s*$/m))
      if (statement.trim()) await tx.$executeRawUnsafe(statement);
  });
  before = await projectedData();
  oldIndexes = await indexes();
  oldFks = await fks();
  legacyCommon = await db.usuario.findMany({
    where: { tipo: 'COMUM' },
    orderBy: { id: 'asc' },
  });
  for (const name of migrations.slice(3))
    await cp(
      join(originalMigrations, name),
      join(temporary, 'migrations', name),
      { recursive: true },
    );
  migrate('deploy');
  migrate('status');
  after = await projectedData();
});
afterAll(async () => {
  try {
    await db.$disconnect();
  } finally {
    if (temporary) {
      assert(
        dirname(resolve(temporary)) === resolve(cache) &&
          basename(temporary).startsWith('populated-ci-'),
      );
      await rm(temporary, { recursive: true });
    }
  }
});

describe('Original migrations applied to a populated independent PostgreSQL 18 database', () => {
  it('preserves every row and every pre-existing column value, including IDs, decimal precision, timestamps, nulls and JSON', () => {
    expect(Object.keys(before).length).toBeGreaterThan(15);
    expect(
      Object.values(before).filter((rows) => rows.length > 0).length,
    ).toBeGreaterThan(15);
    expect(after).toEqual(before);
  });
  it('preserves COMUM users, active/inactive state, token versions, credentials and dates without reclassification', async () => {
    expect(
      await db.usuario.findMany({
        where: { tipo: 'COMUM' },
        orderBy: { id: 'asc' },
      }),
    ).toEqual(legacyCommon);
    expect(
      await db.usuario.findUniqueOrThrow({ where: { id: 880001 } }),
    ).toMatchObject({ tipo: 'COMUM', status: 'ATIVO', tokenVersion: 7 });
    expect(
      await db.usuario.findUniqueOrThrow({ where: { id: 880002 } }),
    ).toMatchObject({ tipo: 'COMUM', status: 'INATIVO', tokenVersion: 0 });
  });
  it('keeps both legacy plot codes NULL while preserving their geometry and relationships', async () => {
    const rows = await db.talhao.findMany({
      where: { id: { in: [880201, 880202] } },
      orderBy: { id: 'asc' },
      include: {
        culturas: true,
        dispositivos: {
          include: { sensores: { include: { medicoes: true } } },
        },
      },
    });
    expect(rows.map((row) => row.codigo)).toEqual([null, null]);
    expect(rows[0]).toMatchObject({
      id: 880201,
      propriedade_id: 880151,
      area: 1.25,
      poligono: [
        [0, 0],
        [0, 1],
        [1, 1],
        [0, 0],
      ],
    });
    expect(rows[0].culturas[0]).toMatchObject({
      id: 880211,
      cultura_id: 880191,
    });
    expect(
      rows[0].dispositivos[0].sensores[0].medicoes
        .map((row) => row.id)
        .sort((left, right) => left - right),
    ).toEqual([880281, 880282]);
  });
  it('has exactly the additive column/roles/index changes and preserves all old column metadata, indexes and FKs', async () => {
    const current = await columns();
    expect(
      current.filter(
        (column) =>
          !(column.table_name === 'Talhao' && column.column_name === 'codigo'),
      ),
    ).toEqual(oldColumns);
    expect(
      current.filter(
        (column) =>
          column.table_name === 'Talhao' && column.column_name === 'codigo',
      ),
    ).toEqual([
      {
        table_name: 'Talhao',
        column_name: 'codigo',
        data_type: 'text',
        udt_name: 'text',
        is_nullable: 'YES',
        column_default: null,
      },
    ]);
    expect(await indexes()).toEqual(oldIndexes);
    expect(await fks()).toEqual(oldFks);
    const roles = await db.$queryRaw<{ label: string }[]>`
      SELECT e.enumlabel::text AS label FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid
      JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='TipoUsuario' ORDER BY e.enumsortorder`;
    expect(roles.map((row) => row.label)).toEqual([
      'ADMIN',
      'COMUM',
      'PROPRIETARIO',
      'PRODUTOR',
      'AGRONOMO',
    ]);
    const index = await db.$queryRaw<
      {
        indisunique: boolean;
        indisvalid: boolean;
        indisready: boolean;
        indnullsnotdistinct: boolean;
        unconditional: boolean;
      }[]
    >`
      SELECT i.indisunique,i.indisvalid,i.indisready,i.indnullsnotdistinct,i.indpred IS NULL AS unconditional
      FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname='Talhao_codigo_key'`;
    expect(index).toEqual([
      {
        indisunique: true,
        indisvalid: true,
        indisready: true,
        indnullsnotdistinct: false,
        unconditional: true,
      },
    ]);
  });
  it('records five completed migrations with original checksums without modifying source files', async () => {
    const records = await history();
    expect(records.map((row) => row.migration_name)).toEqual(migrations);
    for (let i = 0; i < records.length; i++) {
      expect(records[i]).toMatchObject({
        checksum: originalHashes[i],
        rolled_back_at: null,
        applied_steps_count: 1,
      });
      expect(records[i].finished_at).toBeInstanceOf(Date);
      expect(
        createHash('sha256')
          .update(
            await readFile(
              join(originalMigrations, migrations[i], 'migration.sql'),
            ),
          )
          .digest('hex'),
      ).toBe(originalHashes[i]);
    }
  });
  it.each(['PROPRIETARIO', 'PRODUTOR', 'AGRONOMO'] as const)(
    'accepts new role %s without reclassifying legacy COMUM users',
    async (tipo) => {
      const id =
        880500 + ['PROPRIETARIO', 'PRODUTOR', 'AGRONOMO'].indexOf(tipo);
      const user = await db.usuario.create({
        data: {
          id,
          nome: `CI new ${tipo}`,
          cpf: `CI-NOT-CPF-${tipo}`,
          email: `new-${tipo}@ci.invalid`,
          telefone: 'CI synthetic',
          senha: 'CI-not-a-login-hash',
          tipo,
          vinculo: 'CI',
        },
      });
      expect(user.tipo).toBe(tipo);
      expect(
        await db.usuario.findMany({
          where: { tipo: 'COMUM' },
          orderBy: { id: 'asc' },
        }),
      ).toEqual(legacyCommon);
    },
  );
  it('enforces uniqueness for new codes, allows multiple NULLs and retains FK enforcement', async () => {
    await db.talhao.create({
      data: {
        id: 880401,
        propriedade_id: 880151,
        nome: 'CI new coded',
        codigo: 'CI-UPGRADED-UNIQUE',
        area: 1,
        status: 'ativo',
      },
    });
    await expect(
      db.talhao.create({
        data: {
          id: 880402,
          propriedade_id: 880151,
          nome: 'CI duplicate code',
          codigo: 'CI-UPGRADED-UNIQUE',
          area: 1,
          status: 'ativo',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(
      await db.talhao.count({ where: { codigo: 'CI-UPGRADED-UNIQUE' } }),
    ).toBe(1);
    await db.talhao.createMany({
      data: [880403, 880404].map((id) => ({
        id,
        propriedade_id: 880151,
        nome: `CI new NULL ${id}`,
        codigo: null,
        area: 1,
        status: 'ativo',
      })),
    });
    expect(await db.talhao.count({ where: { codigo: null } })).toBe(4);
    await expect(
      db.talhao.create({
        data: {
          id: 880405,
          propriedade_id: 999999,
          nome: 'CI orphan',
          area: 1,
          status: 'ativo',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
    expect(await db.talhao.count({ where: { id: 880405 } })).toBe(0);
  });
});
