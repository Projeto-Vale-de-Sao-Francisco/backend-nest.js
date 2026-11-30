import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { importCatalog, ImportConflict, loadSources, planImport, polygon, validateSources, type Manifest, type Snapshot, type Sources } from './importer.js';

describe('Importação demonstrativa data-platform (somente Prisma simulado)', () => {
  let sources: Sources;
  let input: Sources;
  let manifest: Manifest;
  let state: Snapshot;
  let client: any;
  let tx: any;
  let events: string[];
  beforeAll(async () => { sources = await loadSources(resolve('import-data/data-platform')); });
  beforeEach(() => {
    input = structuredClone(sources);
    // These IDs, areas, model labels and units belong ONLY to the isolated mock fixture.
    // They are not inferred mappings or supplemental values for the official catalogs.
    manifest = {
      version: 1, demonstrativo: true, sensorIdentity: 'codigo-oficial-em-Dispositivo.codigo',
      fazendas: input.fazendas.map((f) => ({ fazendaId: f.id, propriedadeId: 100 + f.id, empresaId: 900, unidadeArea: 'ha' })),
      culturas: [...new Map(input.talhoes.map((t) => [JSON.stringify([t.cultura, t.variedade]), { nome: t.cultura, variedade: t.variedade }])).values()].map((c, i) => ({ ...c, culturaId: 200 + i })),
      talhoes: input.talhoes.map((t) => ({ codigo: t.codigo, areaHa: 1 })),
      sensores: input.sensores.map((s) => ({ codigo: s.codigo, modelo: 'hardware-apenas-teste', tipoSensor: s.tipo, unidadeMedida: 'unidade-apenas-teste', statusDispositivo: 'ativo', statusSensor: 'ativo' })),
    };
    state = {
      empresas: [{ id: 900 }],
      propriedades: input.fazendas.map((f) => ({ id: 100 + f.id, empresa_id: 900, nome: f.nome, municipio: f.municipio, estado: f.uf, area_total: f.area_total_ha, latitude: f.latitude, longitude: f.longitude, status: 'ativo' })),
      culturas: manifest.culturas.map((c) => ({ id: c.culturaId, nome: c.nome, variedade: c.variedade })),
      talhoes: [], dispositivos: [],
    };
    events = [];
    tx = {
      empresa: { findMany: vi.fn(async () => state.empresas) }, propriedade: { findMany: vi.fn(async () => state.propriedades) }, cultura: { findMany: vi.fn(async () => state.culturas) },
      talhao: { findMany: vi.fn(async () => state.talhoes), create: vi.fn(async ({ data }: any) => {
        events.push('talhao');
        const { culturas, ...scalar } = data;
        const { colheitas, ...planting } = culturas.create;
        const row = { id: 1000 + state.talhoes.length, ...scalar, culturas: [{ ...planting, colheitas: [{ ...colheitas.create, data_realizada: null }] }] };
        state.talhoes.push(row); return row;
      }) },
      dispositivo: { findMany: vi.fn(async () => state.dispositivos), create: vi.fn(async ({ data }: any) => {
        events.push('dispositivo');
        expect(state.talhoes.some((t) => t.id === data.talhao_id)).toBe(true);
        const { sensores, ...scalar } = data;
        const row = { id: 2000 + state.dispositivos.length, ...scalar, sensores: [{ id: 3000 + state.dispositivos.length, ...sensores.create }] };
        state.dispositivos.push(row); return row;
      }) },
    };
    client = { $transaction: vi.fn(async (callback: any) => {
      const previous = structuredClone(state);
      try { return await callback(tx); } catch (e) { state = previous; throw e; }
    }) };
  });
  const run = (client: PrismaClient, s: Sources, m: Manifest, dry = true) => importCatalog(client, s, m, dry);

  it('confere quantidades, códigos, variedades e referências dos originais', () => {
    expect(input.fazendas).toHaveLength(3); expect(input.talhoes).toHaveLength(18); expect(input.sensores).toHaveLength(36);
    expect(manifest.culturas).toHaveLength(12);
    for (const [farm, lots, sensors] of [[1, 6, 12], [2, 9, 18], [3, 3, 6]]) {
      expect(input.talhoes.filter((t) => t.fazenda_id === farm)).toHaveLength(lots);
      expect(input.sensores.filter((s) => s.fazenda_id === farm)).toHaveLength(sensors);
    }
    expect(input.sensores.filter((s) => s.tipo === 'estacao_climatica')).toHaveLength(18);
    expect(new Set(input.talhoes.map((t) => t.codigo)).size).toBe(18);
    expect(input.talhoes.find((t) => t.codigo === 'T-01')!.data_plantio_atual).toBe('2026-07-12');
  });
  it('converte GeoJSON longitude/latitude sem criar coordenadas ou calcular área', () => {
    expect(polygon(input.talhoes[0])[0]).toEqual([-9.330032, -40.606524]);
    expect(polygon(input.talhoes[0]).at(-1)).toEqual(polygon(input.talhoes[0])[0]);
  });
  it('dry-run padrão lê em transação, reporta plano e não escreve nada', async () => {
    const result = await run(client, input, manifest);
    expect(result.dryRun).toBe(true);
    expect(result.criacoes).toEqual({ talhoes: 18, plantios: 18, previsoesColheita: 18, dispositivos: 36, sensores: 36 });
    expect(result.fazendas[0]).toMatchObject({ fazendaId: 1, propriedadeId: 101, empresaId: 900 });
    expect(result.talhoes[0].id).toBeNull();
    expect(result.sensores[0].sensorId).toBeNull();
    expect(events).toEqual([]);
    expect(client.$transaction.mock.calls[0][1]).toEqual({ isolationLevel: 'Serializable', timeout: 60000 });
    expect(state.talhoes).toEqual([]);
  });
  it('aplica apenas inserts, preserva datas, áreas informadas e referências e é idempotente', async () => {
    const first = await run(client, input, manifest, false);
    expect(first.criacoes.talhoes).toBe(18);
    expect(state.talhoes[0]).toMatchObject({ codigo: 'T-01', propriedade_id: 101, area: 1 });
    expect(state.talhoes[0].culturas[0].data_plantio.toISOString()).toBe('2026-07-12T00:00:00.000Z');
    const dataPrevista = state.talhoes[0].culturas[0].colheitas[0].data_prevista;
    expect(dataPrevista).toBeInstanceOf(Date);
    if (dataPrevista === null) throw new Error('Colheita criada deve possuir data prevista');
    expect(dataPrevista.toISOString()).toBe('2026-12-05T00:00:00.000Z');
    expect(state.dispositivos[0].codigo).toBe('SN-101');
    expect(state.dispositivos[0].talhao_id).toBe(state.talhoes[0].id);
    expect(first.sensores[0]).toMatchObject({ codigo: 'SN-101', dispositivoId: 2000, sensorId: 3000 });
    expect(tx.dispositivo.create.mock.calls[0][0].data).not.toHaveProperty('data_instalacao');
    const before = structuredClone(state);
    events.length = 0;
    const next = await run(client, input, manifest, false);
    expect(Object.values(next.criacoes)).toEqual([0, 0, 0, 0, 0]);
    expect(events).toEqual([]); expect(state).toEqual(before);
    expect(next.sensores).toEqual(first.sensores);
  });
  it('identifica conflito tardio antes de qualquer insert', async () => {
    state.dispositivos.push({ id: 7, codigo: 'SN-306', talhao_id: 999, modelo: 'outro', status: 'ativo', sensores: [] });
    await expect(run(client, input, manifest, false)).rejects.toThrow(ImportConflict);
    expect(events).toEqual([]);
  });
  it('falha de persistência reverte toda a transação e não é ignorada como duplicidade', async () => {
    tx.dispositivo.create.mockRejectedValueOnce({ code: 'P2002' });
    await expect(run(client, input, manifest, false)).rejects.toEqual({ code: 'P2002' });
    expect(state.talhoes).toEqual([]); expect(state.dispositivos).toEqual([]);
  });
  it('falha de serialização é propagada sem retry automático', async () => {
    client.$transaction.mockRejectedValueOnce({ code: 'P2034' });
    await expect(run(client, input, manifest, false)).rejects.toEqual({ code: 'P2034' });
    expect(events).toEqual([]);
  });
  it.each(['fazendas', 'talhoes', 'sensores'] as const)('rejeita duplicidade na origem %s antes de abrir transação', async (field) => {
    (input[field] as unknown[]).push(input[field][0]);
    await expect(run(client, input, manifest)).rejects.toThrow('Duplicidade');
    expect(client.$transaction).not.toHaveBeenCalled();
  });
  it.each(['fazendas', 'culturas', 'talhoes', 'sensores'] as const)('rejeita mapa duplicado %s', (field) => {
    (manifest[field] as unknown[]).push(manifest[field][0]);
    expect(() => planImport(input, manifest, state)).toThrow(ImportConflict);
  });
  it.each(['fazendas', 'culturas', 'talhoes', 'sensores'] as const)('exige mapa completo %s', (field) => {
    manifest[field].pop();
    expect(() => planImport(input, manifest, state)).toThrow('Mapeamento incompleto');
  });
  it('não inventa áreas nem presume unidade dos registros existentes', () => {
    manifest.talhoes[0].areaHa = null as unknown as number;
    expect(() => planImport(input, manifest, state)).toThrow('Área ausente');
    manifest.talhoes[0].areaHa = 2;
    manifest.fazendas[0].unidadeArea = 'm2' as 'ha';
    expect(() => planImport(input, manifest, state)).toThrow('unidade ha');
  });
  it('rejeita área acima da propriedade', () => {
    manifest.talhoes[0].areaHa = 100000;
    expect(() => planImport(input, manifest, state)).toThrow('excede');
  });
  it('não presume equivalência de IDs de fazenda e propriedade', () => {
    manifest.fazendas[0].propriedadeId = 1;
    expect(() => planImport(input, manifest, state)).toThrow('não encontrada');
  });
  it.each(['nome', 'estado', 'area_total', 'latitude', 'empresa_id', 'status'] as const)('não sobrescreve propriedade divergente em %s', (field) => {
    (state.propriedades[0] as any)[field] = field === 'latitude' ? null : 'divergente';
    expect(() => planImport(input, manifest, state)).toThrow(ImportConflict);
  });
  it('exige empresa existente e não inventa CPF/CNPJ', () => {
    state.empresas = [];
    expect(() => planImport(input, manifest, state)).toThrow('Empresa/propriedade');
  });
  it('exige correspondência exata e não ambígua de cultura e variedade', () => {
    state.culturas.push({ ...state.culturas[0], id: 999 });
    expect(() => planImport(input, manifest, state)).toThrow('ambígua');
    state.culturas.pop(); state.culturas[0].variedade = null;
    expect(() => planImport(input, manifest, state)).toThrow('Cultura/variedade');
  });
  it('bloqueia legado homônimo sem código em vez de vinculá-lo automaticamente', () => {
    state.talhoes.push({ id: 1, codigo: null, nome: input.talhoes[0].nome, propriedade_id: 101, area: 1, poligono: null, status: 'ativo', culturas: [] });
    expect(() => planImport(input, manifest, state)).toThrow('homônimo');
  });
  it('não aceita código ligado a outra propriedade nem altera o existente', async () => {
    await run(client, input, manifest, false);
    state.talhoes[0].propriedade_id = 102;
    await expect(run(client, input, manifest)).rejects.toThrow('Talhão existente divergente');
  });
  it('não muda datas de plantio e não insere novos ciclos para resolver divergências', async () => {
    await run(client, input, manifest, false);
    state.talhoes[0].culturas[0].data_plantio = new Date('2026-01-01');
    await expect(run(client, input, manifest)).rejects.toThrow('Plantio/previsão');
  });
  it('não adiciona sensores a dispositivos existentes ambíguos', async () => {
    await run(client, input, manifest, false);
    state.dispositivos[0].sensores.push({ ...state.dispositivos[0].sensores[0], id: 999 });
    await expect(run(client, input, manifest)).rejects.toThrow('Dispositivo/vínculo');
  });
  it('verifica integridade fazenda/talhão/sensor na origem', () => {
    input.sensores[0].fazenda_id = 2;
    expect(() => validateSources(input)).toThrow('vínculo inconsistente');
  });
  it('valida datas exatas, não normaliza data inexistente', () => {
    input.talhoes[0].data_plantio_atual = '2026-02-30';
    expect(() => validateSources(input)).toThrow('Talhão inválido');
  });
  it('rejeita polígonos com buracos em vez de descartar anéis', () => {
    input.talhoes[0].poligono.coordinates.push(input.talhoes[0].poligono.coordinates[0]);
    expect(() => validateSources(input)).toThrow('não suportado');
  });
  it('exige metadados de hardware e reconhecimento da identidade física', () => {
    manifest.sensores[0].modelo = '';
    expect(() => planImport(input, manifest, state)).toThrow('Metadados obrigatórios');
    manifest.sensorIdentity = '' as Manifest['sensorIdentity'];
    expect(() => planImport(input, manifest, state)).toThrow('identidade física');
  });
});
