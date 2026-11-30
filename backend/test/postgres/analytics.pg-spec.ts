import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { analyticsJson, PredicoesService } from '../../src/predicoes/predicoes.service.js';
import { DashboardService } from '../../src/dashboard/dashboard.service.js';
import { validationDatabaseUrl } from './connection.js';

type Row = Record<string, unknown>;
const rows = (value: unknown): Row[] => {
  expect(Array.isArray(value)).toBe(true);
  return value as Row[];
};
const codes = (value: unknown) => rows(value).map((row) => row.talhao_codigo);
const allCodes = ['CI-A', 'CI-B', 'CI-C', 'CI-LEGACY', 'CI-REMOTE'];
const tables = ['indicadores_talhao', 'modelo_fatores', 'modelo_metadados', 'predicoes_talhao',
  'predicoes_vigor_curva', 'risco_climatico_fazenda', 'risco_climatico_talhao', 'vigor_medido'];

let prisma: PrismaService | undefined;
let predictions: PredicoesService;
let dashboard: DashboardService;

beforeAll(async () => {
  // This check also runs in the config, before loading test modules. No mocks,
  // dotenv, migration runner, import CLI or production datasource is used here.
  process.env.DATABASE_URL = validationDatabaseUrl();
  prisma = new PrismaService();
  try { await prisma.$connect(); }
  catch { throw new Error('Disposable PostgreSQL connection failed; connection details omitted'); }
  const [identity] = await prisma.$queryRaw<{ database: string; username: string; version: number }[]>`
    SELECT current_database()::text AS database, current_user::text AS username,
           current_setting('server_version_num')::int AS version`;
  assert(identity.database === 'sivale_validation' && identity.username === 'sivale_ci', 'Unexpected database identity');
  assert(identity.version >= 180000 && identity.version < 190000, 'PostgreSQL 18 required');
  const [state] = await prisma.$queryRaw<{ populated: bigint; analytics_exists: boolean }[]>`
    SELECT (SELECT count(*) FROM public."Empresa") +
           (SELECT count(*) FROM public."Propriedade") +
           (SELECT count(*) FROM public."Cultura") +
           (SELECT count(*) FROM public."Talhao") +
           (SELECT count(*) FROM public."Usuario") AS populated,
           EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'analytics') AS analytics_exists`;
  assert(state.populated === 0n && !state.analytics_exists, 'Fixtures require a fresh migrated disposable database; existing data will not be removed');
  const migrations = await prisma.$queryRaw<{ migration_name: string; complete: boolean }[]>`
    SELECT migration_name, finished_at IS NOT NULL AND rolled_back_at IS NULL AS complete
    FROM public._prisma_migrations ORDER BY migration_name`;
  assert.deepEqual(migrations.map((row) => row.migration_name), [
    '20261011224616_init', '20261012150000_add_reading_pressure', '20261013111500_add_talhao_poligono',
    '20261127120000_add_official_user_roles', '20261128010000_add_talhao_codigo',
  ], 'Expected all five migrations before fixtures');
  assert(migrations.every((row) => row.complete), 'Incomplete migrations');

  const fixture = readFileSync(new URL('./fixtures/analytics.sql', import.meta.url), 'utf8');
  for (const statement of fixture.split(/^-- statement-breakpoint\s*$/m)) {
    // Trusted, versioned SQL only; never accepts input or interpolates identifiers.
    if (statement.trim()) await prisma.$executeRawUnsafe(statement);
  }
  predictions = new PredicoesService(prisma);
  dashboard = new DashboardService(prisma);
});

afterAll(async () => { await prisma?.$disconnect(); });

describe('Analytics: real PostgreSQL schema and driver types', () => {
  it('creates exactly the eight inventoried tables with their temporal/numeric distinctions', async () => {
    const found = await prisma!.$queryRaw<{ table_name: string }[]>`
      SELECT table_name::text AS table_name FROM information_schema.tables
      WHERE table_schema = 'analytics' ORDER BY table_name`;
    expect(found.map((row) => row.table_name)).toEqual(tables);
    const columns = await prisma!.$queryRaw<{ table_name: string; column_name: string; data_type: string }[]>`
      SELECT table_name::text AS table_name, column_name::text AS column_name, data_type::text AS data_type
      FROM information_schema.columns
      WHERE table_schema = 'analytics'`;
    for (const [table_name, column_name, data_type] of [
      ['predicoes_talhao', 'fazenda_id', 'bigint'],
      ['predicoes_talhao', 'gerado_em', 'text'],
      ['predicoes_talhao', 'colheita_inicio', 'date'],
      ['modelo_metadados', 'treinado_em', 'text'],
      ['modelo_metadados', 'n_sensores', 'bigint'],
      ['risco_climatico_talhao', 'fazenda_id', 'integer'],
      ['risco_climatico_talhao', 'gerado_em', 'timestamp with time zone'],
      ['indicadores_talhao', 'atualizado_em', 'timestamp with time zone'],
      ['indicadores_talhao', 'indice_condicoes_adequadas_7d', 'double precision'],
      ['vigor_medido', 'observado', 'boolean'],
    ]) expect(columns).toContainEqual({ table_name, column_name, data_type });
  });

  it('serializes real numeric, bigint, date and timestamptz values without inventing null/zero/false', async () => {
    const result = await prisma!.$queryRaw`
      SELECT 0.25::numeric AS weight, 9007199254740993::bigint AS large,
             3::bigint AS small, 0::double precision AS zero, NULL::double precision AS missing,
             false AS observado, DATE '2026-12-01' AS data,
             TIMESTAMPTZ '2026-11-27T06:00:00.123-03:00' AS gerado_em`;
    expect(analyticsJson(result)).toEqual([{
      weight: 0.25, large: '9007199254740993', small: 3, zero: 0, missing: null,
      observado: false, data: '2026-12-01', gerado_em: '2026-11-27T09:00:00.123Z',
    }]);
  });
});

describe('PredicoesService against real PostgreSQL', () => {
  it('global scope reads published codes even without a local plot', async () => {
    expect(codes(await predictions.talhoes(null))).toEqual(allCodes);
  });

  it.each(['talhoes', 'janelas'] as const)('%s intersects normalized filters with property ownership using Talhao.codigo', async (method) => {
    expect(codes(await predictions[method]([101]))).toEqual(['CI-A', 'CI-B']);
    expect(codes(await predictions[method]([101], ' ci-a,CI-A, ci-c '))).toEqual(['CI-A']);
    expect(await predictions[method]([101], 'CI-C,CI-LEGACY,CI-REMOTE')).toEqual([]);
    expect(codes(await predictions[method]([202]))).toEqual(['CI-C']);
    expect(codes(await predictions[method](null, ' ci-c,ci-a '))).toEqual(['CI-A', 'CI-C']);
  });

  it('preserves numeric zero, nullable predictions and text generation timestamps', async () => {
    const result = rows(await predictions.talhoes([101]));
    expect(result[0]).toMatchObject({ produtividade_prevista: 20.5, produtividade_p05: null,
      variacao_safra_anterior_pct: 0, colheita_inicio: '2026-12-01', colheita_fim: '2026-12-10',
      confianca_colheita_pct: 80.25, gerado_em: '2026-11-27T09:00:00.123Z' });
    expect(result[1]).toMatchObject({ produtividade_prevista: null, gerado_em: null, colheita_inicio: null });
  });

  it('returns window aliases and calendar dates, preserving nulls', async () => {
    const result = rows(await predictions.janelas([101]));
    expect(result[0]).toMatchObject({ colheita_inicio: '2026-12-01', exportacao_inicio: '2026-12-02',
      exportacao_fim: null, destino: 'CI destination', motivo: null, confianca: 80.25 });
    expect(result[1]).toMatchObject({ destino: null, confianca: null });
  });

  it('reads both vigor series chronologically, retaining zero, false and missing forecasts', async () => {
    expect(await predictions.vigor('CI-A', [101])).toEqual({
      medido: [{ data: '2026-11-19', vigor: 0.59, observado: true }, { data: '2026-11-20', vigor: 0, observado: false }],
      previsto: [{ data: '2026-12-01', vigor_previsto: 0.6, vigor_p05: 0.5, vigor_p95: 0.7 },
        { data: '2026-12-02', vigor_previsto: null, vigor_p05: 0, vigor_p95: 0.66 }],
    });
    expect(await predictions.vigor('CI-B', [101])).toEqual({ medido: [], previsto: [] });
    expect(await predictions.vigor('CI-A', [101], 'CI-B')).toEqual({ medido: [], previsto: [] });
    await expect(predictions.vigor('CI-C', [101])).rejects.toBeInstanceOf(NotFoundException);
    await expect(predictions.vigor('CI-LEGACY', [101])).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns the top five factors and preserves large model counts as strings', async () => {
    expect(await predictions.fatores()).toEqual([
      { fator: 'F1', peso_pct: 40.5 }, { fator: 'F2', peso_pct: 20 }, { fator: 'F3', peso_pct: 15 },
      { fator: 'F4', peso_pct: 10 }, { fator: 'F5', peso_pct: 8 },
    ]);
    expect(await predictions.modelo()).toEqual({ n_safras: 120, n_sensores: '9007199254740993', treinado_em: '2026-11-27T09:00:00.123Z' });
  });

  it('aggregates risk only from authorized plots, even when an unauthorized plot shares fazenda_id', async () => {
    const result = await predictions.risco([101]) as { fazendas: Row[]; talhoes: Row[] };
    expect(result.fazendas).toEqual([{ fazenda_id: 7, nivel: 'Moderado', talhoes_em_risco: 'CI-A',
      resumo: null, gerado_em: '2026-11-27T09:00:00.999Z' }]);
    expect(result.talhoes).toHaveLength(1);
    expect(result.talhoes[0]).toMatchObject({ talhao_codigo: 'CI-A', dias_calor: 2, dias_frio: 0,
      chuva_7d_mm: 0, motivo: null, gerado_em: '2026-11-27T09:00:00.123Z' });
    const filtered = await predictions.risco([101], 'CI-B,CI-C') as { fazendas: Row[]; talhoes: Row[] };
    expect(filtered.fazendas[0]).toMatchObject({ nivel: 'Baixo', talhoes_em_risco: '', resumo: null });
    expect(filtered.talhoes).toEqual([]);
    const global = await predictions.risco(null) as { fazendas: Row[]; talhoes: Row[] };
    expect(global.fazendas[0]).toMatchObject({ nivel: 'Alto', talhoes_em_risco: 'CI-A, CI-C' });
  });

  it('empty/missing scopes and unknown codes never broaden access', async () => {
    expect(await predictions.talhoes()).toEqual([]);
    expect(await predictions.janelas([999])).toEqual([]);
    expect(await predictions.risco([])).toEqual({ fazendas: [], talhoes: [] });
    expect(await predictions.talhoes(null, 'CI-UNKNOWN')).toEqual([]);
    await expect(predictions.talhoes(null, 'CI-A,,CI-C')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('DashboardService.indicadores against real PostgreSQL', () => {
  it('global scope reads the published snapshot; local scope resolves only persisted codes', async () => {
    expect(codes(await dashboard.indicadores({}, null))).toEqual(allCodes);
    expect(codes(await dashboard.indicadores({}, [101]))).toEqual(['CI-A', 'CI-B']);
    expect(codes(await dashboard.indicadores({}, [202]))).toEqual(['CI-C']);
    expect(await dashboard.indicadores({ talhoes: 'CI-C,CI-LEGACY,CI-REMOTE' }, [101])).toEqual([]);
  });

  it('intersects plot, property, crop and code filters, including filters used by global administrators', async () => {
    expect(codes(await dashboard.indicadores({ talhoes: ' ci-a,ci-a,ci-c ' }, [101]))).toEqual(['CI-A']);
    expect(await dashboard.indicadores({ propriedade_id: 202 }, [101])).toEqual([]);
    expect(codes(await dashboard.indicadores({ talhao_id: 1001 }, null))).toEqual(['CI-A']);
    expect(codes(await dashboard.indicadores({ propriedade_id: 101, cultura_id: 302 }, null))).toEqual(['CI-B']);
    expect(codes(await dashboard.indicadores({ cultura_id: 301 }, [101]))).toEqual(['CI-A']);
    expect(await dashboard.indicadores({ talhao_id: 1003 }, null)).toEqual([]);
    expect(await dashboard.indicadores({ talhoes: 'CI-C', propriedade_id: 101 }, null)).toEqual([]);
  });

  it('preserves calendar dates, UTC milliseconds, floats, nulls and safe/unsafe bigint counts', async () => {
    const result = rows(await dashboard.indicadores({}, [101]));
    expect(result[0]).toMatchObject({ fazenda_id: 7, previsao_colheita_cadastro: '2026-12-10',
      data_plantio: '2026-07-12', atualizado_em: '2026-11-27T09:00:00.123Z',
      indice_condicoes_adequadas_7d: 80.5, horas_temp_fora_faixa_7d: '9007199254740993',
      horas_umid_fora_faixa_7d: 0, umidade_solo_7d: 0, evolucao_condicoes_pp: -2.5,
      dias_desde_plantio: 138, dias_ate_colheita_cadastro: 13 });
    expect(result[1]).toMatchObject({ previsao_colheita_cadastro: null, data_plantio: null,
      atualizado_em: null, indice_condicoes_adequadas_7d: null, horas_temp_fora_faixa_7d: null });
  });

  it('missing scopes and unmatched filters return an empty list', async () => {
    expect(await dashboard.indicadores({})).toEqual([]);
    expect(await dashboard.indicadores({}, [999])).toEqual([]);
    expect(await dashboard.indicadores({ talhoes: 'CI-UNKNOWN' }, null)).toEqual([]);
    await expect(dashboard.indicadores({ talhoes: 'CI-A,,CI-C' }, null)).rejects.toBeInstanceOf(BadRequestException);
  });
});
