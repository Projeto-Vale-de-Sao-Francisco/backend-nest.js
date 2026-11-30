import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuthModule } from '../../src/auth/auth.module.js';
import {
  Prisma,
  type PrismaClient,
} from '../../src/generated/prisma/client.js';
import { MercadoAnalyticsController } from '../../src/mercado/mercado-analytics.controller.js';
import { MercadoAnalyticsService } from '../../src/mercado/mercado-analytics.service.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { OwnershipDatabase } from './ownership-database.js';

type Row = Record<string, unknown>;
type Envelope = { origem: Row; unidades: Row; dados: Row[] };
const tables = [
  'mercado_serie',
  'mercado_referencias',
  'mercado_previsao',
  'mercado_modelo_metadados',
] as const;
const routes = [
  '/mercado/analytics/serie',
  '/mercado/referencias',
  '/mercado/previsao',
  '/mercado/modelo',
];
const db = new OwnershipDatabase('sivale-market-real');
let app: INestApplication | undefined;
let jwt: JwtService;
let ownsSchema = false;
let ownsPublic = false;
const ownedTables: string[] = [];
const observed: { sql: string; values: unknown[] }[] = [];
const userIds = [980001, 980002, 980003, 980004, 980005];
const cultureId = 980701;
const priceId = 980702;
const praca = encodeURIComponent('CI praça A');

function sqlArgument(value: unknown): Prisma.Sql | null {
  if (
    value &&
    typeof value === 'object' &&
    'sql' in value &&
    'values' in value &&
    typeof value.sql === 'string' &&
    Array.isArray(value.values)
  )
    return value as Prisma.Sql;
  if (Array.isArray(value))
    for (const item of value) {
      const sql = sqlArgument(item);
      if (sql) return sql;
    }
  return null;
}
// Observe the actual parameters and then execute the ORIGINAL Prisma query.
// Neither rows nor PostgreSQL errors are fabricated or replaced.
const instrumented = db.$extends({
  query: {
    async $queryRaw({ args, query }) {
      const sql = sqlArgument(args);
      if (sql && /FROM analytics\.mercado_/.test(sql.sql))
        observed.push({ sql: sql.sql, values: [...sql.values] });
      return query(args);
    },
  },
});

function body(response: { body: unknown }): Envelope {
  assert(
    response.body &&
      typeof response.body === 'object' &&
      'dados' in response.body &&
      Array.isArray(response.body.dados),
  );
  return response.body as Envelope;
}
function get(path: string, userId: number | null = userIds[0]) {
  assert(app);
  const call = request(app.getHttpServer()).get(path);
  return userId === null
    ? call
    : call.set(
        'Authorization',
        `Bearer ${jwt.sign({ sub: userId, tokenVersion: 0 })}`,
      );
}
async function publicState() {
  return {
    users: await db.usuario.findMany({ orderBy: { id: 'asc' } }),
    cultures: await db.cultura.findMany({ orderBy: { id: 'asc' } }),
    prices: await db.valor_Mercado.findMany({ orderBy: { id: 'asc' } }),
  };
}
async function unrelatedAnalytics() {
  const names = await db.$queryRaw<{ name: string }[]>`
    SELECT table_name::text AS name FROM information_schema.tables
    WHERE table_schema = 'analytics' AND table_type = 'BASE TABLE' ORDER BY table_name`;
  const result: { name: string; rows: unknown }[] = [];
  for (const { name } of names) {
    if (tables.some((table) => table === name)) continue;
    assert(/^[a-z_]+$/.test(name));
    result.push({
      name,
      rows: await db.$queryRawUnsafe(
        `SELECT row_to_json(t)::text AS row FROM analytics."${name}" t ORDER BY row_to_json(t)::text`,
      ),
    });
  }
  return result;
}
let originalPublic: Awaited<ReturnType<typeof publicState>>;
let originalAnalytics: Awaited<ReturnType<typeof unrelatedAnalytics>>;

beforeAll(async () => {
  await db.verifyIdentity();
  const existing = await db.$queryRaw<{ name: string }[]>`
    SELECT table_name::text AS name FROM information_schema.tables
    WHERE table_schema = 'analytics' AND table_name IN (${Prisma.join(tables)})`;
  assert(
    existing.length === 0,
    'Refusing to overwrite existing market analytics tables',
  );
  assert((await db.usuario.count({ where: { id: { in: userIds } } })) === 0);
  assert((await db.cultura.count({ where: { id: cultureId } })) === 0);
  assert((await db.valor_Mercado.count({ where: { id: priceId } })) === 0);
  const migrations = await db.$queryRaw<{ total: bigint; complete: bigint }[]>`
    SELECT count(*) AS total, count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS complete
    FROM public._prisma_migrations`;
  assert(migrations[0].total === 5n && migrations[0].complete === 5n);
  originalPublic = await publicState();
  originalAnalytics = await unrelatedAnalytics();
  const [schema] = await db.$queryRaw<{ present: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'analytics') AS present`;
  if (!schema.present) {
    await db.$executeRaw`CREATE SCHEMA analytics`;
    ownsSchema = true;
  }
  const fixture = readFileSync(
    new URL('./fixtures/market-analytics.sql', import.meta.url),
    'utf8',
  );
  for (const statement of fixture.split(/^-- statement-breakpoint\s*$/m)) {
    if (!statement.trim()) continue;
    await db.$executeRawUnsafe(statement);
    const created = /CREATE TABLE analytics\.(mercado_[a-z_]+)/.exec(statement);
    if (created) ownedTables.push(created[1]);
  }
  ownsPublic = true;
  await db.usuario.createMany({
    data: (
      ['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM'] as const
    ).map((tipo, i) => ({
      id: userIds[i],
      nome: `CI market user ${i}`,
      cpf: `CI-MARKET-NOT-A-CPF-${i}`,
      email: `market-${i}@ci.invalid`,
      telefone: 'CI synthetic',
      senha: 'CI not a login hash',
      tipo,
      vinculo: 'CI',
      status: 'ATIVO',
    })),
  });
  await db.cultura.create({
    data: { id: cultureId, nome: 'CI operational sentinel' },
  });
  await db.valor_Mercado.create({
    data: {
      id: priceId,
      cultura_id: cultureId,
      data_referencia: new Date('2040-01-01Z'),
      mercado_destino: 'CI operational',
      pais_destino: 'CI synthetic',
      preco: new Prisma.Decimal('12.345'),
      moeda: 'BRL',
      unidade_medida: 'kg',
    },
  });
  const secret = randomBytes(32).toString('hex');
  const module = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        ignoreEnvFile: true,
        isGlobal: true,
        load: [() => ({ JWT_SECRET: secret })],
      }),
      PrismaModule,
      AuthModule,
    ],
    controllers: [MercadoAnalyticsController],
    providers: [MercadoAnalyticsService],
  })
    .overrideProvider(PrismaService)
    .useValue(instrumented as unknown as PrismaClient)
    .compile();
  app = module.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  await app.init();
  jwt = app.get(JwtService);
});
beforeEach(() => {
  observed.length = 0;
});
afterAll(async () => {
  try {
    await app?.close();
    // app.close may disconnect the real provider; Prisma reconnects for cleanup.
    if (ownsPublic) {
      await db.valor_Mercado.deleteMany({
        where: { id: priceId, cultura_id: cultureId },
      });
      await db.cultura.deleteMany({ where: { id: cultureId } });
      await db.usuario.deleteMany({ where: { id: { in: userIds } } });
      expect(await publicState()).toEqual(originalPublic);
    }
    for (const table of ownedTables.toReversed()) {
      assert(tables.some((name) => name === table));
      await db.$executeRawUnsafe(`DROP TABLE analytics."${table}"`);
    }
    if (originalAnalytics)
      expect(await unrelatedAnalytics()).toEqual(originalAnalytics);
    if (ownsSchema) await db.$executeRaw`DROP SCHEMA analytics`;
  } finally {
    await db.$disconnect();
  }
});

describe('Market analytics HTTP with real JWT, Prisma and PostgreSQL', () => {
  it('matches the documented PostgreSQL types, including bigint, date, text and doubles', async () => {
    const columns = await db.$queryRaw<
      { table_name: string; column_name: string; data_type: string }[]
    >`
      SELECT table_name::text, column_name::text, data_type::text FROM information_schema.columns
      WHERE table_schema = 'analytics' AND table_name IN (${Prisma.join(tables)})`;
    for (const [table_name, column_name, data_type] of [
      ['mercado_serie', 'data', 'date'],
      ['mercado_serie', 'preco_brl_kg', 'double precision'],
      ['mercado_referencias', 'origem_preco', 'text'],
      ['mercado_referencias', 'frete_brl_kg', 'double precision'],
      ['mercado_previsao', 'horizonte_dias', 'bigint'],
      ['mercado_previsao', 'data_base', 'date'],
      ['mercado_previsao', 'data_alvo', 'date'],
      ['mercado_previsao', 'gerado_em', 'text'],
      ['mercado_modelo_metadados', 'n_treino', 'bigint'],
      ['mercado_modelo_metadados', 'mape', 'double precision'],
      ['mercado_modelo_metadados', 'treinado_em', 'text'],
    ])
      expect(columns).toContainEqual({ table_name, column_name, data_type });
    const raw = await db.$queryRaw<
      {
        horizonte_dias: bigint;
        data_base: Date;
        gerado_em: string;
        preco_p05: number;
        preco_p95: null;
      }[]
    >`
      SELECT horizonte_dias, data_base, gerado_em, preco_p05, preco_p95 FROM analytics.mercado_previsao
      WHERE cultura = 'Manga' AND praca = 'CI praça A' ORDER BY horizonte_dias`;
    expect(typeof raw[0].horizonte_dias).toBe('bigint');
    expect(raw[0].data_base).toBeInstanceOf(Date);
    expect(raw[0]).toMatchObject({
      preco_p05: 0,
      preco_p95: null,
      gerado_em: '2040-01-01T08:00:00.123Z',
    });
  });

  it.each(userIds.slice(0, 4))(
    'official user %s reads all four endpoints globally',
    async (id) => {
      for (let i = 0; i < routes.length; i++) {
        const response = body(await get(routes[i], id).expect(200));
        expect(response.origem).toMatchObject({
          tabela: `analytics.${tables[i]}`,
          precos_simulados: true,
        });
        expect(response.unidades).toMatchObject({
          precos: 'BRL/kg',
          variacoes: '%',
        });
      }
      expect(observed).toHaveLength(4);
      for (const sql of observed)
        expect(sql.sql).not.toMatch(/SELECT\s+\*|frete|liquido|Valor_Mercado/i);
    },
  );
  it.each(routes)(
    '%s enforces real JWT and classification before querying analytics',
    async (route) => {
      await get(route, null).expect(401);
      await get(route, userIds[4]).expect(403);
      expect(observed).toEqual([]);
    },
  );

  it('filters series by culture, exact square/alias and inclusive calendar dates while preserving origin/null/zero', async () => {
    const response = body(
      await get(
        `/mercado/analytics/serie?cultura=Manga&praca=${praca}&data_inicio=2040-01-01&data_fim=2040-01-03`,
      ).expect(200),
    );
    expect(response.dados).toEqual([
      {
        cultura: 'Manga',
        praca: 'CI praça A',
        data: '2040-01-01',
        preco_brl_kg: 0,
        origem_preco: 'simulado',
      },
      {
        cultura: 'Manga',
        praca: 'CI praça A',
        data: '2040-01-02',
        preco_brl_kg: null,
        origem_preco: 'simulado_ancorado_comexstat',
      },
      {
        cultura: 'Manga',
        praca: 'CI praça A',
        data: '2040-01-03',
        preco_brl_kg: 2.5,
        origem_preco: null,
      },
    ]);
    expect(
      body(
        await get(
          `/mercado/analytics/serie?cultura=Uva&destino=${praca}&data_inicio=2040-01-02&data_fim=2040-01-02`,
        ).expect(200),
      ).dados,
    ).toEqual([
      {
        cultura: 'Uva',
        praca: 'CI praça A',
        data: '2040-01-02',
        preco_brl_kg: 9,
        origem_preco: 'simulado',
      },
    ]);
  });
  it.each([
    ['30d', [29, 0]],
    ['90d', [89, 30, 29, 0]],
    ['12m', [364, 90, 89, 30, 29, 0]],
  ] as const)(
    'period %s uses database Brasília dates and excludes the exact lower boundary',
    async (periodo, expected) => {
      const response = body(
        await get(
          `/mercado/analytics/serie?cultura=Manga&praca=${encodeURIComponent('CI período')}&periodo=${periodo}`,
        ).expect(200),
      );
      expect(response.dados.map((row) => row.preco_brl_kg)).toEqual(expected);
    },
  );
  it('default series period is 90 days and explicit date range returns no synthetic fallback when unmatched', async () => {
    const base = `/mercado/analytics/serie?cultura=Manga&praca=${encodeURIComponent('CI período')}`;
    expect(
      body(await get(base).expect(200)).dados.map((row) => row.preco_brl_kg),
    ).toEqual([89, 30, 29, 0]);
    expect(
      body(
        await get(`${base}&data_inicio=1900-01-01&data_fim=1900-01-02`).expect(
          200,
        ),
      ).dados,
    ).toEqual([]);
  });
  it('explicit period and inclusive dates intersect rather than expanding the selected series', async () => {
    const [today] = await db.$queryRaw<{ start: string; end: string }[]>`
      SELECT ((CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date-30)::text AS start,
             ((CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date-29)::text AS end`;
    const response = body(
      await get(
        `/mercado/analytics/serie?cultura=Manga&praca=${encodeURIComponent('CI período')}&periodo=30d&data_inicio=${today.start}&data_fim=${today.end}`,
      ).expect(200),
    );
    expect(response.dados.map((row) => row.preco_brl_kg)).toEqual([29]);
  });
  it('references filter date/culture/square and exclude actual fixture logistics columns', async () => {
    const response = body(
      await get(
        `/mercado/referencias?cultura=Manga&praca=${praca}&data_inicio=2040-01-02&data_fim=2040-01-02`,
      ).expect(200),
    );
    expect(response.dados).toEqual([
      {
        cultura: 'Manga',
        praca: 'CI praça A',
        data: '2040-01-02',
        preco_atual: 0,
        variacao_30d_pct: 0,
        variacao_90d_pct: null,
        minima_90d: 0,
        maxima_90d: 4,
        preco_previsto_30d: 0,
        origem_preco: 'simulado_ancorado_comexstat',
      },
    ]);
    expect(JSON.stringify(response)).not.toMatch(/frete|liquido|melhor_/i);
    const other = body(
      await get(`/mercado/referencias?cultura=Uva&destino=${praca}`).expect(
        200,
      ),
    );
    expect(other.dados[0]).toMatchObject({
      preco_atual: null,
      origem_preco: null,
      variacao_90d_pct: 0,
    });
  });
  it.each([7, 14, 30])(
    'forecast horizon %s preserves intervals, bigint conversion, reference dates and zero variation',
    async (horizon) => {
      const response = body(
        await get(
          `/mercado/previsao?cultura=Manga&destino=${praca}&horizonte_dias=${horizon}`,
        ).expect(200),
      );
      expect(response.dados).toHaveLength(1);
      expect(response.dados[0]).toMatchObject({
        cultura: 'Manga',
        praca: 'CI praça A',
        horizonte_dias: horizon,
        data_base: '2040-01-01',
        preco_atual: 0,
        preco_previsto: horizon,
        preco_p05: 0,
        preco_p95: null,
        variacao_prevista_pct: 0,
        modelo_run_id: 'ci-forecast-run',
        gerado_em: '2040-01-01T08:00:00.123Z',
      });
      expect(response.dados[0]).not.toHaveProperty('origem_preco');
    },
  );
  it('forecast date filters apply to data_alvo, not data_base, and omitted horizon returns all three', async () => {
    const base = `/mercado/previsao?cultura=Manga&praca=${praca}`;
    expect(
      body(await get(base).expect(200)).dados.map((row) => row.horizonte_dias),
    ).toEqual([7, 14, 30]);
    expect(
      body(
        await get(`${base}&data_inicio=2040-01-15&data_fim=2040-01-15`).expect(
          200,
        ),
      ).dados.map((row) => row.horizonte_dias),
    ).toEqual([14]);
    const interval = body(
      await get(`/mercado/previsao?cultura=Uva&praca=${praca}`).expect(200),
    );
    expect(interval.dados[0]).toMatchObject({
      preco_p05: 8,
      preco_p95: 11,
      variacao_prevista_pct: -10,
    });
    expect(
      body(await get('/mercado/modelo').expect(200)).dados.map(
        (row) => row.horizonte_dias,
      ),
    ).toEqual([7, 14, 30]);
  });
  it.each([7, 14, 30])(
    'metadata horizon %s preserves null metrics, proportions, counts and text timestamps',
    async (horizon) => {
      const response = body(
        await get(`/mercado/modelo?horizonte_dias=${horizon}`).expect(200),
      );
      expect(response.dados).toEqual([
        {
          modelo: 'ci-market-model',
          horizonte_dias: horizon,
          mape: 0,
          mape_ingenuo: null,
          mape_sazonal: 9.5,
          mae_brl: 0,
          mae_brl_ingenuo: null,
          acerto_direcao: 0,
          cobertura_90: 0.9,
          n_treino: '9007199254740993',
          n_teste: 0,
          mlflow_run_id: 'ci-model-run',
          treinado_em: '2040-01-01T07:00:00.123Z',
        },
      ]);
    },
  );
  it.each([
    '/mercado/previsao?horizonte_dias=8',
    '/mercado/modelo?horizonte_dias=0',
    '/mercado/modelo?horizonte_dias=7&horizonte_dias=14',
    '/mercado/modelo?cultura=Manga',
    '/mercado/referencias?praca=A&destino=B',
    '/mercado/referencias?data_inicio=2040-02-30',
    '/mercado/analytics/serie?periodo=7d',
    '/mercado/previsao?frete=1',
  ])('invalid filters are rejected before SQL: %s', async (path) => {
    await get(path).expect(400);
    expect(observed).toEqual([]);
  });
  it('executes parameterized SQL, keeps malicious square text as a bound value and never queries operational prices', async () => {
    const malicious = "CI'); DROP TABLE analytics.mercado_serie; --";
    expect(
      body(
        await get(
          `/mercado/referencias?cultura=Manga&praca=${encodeURIComponent(malicious)}`,
        ).expect(200),
      ).dados,
    ).toEqual([]);
    expect(observed).toHaveLength(1);
    expect(observed[0].values).toEqual(['Manga', malicious]);
    expect(observed[0].sql).not.toContain(malicious);
    expect(observed[0].sql).not.toMatch(
      /SELECT\s+\*|frete|liquido|Valor_Mercado/i,
    );
    expect(
      await db.valor_Mercado.findUniqueOrThrow({ where: { id: priceId } }),
    ).toMatchObject({ preco: new Prisma.Decimal('12.345') });
  });
  it.each(tables.map((table, index) => ({ table, route: routes[index] })))(
    '$table unavailable returns 503 without fake fallback or raw driver details',
    async ({ table, route }) => {
      await db.$executeRawUnsafe(
        `ALTER TABLE analytics."${table}" RENAME TO "${table}_ci_unavailable"`,
      );
      try {
        const response = await get(route).expect(503);
        expect(response.body).toMatchObject({
          statusCode: 503,
          message: 'Dados analíticos de mercado indisponíveis no momento',
        });
        expect(response.body).not.toHaveProperty('dados');
        expect(JSON.stringify(response.body)).not.toMatch(
          /42P01|SELECT|127\.0\.0\.1/,
        );
      } finally {
        await db.$executeRawUnsafe(
          `ALTER TABLE analytics."${table}_ci_unavailable" RENAME TO "${table}"`,
        );
      }
      await get(route).expect(200);
    },
  );
});
