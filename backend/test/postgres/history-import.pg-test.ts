import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import {
  Prisma,
  type PrismaClient,
} from '../../src/generated/prisma/client.js';
import {
  HISTORY_CONFIRMATION,
  importHistory,
  parseHistory,
  type HistoryConfig,
  type HistorySource,
} from '../../src/tools/data-platform/history.js';
import type { Manifest } from '../../src/tools/data-platform/importer.js';
import {
  CatalogDatabase,
  contendOnCatalog,
  sequenceState,
} from './catalog-import-database.js';
import { syntheticCatalog } from './fixtures/catalog-import.js';

// Synthetic data only, no official CSV or sources. The existing URL guard permits
// exclusively the opted-in localhost sivale_validation database and explicit port.
const label = `sivale-history-${randomUUID()}`;
const a = new CatalogDatabase(`${label}-a`),
  b = new CatalogDatabase(`${label}-b`);
const gate = new CatalogDatabase(`${label}-gate`),
  observer = new CatalogDatabase(`${label}-observer`);
const clients = [a, b, gate, observer];
const sources = syntheticCatalog().sources;
const companyId = 990003;
const header =
  'sensor_codigo,talhao_codigo,tipo,data_hora,temperatura,umidade,umidade_solo,luminosidade,precipitacao';
let ownsFixtures = false;
let manifest: Manifest;
let source: HistorySource;
let originalAlerts: Awaited<ReturnType<typeof observer.alerta.findMany>>;
let originalAssets: unknown;
let sensorIds: number[] = [];

function parse(lines: string[]) {
  const bytes = Buffer.from([header, ...lines].join('\n'));
  return parseHistory(bytes, createHash('sha256').update(bytes).digest('hex'));
}
function line(sensorIndex: number, timestamp: string, values: string) {
  const s = sources.sensores[sensorIndex];
  return `${s.codigo},${s.talhao_codigo},${s.tipo},${timestamp},${values}`;
}
const cfg = (s = source, apply = false): HistoryConfig => ({
  version: 1,
  demonstrativo: true,
  autorizarEscrita: apply,
  sha256Esperado: s.sha256,
  procedenciaConfirmada: true,
  politicaNulos: 'separar',
  tamanhoLote: 2,
  espacoLivreConfirmadoBytes: 1024 * 1024 * 1024,
});
const run = (
  db: Pick<PrismaClient, '$transaction'> = a,
  apply = false,
  s = source,
  config = cfg(s, apply),
) =>
  importHistory(db, s, sources, manifest, config, {
    apply,
    confirmation: HISTORY_CONFIRMATION,
  });
async function assets() {
  return {
    properties: await observer.propriedade.findMany({
      where: { empresa_id: companyId },
      orderBy: { id: 'asc' },
    }),
    plots: await observer.talhao.findMany({
      where: { propriedade: { empresa_id: companyId } },
      orderBy: { id: 'asc' },
    }),
    devices: await observer.dispositivo.findMany({
      where: { talhao: { propriedade: { empresa_id: companyId } } },
      orderBy: { id: 'asc' },
    }),
    sensors: await observer.sensor.findMany({
      where: { id: { in: sensorIds } },
      orderBy: { id: 'asc' },
    }),
  };
}
async function cleanup() {
  if (!ownsFixtures) return;
  const medicao = {
    sensor: {
      dispositivo: { talhao: { propriedade: { empresa_id: companyId } } },
    },
  };
  await observer.alerta.deleteMany({ where: { medicao } });
  await observer.medicao.deleteMany({ where: medicao });
  await observer.sensor.deleteMany({
    where: {
      dispositivo: { talhao: { propriedade: { empresa_id: companyId } } },
    },
  });
  await observer.dispositivo.deleteMany({
    where: { talhao: { propriedade: { empresa_id: companyId } } },
  });
  await observer.talhao.deleteMany({
    where: { propriedade: { empresa_id: companyId } },
  });
  await observer.propriedade.deleteMany({ where: { empresa_id: companyId } });
  await observer.empresa.deleteMany({ where: { id: companyId } });
}

beforeAll(async () => {
  const pids = await Promise.all(clients.map((c) => c.verifyIdentity()));
  expect(new Set(pids).size).toBe(4);
  // Never clear a preexisting catalog; dedicated freshly provisioned test DB only.
  expect(await observer.empresa.count()).toBe(0);
  expect(await observer.usuario.count()).toBe(0);
  expect(await observer.medicao.count()).toBe(0);
  expect(
    await observer.$queryRaw<
      { count: bigint }[]
    >`SELECT count(*) FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
  ).toEqual([{ count: 5n }]);
  ownsFixtures = true;
});
beforeEach(async () => {
  assert(ownsFixtures);
  await cleanup();
  await observer.empresa.create({
    data: {
      id: companyId,
      razao_social: 'CI history synthetic company',
      cpf_cnpj: 'CI-HISTORY-NOT-A-DOCUMENT',
      tipo: 'CI synthetic',
      status: 'ativo',
    },
  });
  const farms: Manifest['fazendas'] = [];
  for (const farm of sources.fazendas) {
    const p = await observer.propriedade.create({
      data: {
        empresa_id: companyId,
        nome: farm.nome,
        municipio: farm.municipio,
        estado: farm.uf,
        area_total: farm.area_total_ha,
        status: 'ativo',
      },
    });
    farms.push({
      fazendaId: farm.id,
      propriedadeId: p.id,
      empresaId: companyId,
      unidadeArea: 'ha',
    });
  }
  const plots = new Map<string, number>();
  for (const plot of sources.talhoes) {
    const p = await observer.talhao.create({
      data: {
        propriedade_id: farms.find((f) => f.fazendaId === plot.fazenda_id)!
          .propriedadeId,
        nome: plot.nome,
        codigo: plot.codigo,
        area: 1,
        status: 'ativo',
      },
    });
    plots.set(plot.codigo, p.id);
  }
  manifest = {
    version: 1,
    demonstrativo: true,
    sensorIdentity: 'codigo-oficial-em-Dispositivo.codigo',
    fazendas: farms,
    culturas: [],
    talhoes: sources.talhoes.map((t) => ({ codigo: t.codigo, areaHa: 1 })),
    sensores: sources.sensores.map((s) => ({
      codigo: s.codigo,
      modelo: 'CI history synthetic hardware',
      tipoSensor:
        s.tipo === 'estacao_climatica' ? 'temperatura_umidade' : 'umidade_solo',
      unidadeMedida: s.tipo === 'estacao_climatica' ? 'C,%' : '%',
      statusDispositivo: 'ativo',
      statusSensor: 'ativo',
    })),
  };
  sensorIds = [];
  for (const sensor of sources.sensores) {
    const meta = manifest.sensores.find((s) => s.codigo === sensor.codigo)!;
    const d = await observer.dispositivo.create({
      data: {
        codigo: sensor.codigo,
        talhao_id: plots.get(sensor.talhao_codigo)!,
        modelo: meta.modelo,
        status: 'ativo',
        sensores: {
          create: {
            tipo: meta.tipoSensor,
            unidade_medida: meta.unidadeMedida,
            status: 'ativo',
          },
        },
      },
      include: { sensores: true },
    });
    sensorIds.push(d.sensores[0].id);
  }
  // Existing unrelated timestamp/alert must survive every import and rollback.
  const m = await observer.medicao.create({
    data: {
      sensor_id: sensorIds[0],
      data_hora: new Date('2038-12-30T00:00:00Z'),
      temperatura: 15,
    },
  });
  await observer.alerta.create({
    data: {
      medicao_id: m.id,
      tipo: 'CI_PRESERVED',
      nivel: 'CI',
      titulo: 'CI preserved alert',
      data_hora: m.data_hora,
      status: 'ativo',
    },
  });
  originalAlerts = await observer.alerta.findMany({ orderBy: { id: 'asc' } });
  originalAssets = await assets();
  source = parse([
    line(0, '2039-01-01T00:00:00.123Z', '0,0,,0,0'),
    line(1, '2039-01-01T00:00:00Z', ',,40.25,,'),
    line(0, '2039-01-01T01:00:00Z', '31.625,55.125,,0.5,0'),
    line(1, '2039-01-01T01:00:00Z', ',,,,'),
    line(1, '2039-01-01T02:00:00Z', ',,0,,'),
  ]);
});
afterEach(async () => {
  if (!ownsFixtures) return;
  expect(await observer.alerta.findMany({ orderBy: { id: 'asc' } })).toEqual(
    originalAlerts,
  );
  expect(await assets()).toEqual(originalAssets);
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await Promise.all(clients.map((c) => c.$disconnect()));
  }
});

describe('histórico — PostgreSQL 18 real descartável', () => {
  it('dry-run não altera linhas, alertas ou sequências', async () => {
    const beforeRows = await observer.medicao.findMany({
      orderBy: { id: 'asc' },
    });
    const beforeSequences = await sequenceState(observer);
    const result = await run();
    expect(result).toMatchObject({
      modo: 'dry-run',
      pronto: true,
      aCriar: 4,
      reutilizar: 0,
      inseridos: 0,
      separados: 1,
    });
    expect(result.completamenteNulos).toHaveLength(1);
    expect(await observer.medicao.findMany({ orderBy: { id: 'asc' } })).toEqual(
      beforeRows,
    );
    expect(await sequenceState(observer)).toEqual(beforeSequences);
  });
  it('insere e preserva UTC, milissegundos, nulos, zeros e precisão float', async () => {
    expect((await run(a, true)).inseridos).toBe(4);
    const rows = await observer.medicao.findMany({
      where: { data_hora: { gte: new Date('2039-01-01T00:00:00Z') } },
      orderBy: [{ data_hora: 'asc' }, { sensor_id: 'asc' }],
    });
    const first = rows.find((r) => r.sensor_id === sensorIds[0])!;
    expect(first).toMatchObject({
      temperatura: 0,
      umidade: 0,
      umidade_solo: null,
      luminosidade: 0,
      precipitacao: 0,
      pressao: null,
    });
    expect(first.data_hora.toISOString()).toBe('2039-01-01T00:00:00.123Z');
    expect(rows.find((r) => r.temperatura === 31.625)?.umidade).toBe(55.125);
    expect(rows.find((r) => r.umidade_solo === 0)).toBeDefined();
    expect(
      rows.some(
        (r) =>
          r.sensor_id === sensorIds[1] &&
          r.data_hora.toISOString() === '2039-01-01T01:00:00.000Z',
      ),
    ).toBe(false);
  });
  it('segunda execução é idempotente, preservando os IDs existentes', async () => {
    await run(a, true);
    const before = await observer.medicao.findMany({ orderBy: { id: 'asc' } });
    expect(await run(b, true)).toMatchObject({
      aCriar: 0,
      reutilizar: 4,
      inseridos: 0,
    });
    expect(await observer.medicao.findMany({ orderBy: { id: 'asc' } })).toEqual(
      before,
    );
  });
  it('divergência preexistente bloqueia sem atualização ou inserção parcial', async () => {
    await run(a, true);
    const changed = parse([line(0, '2039-01-01T00:00:00.123Z', '1,0,,0,0')]);
    const before = await observer.medicao.findMany({ orderBy: { id: 'asc' } });
    await expect(run(b, true, changed)).rejects.toThrow('divergente');
    expect(await observer.medicao.findMany({ orderBy: { id: 'asc' } })).toEqual(
      before,
    );
  });
  it('duplicidade existente é bloqueada, sem escolher ou excluir uma linha', async () => {
    await run(a, true);
    const row = await observer.medicao.findFirstOrThrow({
      where: {
        data_hora: new Date(source.rows[0].timestamp),
        sensor_id: sensorIds[0],
      },
    });
    const { id: _id, ...data } = row;
    await observer.medicao.create({ data });
    const before = await observer.medicao.count();
    await expect(run(b, true)).rejects.toThrow('Duplicidade');
    expect(await observer.medicao.count()).toBe(before);
  });
  it('rollback integral após erro SQL real entre o primeiro e o segundo lote', async () => {
    let calls = 0,
      observedAfterFirstBatch = 0;
    const before = await observer.medicao.findMany({ orderBy: { id: 'asc' } });
    const failing = {
      $transaction: (
        work: (tx: Prisma.TransactionClient) => Promise<unknown>,
        options: unknown,
      ) =>
        a.$transaction(
          async (tx) => {
            const wrapped = new Proxy(tx, {
              get(target, property, receiver) {
                if (property !== 'medicao')
                  return Reflect.get(target, property, receiver);
                return new Proxy(target.medicao, {
                  get(delegate, method, delegateReceiver) {
                    if (method !== 'createMany')
                      return Reflect.get(delegate, method, delegateReceiver);
                    return async (args: Prisma.MedicaoCreateManyArgs) => {
                      calls++;
                      if (calls === 2) {
                        observedAfterFirstBatch = await tx.medicao.count();
                        await tx.$queryRaw`SELECT 1 / 0`; // PostgreSQL raises 22012 inside the SAME real transaction.
                      }
                      return tx.medicao.createMany(args);
                    };
                  },
                });
              },
            });
            return work(wrapped);
          },
          options as { timeout: number },
        ),
    } as unknown as Pick<PrismaClient, '$transaction'>;
    await expect(run(failing, true)).rejects.toMatchObject({ code: 'P2010' });
    expect(calls).toBe(2);
    expect(observedAfterFirstBatch).toBe(before.length + 2);
    expect(await observer.medicao.findMany({ orderBy: { id: 'asc' } })).toEqual(
      before,
    );
  });
  it('duas execuções concorrentes aguardam locks reais e não duplicam', async () => {
    const results = await contendOnCatalog(
      gate,
      observer,
      'import',
      [a.applicationName, b.applicationName],
      [() => run(a, true), () => run(b, true)],
    );
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    const inserted = results.flatMap((r) => {
      if (r.status !== 'fulfilled') return [];
      assert(
        r.value &&
          typeof r.value === 'object' &&
          'inseridos' in r.value &&
          typeof r.value.inseridos === 'number',
      );
      return [r.value.inseridos];
    });
    expect(inserted.sort((x, y) => x - y)).toEqual([0, 4]);
    expect(await observer.medicao.count()).toBe(5);
    expect(
      await observer.$queryRaw`SELECT sensor_id,data_hora FROM public."Medicao" GROUP BY sensor_id,data_hora HAVING count(*) > 1`,
    ).toEqual([]);
  });
  it('concorrência com valores divergentes permite um commit e bloqueia o outro', async () => {
    const changed = parse([line(0, '2039-01-01T00:00:00.123Z', '1,0,,0,0')]);
    const original = parse([line(0, '2039-01-01T00:00:00.123Z', '0,0,,0,0')]);
    const results = await contendOnCatalog(
      gate,
      observer,
      'import',
      [a.applicationName, b.applicationName],
      [() => run(a, true, original), () => run(b, true, changed)],
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected');
    expect(
      rejected?.status === 'rejected' && String(rejected.reason),
    ).toContain('divergente');
    expect(await observer.medicao.count()).toBe(2);
  });
  it('processa volume de 25.227 linhas sintéticas, separa 654 e não cria alertas', async () => {
    const lines: string[] = [];
    for (const [kind, count] of [
      [0, 13050],
      [1, 12177],
    ] as const)
      for (let i = 0; i < count; i++) {
        const timestamp = new Date(
          Date.UTC(2039, 0, 1) + Math.floor(i / 18) * 60000,
        ).toISOString();
        lines.push(
          line(
            (i % 18) * 2 + kind,
            timestamp,
            kind === 0 ? '0,50.25,,0,0' : i < 654 ? ',,,,' : ',,0,,',
          ),
        );
      }
    const input = parse(lines);
    const config = { ...cfg(input, true), tamanhoLote: 500 };
    const result = await run(a, true, input, config);
    expect(result).toMatchObject({
      inseridos: 24573,
      separados: 654,
      aCriar: 24573,
    });
    expect(result.fonte).toMatchObject({
      registros: 25227,
      sensores: 36,
      talhoes: 18,
      estacoes: 13050,
      sondas: 12177,
    });
    expect(await observer.medicao.count()).toBe(24574);
    expect(await run(b, true, input, config)).toMatchObject({
      inseridos: 0,
      reutilizar: 24573,
      separados: 654,
    });
  });
});
