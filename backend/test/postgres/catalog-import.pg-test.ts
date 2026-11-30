import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import {
  importCatalog,
  ImportConflict,
  polygon,
} from '../../src/tools/data-platform/importer.js';
import {
  APPLY_CONFIRMATION,
  PreliminaryConflict,
  preparePreliminary,
} from '../../src/tools/data-platform/preliminary.js';
import {
  CatalogDatabase,
  allowedRaceFailure,
  catalogState,
  contendOnCatalog,
  sequenceState,
} from './catalog-import-database.js';
import {
  companyIds,
  legacyCultures,
  legacyPlotId,
  legacyPropertyId,
  manifestFrom,
  seedSyntheticCatalog,
  syntheticCatalog,
} from './fixtures/catalog-import.js';

const label = `sivale-catalog-${randomUUID()}`;
const a = new CatalogDatabase(`${label}-a`);
const b = new CatalogDatabase(`${label}-b`);
const gate = new CatalogDatabase(`${label}-gate`);
const observer = new CatalogDatabase(`${label}-observer`);
const clients = [a, b, gate, observer];
let ownsFixtures = false;
let input = syntheticCatalog();

const prepare = (db: Pick<PrismaClient, '$transaction'> = a, apply = true) =>
  preparePreliminary(db, input.preliminary, input.config, {
    apply,
    confirmation: APPLY_CONFIRMATION,
  });
async function preparedManifest() {
  return manifestFrom(await prepare(), input.sources);
}

async function cleanupOwnedFixtures() {
  if (!ownsFixtures) return;
  const property = { empresa_id: { in: companyIds } };
  const plot = { propriedade: property };
  // Only the fixture's two companies and their descendants. No TRUNCATE, DROP,
  // schema changes, migration execution or sequence reset is performed here.
  await observer.sensor.deleteMany({
    where: { dispositivo: { talhao: plot } },
  });
  await observer.dispositivo.deleteMany({ where: { talhao: plot } });
  await observer.colheita.deleteMany({
    where: { talhao_cultura: { talhao: plot } },
  });
  await observer.talhao_Cultura.deleteMany({ where: { talhao: plot } });
  await observer.talhao.deleteMany({ where: plot });
  await observer.propriedade.deleteMany({ where: property });
  await observer.empresa.deleteMany({ where: { id: { in: companyIds } } });
  const cultures = await observer.cultura.findMany();
  const names = legacyCultures.map((culture) => culture.nome);
  assert(
    cultures.every(
      (culture) =>
        names.includes(culture.nome) || culture.nome.startsWith('CI import'),
    ),
    'Unexpected culture found; refusing to clear unrelated records',
  );
  await observer.cultura.deleteMany({
    where: { id: { in: cultures.map((culture) => culture.id) } },
  });
}

beforeAll(async () => {
  expect(
    new Set(await Promise.all(clients.map((client) => client.verifyIdentity())))
      .size,
  ).toBe(4);
  const [state] = await observer.$queryRaw<
    { populated: bigint; analytics_exists: boolean }[]
  >`
    SELECT (SELECT count(*) FROM public."Empresa") + (SELECT count(*) FROM public."Propriedade") +
      (SELECT count(*) FROM public."Cultura") + (SELECT count(*) FROM public."Talhao") +
      (SELECT count(*) FROM public."Talhao_Cultura") + (SELECT count(*) FROM public."Colheita") +
      (SELECT count(*) FROM public."Dispositivo") + (SELECT count(*) FROM public."Sensor") +
      (SELECT count(*) FROM public."Usuario") AS populated,
      EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'analytics') AS analytics_exists`;
  assert(
    state.populated === 0n && !state.analytics_exists,
    'Catalog tests require a fresh migrated disposable database; run BEFORE existing analytics suites',
  );
  const migrations = await observer.$queryRaw<
    { migration_name: string; complete: boolean }[]
  >`
    SELECT migration_name, finished_at IS NOT NULL AND rolled_back_at IS NULL AS complete
    FROM public._prisma_migrations ORDER BY migration_name`;
  assert.deepEqual(
    migrations.map((migration) => migration.migration_name),
    [
      '20261011224616_init',
      '20261012150000_add_reading_pressure',
      '20261013111500_add_talhao_poligono',
      '20261127120000_add_official_user_roles',
      '20261128010000_add_talhao_codigo',
    ],
  );
  assert(
    migrations.every((migration) => migration.complete),
    'Completed migrations required',
  );
  // Reserve the five inventory IDs before auto-generated cultures. Advance
  // monotonically via nextval; never set/reset a sequence between tests.
  const reserved = await observer.$queryRaw<{ id: number }[]>`
    SELECT nextval(pg_get_serial_sequence('public."Cultura"', 'id'))::int AS id FROM generate_series(1, 5)`;
  assert(reserved.at(-1)!.id >= 5);
  // Generated property IDs must differ from the three external farm IDs.
  await observer.$queryRaw`
    SELECT nextval(pg_get_serial_sequence('public."Propriedade"', 'id')) FROM generate_series(1, 3)`;
  ownsFixtures = true;
});

beforeEach(async () => {
  await cleanupOwnedFixtures();
  input = syntheticCatalog();
  await seedSyntheticCatalog(observer);
});

afterAll(async () => {
  try {
    await cleanupOwnedFixtures();
    if (ownsFixtures) {
      for (const rows of Object.values(await catalogState(observer)))
        expect(rows).toEqual([]);
      const schemas = await observer.$queryRaw<{ present: boolean }[]>`
        SELECT EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'analytics') AS present`;
      expect(schemas[0].present).toBe(false);
    }
  } finally {
    await Promise.all(clients.map((client) => client.$disconnect()));
  }
});

describe('Preliminary catalogs with real PostgreSQL transactions', () => {
  it('creates three properties/nine cultures, reuses IDs and preserves linked legacy agronomy', async () => {
    const before = await catalogState(observer);
    const result = await prepare();
    expect(result.quantidades).toEqual({
      propriedadesACriar: 3,
      culturasACriar: 9,
    });
    expect(result.fazendas).toHaveLength(3);
    expect(result.culturas).toHaveLength(12);
    expect(
      result.culturas
        .filter((culture) => culture.acao === 'reutilizar')
        .map((culture) => culture.culturaId),
    ).toEqual([2, 4, 5]);
    expect(result.divergencias).toHaveLength(15); // All five synthetic parameters differ for three legacies.
    for (const divergence of result.divergencias)
      expect(divergence.decisao).toContain('preservar legado');
    const after = await catalogState(observer);
    expect(after.culturas.filter((culture) => culture.id <= 5)).toEqual(
      before.culturas,
    );
    expect(after.talhoes).toEqual(before.talhoes);
    expect(after.plantios).toEqual(before.plantios);
    expect(
      after.propriedades.find((property) => property.id === legacyPropertyId),
    ).toEqual(before.propriedades[0]);
    for (const mapping of result.fazendas) {
      const farm = input.sources.fazendas.find(
        (row) => row.id === mapping.fazendaId,
      )!;
      expect(
        after.propriedades.find((row) => row.id === mapping.propriedadeId),
      ).toMatchObject({
        empresa_id: companyIds[0],
        nome: farm.nome,
        area_total: farm.area_total_ha,
        municipio: farm.municipio,
        estado: farm.uf,
        latitude: farm.latitude,
        longitude: farm.longitude,
        status: 'ativo',
      });
    }
    for (const mapping of result.culturas.filter(
      (culture) => culture.acao === 'criar',
    )) {
      expect(
        after.culturas.find((row) => row.id === mapping.culturaId),
      ).toMatchObject(mapping.parametrosDeOrigem);
    }
    const manifest = manifestFrom(result, input.sources);
    expect(manifest.fazendas.every((farm) => farm.propriedadeId > 0)).toBe(
      true,
    );
    expect(manifest.culturas.every((culture) => culture.culturaId > 0)).toBe(
      true,
    );
    expect(
      new Set(manifest.fazendas.map((farm) => farm.propriedadeId)).size,
    ).toBe(3);
    expect(
      manifest.fazendas.every(
        (farm) => ![1, 2, 3].includes(farm.propriedadeId),
      ),
    ).toBe(true);
    expect(
      new Set(manifest.culturas.map((culture) => culture.culturaId)).size,
    ).toBe(12);
  });

  it('default dry-run preserves every row and sequence and never invents new IDs', async () => {
    const before = await catalogState(observer);
    const sequences = await sequenceState(observer);
    const result = await preparePreliminary(a, input.preliminary, input.config);
    expect(result.modo).toBe('dry-run');
    expect(result.fazendas.every((farm) => farm.propriedadeId === null)).toBe(
      true,
    );
    expect(
      result.culturas.filter((culture) => culture.culturaId === null),
    ).toHaveLength(9);
    expect(() => manifestFrom(result, input.sources)).toThrow(
      'unresolved property IDs',
    );
    expect(await catalogState(observer)).toEqual(before);
    expect(await sequenceState(observer)).toEqual(sequences);
  });

  it('second apply and dry-run reuse existing properties/cultures and stable IDs', async () => {
    const first = await prepare();
    const before = await catalogState(observer);
    for (const apply of [false, true]) {
      const result = await prepare(a, apply);
      expect(result.quantidades).toEqual({
        propriedadesACriar: 0,
        culturasACriar: 0,
      });
      expect(manifestFrom(result, input.sources)).toEqual(
        manifestFrom(first, input.sources),
      );
      expect(await catalogState(observer)).toEqual(before);
    }
  });

  it('configurable company mappings are revalidated by ID, exact name and status', async () => {
    input.config.fazendas[1].empresaId = companyIds[1];
    input.config.fazendas[1].razaoSocialEsperada =
      'CI catalog synthetic company B';
    const result = await prepare();
    expect(result.fazendas[1].empresaId).toBe(companyIds[1]);
    const property = await observer.propriedade.findUniqueOrThrow({
      where: { id: result.fazendas[1].propriedadeId! },
    });
    expect(property.empresa_id).toBe(companyIds[1]);
  });

  it.each([
    'inventory',
    'missing-company',
    'company-name',
    'company-inactive',
    'property-conflict',
    'property-ambiguity',
    'culture-ambiguity',
  ] as const)(
    'blocks %s before inserts and preserves the exact state',
    async (kind) => {
      if (kind === 'inventory')
        await observer.cultura.update({
          where: { id: 2 },
          data: { nome: 'CI import wrong inventory' },
        });
      if (kind === 'missing-company')
        input.config.fazendas[0].empresaId = 999999;
      if (kind === 'company-name')
        input.config.fazendas[0].razaoSocialEsperada = 'CI wrong company';
      if (kind === 'company-inactive')
        await observer.empresa.update({
          where: { id: companyIds[0] },
          data: { status: 'inativo' },
        });
      if (kind.startsWith('property-')) {
        const farm = input.sources.fazendas[0];
        const data = {
          nome: farm.nome,
          municipio: farm.municipio,
          estado: farm.uf,
          area_total: farm.area_total_ha,
          latitude: farm.latitude,
          longitude: farm.longitude,
          status: 'ativo',
        };
        await observer.propriedade.create({
          data: { ...data, empresa_id: companyIds[1] },
        });
        if (kind === 'property-ambiguity')
          await observer.propriedade.create({
            data: { ...data, empresa_id: companyIds[0] },
          });
      }
      if (kind === 'culture-ambiguity') {
        const { id: _id, ...culture } = legacyCultures[1];
        await observer.cultura.create({ data: culture });
      }
      const before = await catalogState(observer);
      const sequences = await sequenceState(observer);
      await expect(prepare()).rejects.toBeInstanceOf(PreliminaryConflict);
      expect(await catalogState(observer)).toEqual(before);
      expect(await sequenceState(observer)).toEqual(sequences);
    },
  );

  it.each(['property', 'culture'] as const)(
    'rolls back real completed writes after a late %s failure',
    async (kind) => {
      const before = await catalogState(observer);
      const written = { properties: [] as number[], cultures: [] as number[] };
      const failing = a.$extends({
        query: {
          propriedade: {
            async create({ args, query }) {
              const row = await query(args);
              assert(typeof row.id === 'number');
              written.properties.push(row.id);
              if (kind === 'property' && written.properties.length === 2)
                throw new Error('CI_AFTER_REAL_PRELIMINARY_WRITE');
              return row;
            },
          },
          cultura: {
            async create({ args, query }) {
              const row = await query(args);
              assert(typeof row.id === 'number');
              written.cultures.push(row.id);
              if (kind === 'culture' && written.cultures.length === 2)
                throw new Error('CI_AFTER_REAL_PRELIMINARY_WRITE');
              return row;
            },
          },
        },
      });
      await expect(prepare(failing as unknown as PrismaClient)).rejects.toThrow(
        'CI_AFTER_REAL_PRELIMINARY_WRITE',
      );
      expect(written.properties).toHaveLength(kind === 'property' ? 2 : 3);
      expect(written.cultures).toHaveLength(kind === 'culture' ? 2 : 0);
      expect(await catalogState(observer)).toEqual(before); // Includes pre-existing linked legacy rows.
    },
  );

  it.each([false, true])(
    'concurrent apply prevents duplicate properties/cultures (reverse=%s)',
    async (reverse) => {
      const operations: [() => Promise<unknown>, () => Promise<unknown>] = [
        () => prepare(a),
        () => prepare(b),
      ];
      if (reverse) operations.reverse();
      const results = await contendOnCatalog(
        gate,
        observer,
        'preliminary',
        [a.applicationName, b.applicationName],
        operations,
      );
      expect(results.some((result) => result.status === 'fulfilled')).toBe(
        true,
      );
      for (const result of results)
        if (result.status === 'rejected')
          expect(allowedRaceFailure(result.reason)).toBe(true);
      expect(await observer.propriedade.count()).toBe(4); // Three source farms plus legacy property.
      expect(await observer.cultura.count()).toBe(14); // Five legacy rows plus nine new pairs.
      const duplicates = await observer.$queryRaw`
      SELECT nome, variedade FROM public."Cultura" GROUP BY nome, variedade HAVING count(*) > 1`;
      expect(duplicates).toEqual([]);
      expect((await prepare()).quantidades).toEqual({
        propriedadesACriar: 0,
        culturasACriar: 0,
      });
      expect(
        await observer.cultura.findMany({
          where: { id: { lte: 5 } },
          orderBy: { id: 'asc' },
        }),
      ).toEqual(legacyCultures);
    },
  );
});

describe('Principal importer with real PostgreSQL persistence', () => {
  it('dry-run generates a plan without changing rows/sequences, then imports the real graph and preserves codes', async () => {
    const manifest = await preparedManifest();
    const before = await catalogState(observer);
    const sequences = await sequenceState(observer);
    const dry = await importCatalog(a, input.sources, manifest);
    expect(dry.dryRun).toBe(true);
    expect(dry.criacoes).toEqual({
      talhoes: 18,
      plantios: 18,
      previsoesColheita: 18,
      dispositivos: 36,
      sensores: 36,
    });
    expect(dry.talhoes.every((plot) => plot.id === null)).toBe(true);
    expect(
      dry.sensores.every(
        (sensor) => sensor.dispositivoId === null && sensor.sensorId === null,
      ),
    ).toBe(true);
    expect(await catalogState(observer)).toEqual(before);
    expect(await sequenceState(observer)).toEqual(sequences);
    const result = await importCatalog(a, input.sources, manifest, false);
    expect(result.fazendas).toEqual(manifest.fazendas);
    expect(result.talhoes.map((plot) => plot.codigo)).toEqual(
      input.sources.talhoes.map((plot) => plot.codigo),
    );
    expect(result.sensores.map((sensor) => sensor.codigo)).toEqual(
      input.sources.sensores.map((sensor) => sensor.codigo),
    );
    const plots = await observer.talhao.findMany({
      where: {
        codigo: { in: input.sources.talhoes.map((plot) => plot.codigo) },
      },
      include: {
        culturas: { include: { colheitas: true } },
        dispositivos: { include: { sensores: true } },
      },
    });
    expect(plots).toHaveLength(18);
    for (const source of input.sources.talhoes) {
      const plot = plots.find((row) => row.codigo === source.codigo)!;
      expect(plot.id).toBe(
        result.talhoes.find((row) => row.codigo === source.codigo)!.id,
      );
      expect(plot).toMatchObject({
        propriedade_id: manifest.fazendas.find(
          (farm) => farm.fazendaId === source.fazenda_id,
        )!.propriedadeId,
        nome: source.nome,
        area: 1,
        status: 'ativo',
        latitude: null,
        longitude: null,
        poligono: polygon(source),
      });
      expect(plot.culturas).toHaveLength(1);
      expect(plot.culturas[0]).toMatchObject({
        cultura_id: manifest.culturas.find(
          (culture) =>
            culture.nome === source.cultura &&
            culture.variedade === source.variedade,
        )!.culturaId,
        data_plantio: new Date('2040-01-10T00:00:00Z'),
        status: 'ativo',
      });
      expect(plot.culturas[0].colheitas).toHaveLength(1);
      expect(plot.culturas[0].colheitas[0]).toMatchObject({
        data_prevista: new Date('2040-05-10T00:00:00Z'),
        data_realizada: null,
        status: 'PLANEJADA',
      });
      expect(plot.dispositivos).toHaveLength(2);
      for (const device of plot.dispositivos) {
        const sourceSensor = input.sources.sensores.find(
          (sensor) => sensor.codigo === device.codigo,
        )!;
        const mapping = result.sensores.find(
          (sensor) => sensor.codigo === device.codigo,
        )!;
        expect(sourceSensor.talhao_codigo).toBe(source.codigo);
        expect(device).toMatchObject({
          id: mapping.dispositivoId,
          talhao_id: plot.id,
          modelo: 'CI synthetic hardware',
          status: 'ativo',
          data_instalacao: null,
        });
        expect(device.sensores).toHaveLength(1);
        expect(device.sensores[0]).toMatchObject({
          id: mapping.sensorId,
          dispositivo_id: device.id,
          tipo: sourceSensor.tipo,
          unidade_medida: 'CI synthetic unit',
          status: 'ativo',
        });
      }
    }
    const after = await catalogState(observer);
    expect(after.empresas).toEqual(before.empresas);
    expect(after.propriedades).toEqual(before.propriedades);
    expect(after.culturas).toEqual(before.culturas);
    expect(after.talhoes.find((plot) => plot.id === legacyPlotId)).toEqual(
      before.talhoes[0],
    );
    expect(
      after.plantios.find((planting) => planting.talhao_id === legacyPlotId),
    ).toEqual(before.plantios[0]);
  });

  it('second apply/dry-run reuses exact IDs and does not duplicate nested records', async () => {
    const manifest = await preparedManifest();
    const first = await importCatalog(a, input.sources, manifest, false);
    const before = await catalogState(observer);
    const sequences = await sequenceState(observer);
    for (const dryRun of [true, false]) {
      const result = await importCatalog(a, input.sources, manifest, dryRun);
      expect(Object.values(result.criacoes)).toEqual([0, 0, 0, 0, 0]);
      expect(result.talhoes).toEqual(first.talhoes);
      expect(result.sensores).toEqual(first.sensores);
      expect(await catalogState(observer)).toEqual(before);
      expect(await sequenceState(observer)).toEqual(sequences);
    }
  });

  it.each([
    'culture-ambiguity',
    'unsafe-homonym',
    'plot-property',
    'device-parent',
    'sensor-ambiguity',
    'wrong-culture-id',
    'source-parent',
  ] as const)('blocks %s without partial changes', async (kind) => {
    const manifest = await preparedManifest();
    if (kind === 'culture-ambiguity') {
      const { id: _id, ...culture } = legacyCultures[1];
      await observer.cultura.create({ data: culture });
    }
    if (kind === 'unsafe-homonym')
      await observer.talhao.create({
        data: {
          propriedade_id: manifest.fazendas[0].propriedadeId,
          nome: input.sources.talhoes[0].nome,
          area: 1,
          status: 'ativo',
          codigo: null,
        },
      });
    if (kind === 'wrong-culture-id') manifest.culturas[0].culturaId = 1;
    if (kind === 'source-parent') input.sources.sensores[0].fazenda_id = 3;
    if (
      kind === 'plot-property' ||
      kind === 'device-parent' ||
      kind === 'sensor-ambiguity'
    ) {
      const result = await importCatalog(a, input.sources, manifest, false);
      if (kind === 'plot-property')
        await observer.talhao.update({
          where: { id: result.talhoes[0].id! },
          data: { propriedade_id: legacyPropertyId },
        });
      else if (kind === 'device-parent')
        await observer.dispositivo.update({
          where: { id: result.sensores[0].dispositivoId! },
          data: { talhao_id: legacyPlotId },
        });
      else
        await observer.sensor.create({
          data: {
            dispositivo_id: result.sensores[0].dispositivoId!,
            tipo: 'CI ambiguous',
            unidade_medida: 'CI unit',
            status: 'ativo',
          },
        });
    }
    const before = await catalogState(observer);
    const sequences = await sequenceState(observer);
    await expect(
      importCatalog(a, input.sources, manifest, false),
    ).rejects.toBeInstanceOf(ImportConflict);
    expect(await catalogState(observer)).toEqual(before);
    expect(await sequenceState(observer)).toEqual(sequences);
  });

  it.each(['plot', 'device'] as const)(
    'rolls back parent and nested rows after a late %s failure',
    async (kind) => {
      const manifest = await preparedManifest();
      const before = await catalogState(observer);
      const written = { plots: [] as number[], devices: [] as number[] };
      const failing = a.$extends({
        query: {
          talhao: {
            async create({ args, query }) {
              const row = await query(args);
              assert(typeof row.id === 'number');
              written.plots.push(row.id);
              if (kind === 'plot' && written.plots.length === 2)
                throw new Error('CI_AFTER_REAL_IMPORT_WRITE');
              return row;
            },
          },
          dispositivo: {
            async create({ args, query }) {
              const row = await query(args);
              assert(typeof row.id === 'number');
              written.devices.push(row.id);
              if (kind === 'device' && written.devices.length === 2)
                throw new Error('CI_AFTER_REAL_IMPORT_WRITE');
              return row;
            },
          },
        },
      });
      await expect(
        importCatalog(
          failing as unknown as PrismaClient,
          input.sources,
          manifest,
          false,
        ),
      ).rejects.toThrow('CI_AFTER_REAL_IMPORT_WRITE');
      expect(written.plots).toHaveLength(kind === 'plot' ? 2 : 18);
      expect(written.devices).toHaveLength(kind === 'device' ? 2 : 0);
      expect(await catalogState(observer)).toEqual(before);
    },
  );

  it.each([
    { stage: 'plots', reverse: false },
    { stage: 'plots', reverse: true },
    { stage: 'devices', reverse: false },
    { stage: 'devices', reverse: true },
  ] as const)(
    'concurrent import prevents duplicate graphs ($stage, reverse=$reverse)',
    async ({ stage, reverse }) => {
      const manifest = await preparedManifest();
      if (stage === 'devices') {
        await importCatalog(a, input.sources, manifest, false);
        await observer.sensor.deleteMany({
          where: {
            dispositivo: {
              codigo: {
                in: input.sources.sensores.map((sensor) => sensor.codigo),
              },
            },
          },
        });
        await observer.dispositivo.deleteMany({
          where: {
            codigo: {
              in: input.sources.sensores.map((sensor) => sensor.codigo),
            },
          },
        });
      }
      const operations: [() => Promise<unknown>, () => Promise<unknown>] = [
        () => importCatalog(a, input.sources, manifest, false),
        () => importCatalog(b, input.sources, manifest, false),
      ];
      if (reverse) operations.reverse();
      const results = await contendOnCatalog(
        gate,
        observer,
        stage === 'devices' ? 'import-devices' : 'import',
        [a.applicationName, b.applicationName],
        operations,
      );
      expect(results.some((result) => result.status === 'fulfilled')).toBe(
        true,
      );
      for (const result of results)
        if (result.status === 'rejected')
          expect(allowedRaceFailure(result.reason)).toBe(true);
      const after = await catalogState(observer);
      expect(after.talhoes).toHaveLength(19); // 18 imported plus pre-existing legacy.
      expect(after.plantios).toHaveLength(19);
      expect(after.colheitas).toHaveLength(18);
      expect(after.dispositivos).toHaveLength(36);
      expect(after.sensores).toHaveLength(36);
      expect(new Set(after.talhoes.map((plot) => plot.codigo)).size).toBe(19);
      expect(
        new Set(after.dispositivos.map((device) => device.codigo)).size,
      ).toBe(36);
      const importedCodes = after.talhoes
        .filter((plot) => plot.id !== legacyPlotId)
        .map((plot) => {
          assert(plot.codigo !== null);
          return plot.codigo;
        });
      expect(
        importedCodes.sort((left, right) => left.localeCompare(right)),
      ).toEqual(
        input.sources.talhoes
          .map((plot) => plot.codigo)
          .sort((left, right) => left.localeCompare(right)),
      );
      expect(
        Object.values(
          (await importCatalog(a, input.sources, manifest, false)).criacoes,
        ),
      ).toEqual([0, 0, 0, 0, 0]);
    },
  );
});
