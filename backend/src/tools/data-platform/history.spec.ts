import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import {
  manifestFrom,
  syntheticCatalog,
} from '../../../test/postgres/fixtures/catalog-import.js';
import {
  HISTORY_CONFIRMATION,
  importHistory,
  measurementFields,
  parseHistory,
  planHistory,
  summarizeHistory,
  validateHistoryExecution,
  type ExistingHistory,
  type HistoryConfig,
  type HistoryDevice,
} from './history.js';
import { parseHistoryArgs } from './history-cli.js';

// Existing synthetic catalog fixture only; never load the official CSV or a database.
const sources = syntheticCatalog().sources;
const manifest = manifestFrom(
  {
    fazendas: sources.fazendas.map((f) => ({
      fazendaId: f.id,
      propriedadeId: 100 + f.id,
      empresaId: 900,
    })),
    culturas: [],
  },
  sources,
);
const header =
  'sensor_codigo,talhao_codigo,tipo,data_hora,temperatura,umidade,umidade_solo,luminosidade,precipitacao';
function line(kind = 0, time = '2039-01-01T00:00:00Z', values?: string) {
  const s = sources.sensores[kind];
  return `${s.codigo},${s.talhao_codigo},${s.tipo},${time},${values ?? (kind === 0 ? '0,0,,0,0' : ',,40.25,,')}`;
}
const parse = (text: string) => {
  const bytes = Buffer.from(text);
  return parseHistory(bytes, createHash('sha256').update(bytes).digest('hex'));
};
const source = () =>
  parse(
    [header, line(), line(1), line(1, '2039-01-01T01:00:00Z', ',,,,')].join(
      '\n',
    ),
  );
function config(): HistoryConfig {
  return {
    version: 1,
    demonstrativo: true,
    autorizarEscrita: false,
    sha256Esperado: source().sha256,
    procedenciaConfirmada: true,
    politicaNulos: 'preservar',
    tamanhoLote: 1,
    espacoLivreConfirmadoBytes: 512 * 1024 * 1024,
  };
}
function fixture() {
  let rows: ExistingHistory[] = [];
  let failBatch = 0;
  const devices: HistoryDevice[] = sources.sensores.map((s, i) => ({
    id: 1000 + i,
    codigo: s.codigo,
    modelo: 'CI synthetic hardware',
    status: 'ativo',
    talhao: {
      id: 2000 + i,
      codigo: s.talhao_codigo,
      status: 'ativo',
      propriedade_id: 100 + s.fazenda_id,
      propriedade: { empresa_id: 900, status: 'ativo' },
    },
    sensores: [
      {
        id: 3000 + i,
        tipo: s.tipo,
        unidade_medida: 'CI synthetic unit',
        status: 'ativo',
      },
    ],
  }));
  let triggers: { name: string }[] = [];
  let columnsValid = true;
  const execute = vi.fn(),
    createMany = vi.fn();
  const query = vi.fn();
  const transaction = vi.fn(
    async (callback: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
      const working = structuredClone(rows);
      const tx = {
        $executeRaw: execute,
        $queryRaw: query.mockImplementation(async (sql: Prisma.Sql) => {
          if (sql.sql.includes('pg_database_size'))
            return [
              {
                database_bytes: 100000n,
                medicao_bytes: 8192n,
                medicao_rows: BigInt(working.length),
              },
            ];
          if (sql.sql.includes('information_schema.columns'))
            return columnsValid
              ? [
                  {
                    column_name: 'data_hora',
                    data_type: 'timestamp without time zone',
                    datetime_precision: 3,
                    is_nullable: 'NO',
                  },
                  ...measurementFields.map((column_name) => ({
                    column_name,
                    data_type: 'double precision',
                    datetime_precision: null,
                    is_nullable: 'YES',
                  })),
                ]
              : [];
          if (sql.sql.includes('pg_trigger')) return triggers;
          return working;
        }),
        dispositivo: { findMany: async () => devices },
        medicao: {
          createMany: createMany.mockImplementation(
            async ({ data }: { data: Prisma.MedicaoCreateManyInput[] }) => {
              if (failBatch && createMany.mock.calls.length === failBatch)
                throw new Error('simulated batch failure');
              for (const d of data)
                working.push({
                  sensor_id: d.sensor_id,
                  timestamp: new Date(d.data_hora).toISOString(),
                  ...Object.fromEntries(
                    measurementFields.map((f) => [f, d[f] ?? null]),
                  ),
                } as ExistingHistory);
              return { count: data.length };
            },
          ),
        },
      };
      const result = await callback(tx as unknown as Prisma.TransactionClient);
      rows = working;
      return result;
    },
  );
  const db = { $transaction: transaction } as unknown as Pick<
    PrismaClient,
    '$transaction'
  >;
  const run = (apply = false, cfg = config()) =>
    importHistory(
      db,
      source(),
      sources,
      manifest,
      { ...cfg, autorizarEscrita: apply },
      { apply, confirmation: HISTORY_CONFIRMATION },
    );
  return {
    run,
    db,
    execute,
    query,
    transaction,
    createMany,
    devices,
    rows: () => rows,
    existing: (value: ExistingHistory[]) => {
      rows = value;
    },
    failSecondBatch: () => {
      failBatch = 2;
    },
    addTrigger: () => {
      triggers = [{ name: 'unknown-user-trigger' }];
    },
    breakColumns: () => {
      columnsValid = false;
    },
  };
}

describe('histórico CSV: parser e planejamento isolados', () => {
  it('preserva UTC, milissegundos, zeros, fração e campos ausentes sem inventar pressão', () => {
    const s = parse(
      [header, line(0, '2039-01-01T00:00:00.123Z'), line(1)].join('\r\n') +
        '\r\n',
    );
    expect(s.rows[0]).toMatchObject({
      timestamp: '2039-01-01T00:00:00.123Z',
      temperatura: 0,
      umidade: 0,
      umidade_solo: null,
      luminosidade: 0,
      precipitacao: 0,
      pressao: null,
    });
    expect(s.rows[1].umidade_solo).toBe(40.25);
    expect(summarizeHistory(s)).toMatchObject({
      registros: 2,
      sensores: 2,
      talhoes: 1,
      estacoes: 1,
      sondas: 1,
      completamenteNulos: 0,
    });
  });
  it('aceita BOM, cabeçalho e valores entre aspas RFC sem normalizar bytes do hash', () => {
    const text =
      '\uFEFF' +
      [
        header
          .split(',')
          .map((s) => `"${s}"`)
          .join(','),
        line()
          .split(',')
          .map((s) => `"${s}"`)
          .join(','),
      ].join('\n');
    expect(parse(text).rows).toHaveLength(1);
  });
  it('bloqueia hash malformado e conteúdo adulterado', () => {
    expect(() => parseHistory(Buffer.from(header), 'a'.repeat(63))).toThrow(
      '64',
    );
    expect(() => parseHistory(Buffer.from(header), 'a'.repeat(64))).toThrow(
      'diverge',
    );
  });
  it.each([
    '2039-02-30T00:00:00Z',
    '2039-01-01T00:00:00',
    '2039-01-01T00:00:00+01:00',
    '2039-01-01T00:00:00.1234Z',
  ])('nega timestamp inválido ou perda de precisão %s', (timestamp) => {
    expect(() => parse(header + '\n' + line(0, timestamp))).toThrow();
  });
  it.each([
    'NaN,0,,0,0',
    'Infinity,0,,0,0',
    '-51,0,,0,0',
    '20,101,,0,0',
    '20,50,1,0,0',
    '20,50,,9007199254740992,0',
    '1e-999,0,,0,0',
  ])(
    'nega número inválido, incompatibilidade de tipo ou perda %s',
    (values) => {
      expect(() => parse(header + '\n' + line(0, undefined, values))).toThrow();
    },
  );
  it('nega colunas extras, cabeçalho repetido, linhas truncadas e aspas inválidas', () => {
    for (const text of [
      header + ',pressao\n' + line() + ',1000',
      header.replace('umidade_solo', 'umidade') + '\n' + line(),
      header + '\n' + line() + ',extra',
      header + '\n"unclosed',
    ])
      expect(() => parse(text)).toThrow();
  });
  it('nega duplicidade inclusive representações do mesmo instante UTC', () => {
    expect(() =>
      parse([header, line(), line(0, '2039-01-01T00:00:00.000Z')].join('\n')),
    ).toThrow('Duplicidade');
  });
  it('explicita todas as linhas vazias e exige decisão; separação nunca é silenciosa', () => {
    const s = source(),
      maps = new Map([
        [sources.sensores[0].codigo, 3000],
        [sources.sensores[1].codigo, 3001],
      ]);
    expect(summarizeHistory(s).completamenteNulos).toBe(1);
    expect(() => planHistory(s, maps, [], 'pendente')).toThrow('pendente');
    const separated = planHistory(s, maps, [], 'separar');
    expect(separated.create).toHaveLength(2);
    expect(separated.separated[0].line).toBe(4);
    expect(planHistory(s, maps, [], 'preservar').create).toHaveLength(3);
  });
});

describe('histórico: persistência simulada transacional, sem banco', () => {
  it('dry-run é padrão, transação somente leitura e sem inserções/sequências', async () => {
    const t = fixture();
    const result = await t.run();
    expect(result).toMatchObject({
      modo: 'dry-run',
      aCriar: 3,
      reutilizar: 0,
      inseridos: 0,
      pronto: true,
    });
    expect(t.createMany).not.toHaveBeenCalled();
    expect(t.rows()).toEqual([]);
    expect(t.execute.mock.calls[0][0][0]).toContain('READ ONLY');
    expect(t.transaction.mock.calls[0]).toHaveLength(2);
  });
  it('insere lotes na mesma transação e segunda execução não duplica nem gera alertas', async () => {
    const t = fixture();
    expect((await t.run(true)).inseridos).toBe(3);
    expect(t.createMany).toHaveBeenCalledTimes(3);
    const before = structuredClone(t.rows());
    expect(await t.run(true)).toMatchObject({
      aCriar: 0,
      reutilizar: 3,
      inseridos: 0,
    });
    expect(t.rows()).toEqual(before);
    expect(t.createMany).toHaveBeenCalledTimes(3);
    expect(
      t.execute.mock.calls.some((c) => c[0][0].includes('SHARE ROW EXCLUSIVE')),
    ).toBe(true);
    // The persistence boundary exposes no AlertsService or Alerta write method.
    expect(t.rows().every((r) => r.timestamp.endsWith('Z'))).toBe(true);
  });
  it('reverte integralmente uma falha no segundo lote', async () => {
    const t = fixture();
    t.failSecondBatch();
    await expect(t.run(true)).rejects.toThrow('simulated batch failure');
    expect(t.createMany).toHaveBeenCalledTimes(2);
    expect(t.rows()).toEqual([]);
  });
  it('não ignora conflitos ou duplicidades existentes', async () => {
    const t = fixture();
    await t.run(true);
    const before = structuredClone(t.rows());
    t.rows()[0].temperatura = 10;
    await expect(t.run(true)).rejects.toThrow('divergente');
    t.existing([...before, before[0]]);
    await expect(t.run(true)).rejects.toThrow('Duplicidade');
    expect(t.createMany).toHaveBeenCalledTimes(3);
  });
  it.each([
    'talhao',
    'tipo',
    'quantidade',
    'empresa',
    'inativo',
    'codigo',
  ] as const)('bloqueia correspondência divergente %s', async (reason) => {
    const t = fixture();
    if (reason === 'talhao') t.devices[0].talhao.codigo = 'OTHER';
    if (reason === 'tipo') t.devices[0].sensores[0].tipo = 'OTHER';
    if (reason === 'quantidade')
      t.devices[0].sensores.push({ ...t.devices[0].sensores[0], id: 9000 });
    if (reason === 'empresa') t.devices[0].talhao.propriedade.empresa_id = 999;
    if (reason === 'inativo') t.devices[0].status = 'inativo';
    if (reason === 'codigo')
      t.devices[0].codigo = t.devices[0].codigo.toLowerCase();
    await expect(t.run(true)).rejects.toThrow();
    expect(t.createMany).not.toHaveBeenCalled();
  });
  it('dry-run lista pré-requisitos ausentes sem inventar IDs', async () => {
    const t = fixture();
    t.devices.length = 0;
    const result = await t.run();
    expect(result.pronto).toBe(false);
    expect(result.aCriar).toBeNull();
    expect(result.correspondencias).toEqual([]);
    expect(result.bloqueios).toHaveLength(2);
    expect(t.createMany).not.toHaveBeenCalled();
    await expect(t.run(true)).rejects.toThrow('bloqueado');
  });
  it('separa eventos nulos somente com política explícita e mantém rastreabilidade', async () => {
    const t = fixture(),
      cfg = config();
    cfg.politicaNulos = 'separar';
    const result = await t.run(true, cfg);
    expect(result).toMatchObject({ inseridos: 2, separados: 1 });
    expect(result.completamenteNulos).toHaveLength(1);
    expect(t.rows()).toHaveLength(2);
  });
  it('aplicação sem confirmação é bloqueada antes da transação', async () => {
    const t = fixture();
    await expect(
      importHistory(
        t.db,
        source(),
        sources,
        manifest,
        { ...config(), autorizarEscrita: true },
        { apply: true },
      ),
    ).rejects.toThrow('confirmação');
    expect(t.transaction).not.toHaveBeenCalled();
  });
  it.each([
    'autorizarEscrita',
    'procedenciaConfirmada',
    'politicaNulos',
    'espacoLivreConfirmadoBytes',
  ] as const)('exige decisão %s antes da conexão de aplicação', (field) => {
    const cfg = { ...config(), autorizarEscrita: true };
    if (field === 'autorizarEscrita') cfg.autorizarEscrita = false;
    if (field === 'procedenciaConfirmada') cfg.procedenciaConfirmada = false;
    if (field === 'politicaNulos') cfg.politicaNulos = 'pendente';
    if (field === 'espacoLivreConfirmadoBytes')
      cfg.espacoLivreConfirmadoBytes = null;
    expect(() =>
      validateHistoryExecution(cfg, true, HISTORY_CONFIRMATION),
    ).toThrow();
  });
  it('bloqueia orçamento insuficiente, triggers desconhecidos e schema incompatível', async () => {
    const t = fixture();
    await expect(
      t.run(true, { ...config(), espacoLivreConfirmadoBytes: 0 }),
    ).rejects.toThrow('orçamento');
    t.addTrigger();
    await expect(t.run(true)).rejects.toThrow('Triggers');
    t.breakColumns();
    await expect(t.run()).rejects.toThrow('Schema');
    expect(t.createMany).not.toHaveBeenCalled();
  });
  it('SQL existente usa parâmetros de IDs e datas; não interpola códigos do CSV', async () => {
    const t = fixture();
    await t.run();
    const sql = t.query.mock.calls
      .map((c) => c[0] as Prisma.Sql)
      .find((q) => q.sql.includes('to_char'));
    expect(sql).toBeDefined();
    expect(sql!.sql).not.toContain(sources.sensores[0].codigo);
    expect(sql!.values).toContain(3000);
    expect(sql!.values).toContain('2039-01-01T00:00:00.000Z');
  });
  it('CLI exige arquivos locais distintos e dry-run padrão, sem argumentos ambíguos', () => {
    const args = [
      '--csv',
      'import-data/local/in.csv',
      '--config',
      'import-data/local/c.json',
      '--manifest',
      'import-data/local/m.json',
      '--report',
      'import-data/local/r.json',
    ];
    expect(parseHistoryArgs(args).apply).toBe(false);
    for (const extra of [
      ['--apply', '--dry-run'],
      ['--unknown'],
      ['--csv', 'out.csv'],
    ])
      expect(() => parseHistoryArgs([...args, ...extra])).toThrow();
    expect(() =>
      parseHistoryArgs(
        args.map((s) => (s === 'import-data/local/in.csv' ? '../out.csv' : s)),
      ),
    ).toThrow('local');
  });
});
