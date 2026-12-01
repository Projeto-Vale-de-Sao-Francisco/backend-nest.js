import { resolve } from 'node:path';
import { mkdtemp, copyFile, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { describe, it, expect, vi } from 'vitest';
import type { PrismaClient } from '../../generated/prisma/client.js';
import {
  APPLY_CONFIRMATION,
  loadPreliminarySources,
  preparePreliminary,
  type PreliminaryConfig,
} from './preliminary.js';
import { parsePreliminaryArgs } from './preliminary-cli.js';

const directory = resolve('import-data/data-platform');
const config = (): PreliminaryConfig => ({
  version: 1,
  demonstrativo: true,
  autorizarEscrita: false,
  aceitarVariedadesSomenteNosTalhoes: true,
  fazendas: [1, 2, 3].map((fazendaId) => ({
    fazendaId,
    empresaId: 2,
    razaoSocialEsperada: '[DEMO] Agro E7',
    unidadeArea: 'ha',
  })),
});
async function setup() {
  const sources = await loadPreliminarySources(directory);
  const makeCulture = (id: number, nome: string, variedade: string | null) => ({
    id,
    nome,
    variedade,
    temperatura_min: null as number | null,
    temperatura_max: null as number | null,
    umidade_min: null as number | null,
    umidade_max: null as number | null,
    ciclo_medio_dias: null as number | null,
    descricao: null as string | null,
  });
  const legacy = [
    makeCulture(1, 'Uva Vitória', 'Sem semente'),
    {
      ...makeCulture(2, 'Manga', 'Tommy Atkins'),
      temperatura_min: 24,
      temperatura_max: 30,
      umidade_min: 50,
      umidade_max: 80,
      ciclo_medio_dias: 120,
    },
    makeCulture(3, 'Uva fresca', null),
    {
      ...makeCulture(4, 'Goiaba', 'Paluma'),
      temperatura_min: 18,
      temperatura_max: 32,
      umidade_min: 40,
      umidade_max: 80,
      ciclo_medio_dias: 120,
    },
    {
      ...makeCulture(5, 'Melão', 'Amarelo'),
      temperatura_min: 25,
      temperatura_max: 32,
      umidade_min: 50,
      umidade_max: 70,
      ciclo_medio_dias: 75,
    },
  ];
  let state = {
    empresas: [{ id: 2, razao_social: '[DEMO] Agro E7', status: 'ativo' }],
    propriedades: [] as {
      id: number;
      empresa_id: number;
      nome: string;
      municipio: string;
      estado: string;
      area_total: number;
      latitude: number;
      longitude: number;
      status: string;
    }[],
    culturas: structuredClone(legacy),
  };
  const createProperty = vi.fn();
  const createCulture = vi.fn();
  const execute = vi.fn();
  const query = vi.fn();
  let failAtCulture = 0;
  const transaction = vi.fn(
    async (callback: (tx: unknown) => Promise<unknown>, _options: unknown) => {
      const working = structuredClone(state);
      const tx = {
        $executeRaw: execute,
        $queryRaw: query,
        empresa: { findMany: async () => working.empresas },
        propriedade: {
          findMany: async () => working.propriedades,
          create: createProperty.mockImplementation(async ({ data }) => {
            const row = { ...data, id: 100 + working.propriedades.length };
            working.propriedades.push(row);
            return row;
          }),
        },
        cultura: {
          findMany: async () => working.culturas,
          create: createCulture.mockImplementation(async ({ data }) => {
            if (
              failAtCulture &&
              createCulture.mock.calls.length === failAtCulture
            )
              throw new Error('simulated insert failure');
            const row = { ...data, id: 100 + working.culturas.length };
            working.culturas.push(row);
            return row;
          }),
        },
      };
      const result = await callback(tx);
      state = working;
      return result;
    },
  );
  const db = { $transaction: transaction } as unknown as Pick<
    PrismaClient,
    '$transaction'
  >;
  const run = (
    apply = false,
    cfg = config(),
    confirmation = APPLY_CONFIRMATION,
  ) =>
    preparePreliminary(
      db,
      sources,
      apply ? { ...cfg, autorizarEscrita: true } : cfg,
      { apply, confirmation },
    );
  return {
    sources,
    legacy,
    db,
    run,
    transaction,
    execute,
    query,
    createProperty,
    createCulture,
    state: () => state,
    failInsert: () => {
      failAtCulture = 4;
    },
  };
}

describe('cadastros preliminares (persistência simulada, sem conexão)', () => {
  it('carrega a revisão oficial e os limites informativos, incluindo Keitt e Arra 15', async () => {
    const { sources } = await setup();
    expect(sources.fazendas).toHaveLength(3);
    expect(sources.culturas).toHaveLength(12);
    expect(
      sources.culturas.find((culture) => culture.variedade === 'Keitt'),
    ).toMatchObject({ temperatura_min: 24, ciclo_medio_dias: 120 });
    expect(
      sources.culturas.find((culture) => culture.variedade === 'Arra 15'),
    ).toMatchObject({ temperatura_min: 20, umidade_max: 65 });
  });
  it('usa dry-run por padrão, sem inserts, IDs novos ou alteração do estado', async () => {
    const test = await setup();
    const before = structuredClone(test.state());
    const result = await preparePreliminary(test.db, test.sources, config());
    expect(result.modo).toBe('dry-run');
    expect(result.quantidades).toEqual({
      propriedadesACriar: 3,
      culturasACriar: 9,
    });
    expect(result.fazendas.every((farm) => farm.propriedadeId === null)).toBe(
      true,
    );
    expect(
      result.culturas.filter((culture) => culture.culturaId === null),
    ).toHaveLength(9);
    expect(test.createCulture).not.toHaveBeenCalled();
    expect(test.createProperty).not.toHaveBeenCalled();
    expect(test.query).not.toHaveBeenCalled();
    expect(test.execute.mock.calls[0][0][0]).toContain('READ ONLY');
    expect(test.state()).toEqual(before);
  });
  it('registra exatamente as seis divergências legadas e os IDs reutilizados', async () => {
    const test = await setup();
    const result = await test.run();
    expect(
      result.culturas
        .filter((culture) => culture.acao === 'reutilizar')
        .map((culture) => culture.culturaId)
        .sort(),
    ).toEqual([2, 4, 5]);
    expect(result.divergencias).toHaveLength(6);
    expect(result.divergencias).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          culturaId: 2,
          campo: 'umidade_max',
          existente: 80,
          origem: 70,
        }),
        expect.objectContaining({
          culturaId: 4,
          campo: 'ciclo_medio_dias',
          existente: 120,
          origem: 180,
        }),
        expect.objectContaining({
          culturaId: 5,
          campo: 'ciclo_medio_dias',
          existente: 75,
          origem: 70,
        }),
      ]),
    );
  });
  it('aplica atomicamente, retorna mapas e repete sem duplicar ou alterar legados', async () => {
    const test = await setup();
    const first = await test.run(true);
    expect(
      first.fazendas.every((farm) => Number.isInteger(farm.propriedadeId)),
    ).toBe(true);
    expect(
      first.culturas.every((culture) => Number.isInteger(culture.culturaId)),
    ).toBe(true);
    expect(test.execute.mock.calls[0][0][0]).toContain('SHARE ROW EXCLUSIVE');
    expect(test.query).toHaveBeenCalledOnce();
    const second = await test.run(true);
    expect(second.quantidades).toEqual({
      propriedadesACriar: 0,
      culturasACriar: 0,
    });
    expect(test.createProperty).toHaveBeenCalledTimes(3);
    expect(test.createCulture).toHaveBeenCalledTimes(9);
    expect(test.state().culturas.slice(0, 5)).toEqual(test.legacy);
    expect(test.transaction.mock.calls[0][1]).toMatchObject({
      isolationLevel: 'Serializable',
    });
  });
  it('exige os dois mecanismos de autorização antes da transação', async () => {
    const test = await setup();
    await expect(
      preparePreliminary(test.db, test.sources, config(), {
        apply: true,
        confirmation: APPLY_CONFIRMATION,
      }),
    ).rejects.toThrow('autorização');
    await expect(test.run(true, config(), 'incorreta')).rejects.toThrow(
      'confirmação',
    );
    expect(test.transaction).not.toHaveBeenCalled();
  });
  it.each([1, 2, 3, 4, 5])(
    'bloqueia ID legado %s divergente antes de qualquer insert',
    async (id) => {
      const test = await setup();
      test.state().culturas.find((culture) => culture.id === id)!.nome =
        'alterado';
      await expect(test.run(true)).rejects.toThrow('Inventário legado');
      expect(test.createProperty).not.toHaveBeenCalled();
    },
  );
  it.each(['ausente', 'inativa', 'razao'])(
    'revalida empresa %s',
    async (reason) => {
      const test = await setup();
      if (reason === 'ausente') test.state().empresas = [];
      if (reason === 'inativa') test.state().empresas[0].status = 'inativo';
      if (reason === 'razao') test.state().empresas[0].razao_social = 'outra';
      await expect(test.run(true)).rejects.toThrow('Empresa');
      expect(test.createProperty).not.toHaveBeenCalled();
    },
  );
  it('permite empresas configuráveis por fazenda sem assumir ID 2', async () => {
    const test = await setup();
    test
      .state()
      .empresas.push({
        id: 20,
        razao_social: 'Empresa fixture',
        status: 'ativo',
      });
    const cfg = config();
    cfg.fazendas[1] = {
      ...cfg.fazendas[1],
      empresaId: 20,
      razaoSocialEsperada: 'Empresa fixture',
    };
    expect((await test.run(true, cfg)).fazendas[1].empresaId).toBe(20);
  });
  it('bloqueia par duplicado e normalização ambígua', async () => {
    const test = await setup();
    test.state().culturas.push({ ...test.legacy[1], id: 50, nome: ' MANGA ' });
    await expect(test.run(true)).rejects.toThrow('ambígua');
    expect(test.createProperty).not.toHaveBeenCalled();
  });
  it('bloqueia propriedade de outra empresa e duplicidade de propriedade', async () => {
    const test = await setup();
    await test.run(true);
    test.state().propriedades[0].empresa_id = 99;
    await expect(test.run()).rejects.toThrow('Propriedade conflitante');
    test
      .state()
      .propriedades.push({ ...test.state().propriedades[0], id: 999 });
    await expect(test.run()).rejects.toThrow('Propriedade ambígua');
  });
  it('bloqueia divergência em cultura criada após o inventário sem corrigi-la', async () => {
    const test = await setup();
    await test.run(true);
    test
      .state()
      .culturas.find(
        (culture) => culture.variedade === 'Keitt',
      )!.ciclo_medio_dias = 999;
    await expect(test.run(true)).rejects.toThrow(
      'Cultura existente divergente',
    );
    expect(test.createCulture).toHaveBeenCalledTimes(9);
  });
  it('reverte propriedades e culturas em falha tardia simulada', async () => {
    const test = await setup();
    const before = structuredClone(test.state());
    test.failInsert();
    await expect(test.run(true)).rejects.toThrow('simulated insert failure');
    expect(test.createProperty).toHaveBeenCalledTimes(3);
    expect(test.state()).toEqual(before);
  });
  it('bloqueia configuração incompleta e decisão de variedades não aceita', async () => {
    const test = await setup();
    const cfg = config();
    cfg.aceitarVariedadesSomenteNosTalhoes = false;
    await expect(test.run(false, cfg)).rejects.toThrow('Keitt e Arra 15');
    cfg.aceitarVariedadesSomenteNosTalhoes = true;
    cfg.fazendas[0].empresaId = null as unknown as number;
    await expect(test.run(false, cfg)).rejects.toThrow('revisão explícita');
    expect(test.transaction).not.toHaveBeenCalled();
  });
  it('rejeita origem adulterada antes de conectar', async () => {
    const temporary = await mkdtemp(resolve(tmpdir(), 'sivale-preliminary-'));
    try {
      const references = JSON.parse(
        await readFile(resolve(directory, 'REFERENCIAS.json'), 'utf8'),
      );
      await copyFile(
        resolve(directory, 'REFERENCIAS.json'),
        resolve(temporary, 'REFERENCIAS.json'),
      );
      for (const entry of references.files) {
        const file = entry.local_path.split('/').at(-1);
        await copyFile(resolve(directory, file), resolve(temporary, file));
      }
      await writeFile(resolve(temporary, 'culturas.json'), '{}');
      await expect(loadPreliminarySources(temporary)).rejects.toThrow(
        'Hash/procedência',
      );
    } finally {
      await rm(temporary, { recursive: true });
    }
  });
  it('CLI aceita somente argumentos conhecidos e dry-run padrão', () => {
    expect(parsePreliminaryArgs(['--config', 'revisado.json']).apply).toBe(
      false,
    );
    expect(
      parsePreliminaryArgs(['--config', 'revisado.json', '--apply']).apply,
    ).toBe(true);
    for (const args of [
      [],
      ['--config'],
      ['--config', 'x', '--apply', '--dry-run'],
      ['--config', 'x', '--force'],
      ['--config', 'x', '--config', 'y'],
    ])
      expect(() => parsePreliminaryArgs(args)).toThrow();
  });
});
