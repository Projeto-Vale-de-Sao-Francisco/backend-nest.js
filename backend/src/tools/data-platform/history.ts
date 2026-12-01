import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { type Manifest, type Sources, validateSources } from './importer.js';

export class HistoryConflict extends Error {}
function check(value: unknown, message: string): asserts value {
  if (!value) throw new HistoryConflict(message);
}
export const HISTORY_CONFIRMATION = 'AUTORIZO_HISTORICO_DATA_PLATFORM';
export const measurementFields = [
  'temperatura',
  'umidade',
  'umidade_solo',
  'luminosidade',
  'precipitacao',
  'pressao',
] as const;
type Values = Record<(typeof measurementFields)[number], number | null>;
const csvFields = [
  'sensor_codigo',
  'talhao_codigo',
  'tipo',
  'data_hora',
  ...measurementFields.slice(0, 5),
];
export interface HistoryRow extends Values {
  line: number;
  sensorCodigo: string;
  talhaoCodigo: string;
  tipo: 'estacao_climatica' | 'sonda_solo';
  timestamp: string;
}
export interface HistorySource {
  sha256: string;
  bytes: number;
  rows: HistoryRow[];
}
export interface HistoryConfig {
  version: 1;
  demonstrativo: true;
  autorizarEscrita: boolean;
  sha256Esperado: string;
  procedenciaConfirmada: boolean;
  politicaNulos: 'pendente' | 'separar' | 'preservar';
  tamanhoLote: number;
  espacoLivreConfirmadoBytes: number | null;
}

// Strict RFC-style quoting; no external dependency and no coercion of malformed CSV.
function csvRecords(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [],
    cell = '',
    quoted = false,
    closed = false;
  const finishCell = () => {
    record.push(cell);
    cell = '';
    closed = false;
  };
  const finishRecord = () => {
    finishCell();
    records.push(record);
    record = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        check(c !== '\n' && c !== '\r', 'CSV não admite campos multilinha');
        cell += c;
      }
    } else if (c === ',') finishCell();
    else if (c === '\n' || c === '\r') {
      if (c === '\r') {
        check(text[i + 1] === '\n', 'Quebra de linha CSV inválida');
        i++;
      }
      finishRecord();
    } else if (c === '"') {
      check(!cell && !closed, 'Aspas CSV inválidas');
      quoted = true;
    } else {
      check(!closed, 'Conteúdo após aspas CSV');
      cell += c;
    }
  }
  check(!quoted, 'Campo CSV com aspas não encerradas');
  if (cell || closed || record.length) finishRecord();
  return records;
}

function utcTimestamp(raw: string): string {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(
    raw,
  );
  check(match, 'Timestamp deve ser UTC com precisão máxima de milissegundos');
  const normalized = `${match[1]}.${(match[2] ?? '').padEnd(3, '0')}Z`;
  const date = new Date(normalized);
  check(
    Number.isFinite(date.getTime()) && date.toISOString() === normalized,
    'Timestamp de calendário inválido',
  );
  return normalized;
}
const bounds: Record<(typeof measurementFields)[number], [number, number]> = {
  temperatura: [-50, 65],
  umidade: [0, 100],
  umidade_solo: [0, 100],
  luminosidade: [0, Infinity],
  precipitacao: [0, Infinity],
  pressao: [0, Infinity],
};
const allNull = (row: Values) =>
  measurementFields.every((field) => row[field] === null);
const key = (sensorId: number, timestamp: string) =>
  JSON.stringify([sensorId, timestamp]);

export function parseHistory(
  bytes: Uint8Array,
  expectedSha256: string,
): HistorySource {
  check(
    /^[a-f0-9]{64}$/.test(expectedSha256),
    'SHA-256 esperado deve conter 64 caracteres hexadecimais',
  );
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  check(sha256 === expectedSha256, 'SHA-256 do CSV diverge da referência');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new HistoryConflict('CSV deve estar em UTF-8 válido');
  }
  const records = csvRecords(text.replace(/^\uFEFF/, ''));
  const header = records.shift();
  check(
    header &&
      header.length === csvFields.length &&
      new Set(header).size === header.length &&
      csvFields.every((f) => header.includes(f)),
    'Cabeçalho CSV incompleto, duplicado ou desconhecido',
  );
  check(
    records.length > 0 && records.length <= 100000,
    'CSV vazio ou acima do limite de segurança de 100000 linhas',
  );
  const seen = new Set<string>();
  const rows = records.map((record, index): HistoryRow => {
    check(
      record.length === header.length,
      `Quantidade de colunas inválida na linha ${index + 2}`,
    );
    const raw = Object.fromEntries(header.map((name, i) => [name, record[i]]));
    check(
      /^[A-Z0-9-]+$/.test(raw.sensor_codigo) &&
        /^[A-Z0-9-]+$/.test(raw.talhao_codigo),
      'Código oficial inválido',
    );
    check(
      raw.tipo === 'estacao_climatica' || raw.tipo === 'sonda_solo',
      'Tipo físico inválido',
    );
    const timestamp = utcTimestamp(raw.data_hora);
    const sourceKey = JSON.stringify([raw.sensor_codigo, timestamp]);
    check(
      !seen.has(sourceKey),
      `Duplicidade no CSV: ${raw.sensor_codigo}/${timestamp}`,
    );
    seen.add(sourceKey);
    const values = Object.fromEntries(
      measurementFields.map((field) => {
        const cell = field === 'pressao' ? '' : raw[field];
        if (cell === '') return [field, null];
        check(
          /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(cell),
          `Número inválido: linha ${index + 2}/${field}`,
        );
        const value = Number(cell);
        check(
          Number.isFinite(value) &&
            value >= bounds[field][0] &&
            value <= bounds[field][1] &&
            (!Number.isInteger(value) || Number.isSafeInteger(value)),
          `Valor fora dos limites/precisão: linha ${index + 2}/${field}`,
        );
        check(
          value !== 0 || !/[1-9]/.test(cell.split(/[eE]/)[0]),
          'Número pequeno demais para double precision; conversão para zero bloqueada',
        );
        return [field, value];
      }),
    ) as Values;
    check(
      raw.tipo === 'sonda_solo'
        ? measurementFields
            .filter((f) => f !== 'umidade_solo')
            .every((f) => values[f] === null)
        : values.umidade_solo === null,
      'Telemetria incompatível com o tipo físico',
    );
    return {
      line: index + 2,
      sensorCodigo: raw.sensor_codigo,
      talhaoCodigo: raw.talhao_codigo,
      tipo: raw.tipo,
      timestamp,
      ...values,
    };
  });
  return { sha256, bytes: bytes.length, rows };
}
export async function loadHistory(file: string, expectedSha256: string) {
  const bytes = await readFile(file);
  check(
    bytes.length <= 32 * 1024 * 1024,
    'CSV acima do limite de memória de 32 MiB',
  );
  return parseHistory(bytes, expectedSha256);
}
export function summarizeHistory(source: HistorySource) {
  return {
    sha256: source.sha256,
    bytes: source.bytes,
    registros: source.rows.length,
    sensores: new Set(source.rows.map((r) => r.sensorCodigo)).size,
    talhoes: new Set(source.rows.map((r) => r.talhaoCodigo)).size,
    estacoes: source.rows.filter((r) => r.tipo === 'estacao_climatica').length,
    sondas: source.rows.filter((r) => r.tipo === 'sonda_solo').length,
    completamenteNulos: source.rows.filter(allNull).length,
    inicioUTC: source.rows.reduce(
      (a, r) => (r.timestamp < a ? r.timestamp : a),
      source.rows[0].timestamp,
    ),
    fimUTC: source.rows.reduce(
      (a, r) => (r.timestamp > a ? r.timestamp : a),
      source.rows[0].timestamp,
    ),
    precisao:
      'Timestamp UTC até 3 casas; números finitos sem arredondamento adicional, conforme Float/double precision existente. CSV original preserva a representação decimal.',
  };
}

export interface HistoryDevice {
  id: number;
  codigo: string;
  modelo: string;
  status: string;
  talhao: {
    id: number;
    codigo: string | null;
    status: string;
    propriedade_id: number;
    propriedade: { empresa_id: number; status: string };
  };
  sensores: {
    id: number;
    tipo: string;
    unidade_medida: string;
    status: string;
  }[];
}
export interface ExistingHistory extends Values {
  sensor_id: number;
  timestamp: string;
}
function historyMappings(
  source: HistorySource,
  sources: Sources,
  manifest: Manifest,
  devices: HistoryDevice[],
) {
  validateSources(sources);
  check(
    manifest.demonstrativo === true &&
      manifest.sensorIdentity === 'codigo-oficial-em-Dispositivo.codigo',
    'Manifesto não reconhece identidade oficial',
  );
  check(
    new Set(manifest.sensores.map((s) => s.codigo)).size ===
      manifest.sensores.length &&
      new Set(manifest.fazendas.map((f) => f.fazendaId)).size ===
        manifest.fazendas.length,
    'Manifesto com correspondências duplicadas',
  );
  const maps = new Map<string, number>(),
    blockers: string[] = [];
  for (const code of new Set(source.rows.map((r) => r.sensorCodigo))) {
    const official = sources.sensores.filter((s) => s.codigo === code);
    check(official.length === 1, `Sensor ausente/ambíguo na fonte: ${code}`);
    check(
      source.rows
        .filter((r) => r.sensorCodigo === code)
        .every(
          (r) =>
            r.talhaoCodigo === official[0].talhao_codigo &&
            r.tipo === official[0].tipo,
        ),
      `Sensor/talhão/tipo divergente no CSV: ${code}`,
    );
    const meta = manifest.sensores.filter((s) => s.codigo === code);
    check(meta.length === 1, `Sensor ausente/ambíguo no manifesto: ${code}`);
    const candidates = devices.filter(
      (d) => d.codigo.trim().toUpperCase() === code,
    );
    check(candidates.length <= 1, `Dispositivo ambíguo: ${code}`);
    if (!candidates.length) {
      blockers.push(`Dispositivo ainda não cadastrado: ${code}`);
      continue;
    }
    const d = candidates[0],
      s = d.sensores[0];
    check(
      d.codigo === code &&
        d.talhao.codigo === official[0].talhao_codigo &&
        d.sensores.length === 1 &&
        s,
      `Identidade/vínculo ambíguo: ${code}`,
    );
    const farm = manifest.fazendas.find(
      (f) => f.fazendaId === official[0].fazenda_id,
    );
    if (
      !farm ||
      !Number.isInteger(farm.propriedadeId) ||
      !Number.isInteger(farm.empresaId) ||
      farm.propriedadeId < 1 ||
      farm.empresaId < 1
    ) {
      blockers.push(
        `Mapa de propriedade/empresa pendente: fazenda ${official[0].fazenda_id}`,
      );
      continue;
    }
    check(
      d.talhao.propriedade_id === farm.propriedadeId &&
        d.talhao.propriedade.empresa_id === farm.empresaId,
      `Propriedade/empresa divergente: ${code}`,
    );
    check(
      d.modelo === meta[0].modelo &&
        s.tipo === meta[0].tipoSensor &&
        s.unidade_medida === meta[0].unidadeMedida &&
        d.status === meta[0].statusDispositivo &&
        s.status === meta[0].statusSensor,
      `Modelo/tipo lógico/unidade/status divergente: ${code}`,
    );
    check(
      [d.status, s.status, d.talhao.status, d.talhao.propriedade.status].every(
        (status) => status.toLowerCase() === 'ativo',
      ),
      `Cadastro inativo: ${code}`,
    );
    maps.set(code, s.id);
  }
  check(
    new Set(maps.values()).size === maps.size,
    'Códigos distintos resolvem para o mesmo Sensor',
  );
  return { maps, blockers: [...new Set(blockers)] };
}

export function planHistory(
  source: HistorySource,
  maps: Map<string, number>,
  existing: ExistingHistory[],
  policy: HistoryConfig['politicaNulos'],
) {
  check(
    policy !== 'pendente' || !source.rows.some(allNull),
    'Política de registros totalmente nulos pendente',
  );
  const included = source.rows.filter(
    (r) => policy !== 'separar' || !allNull(r),
  );
  const wanted = new Set(
    included.map((r) => key(maps.get(r.sensorCodigo)!, r.timestamp)),
  );
  const previous = new Map<string, ExistingHistory>();
  for (const row of existing) {
    const k = key(row.sensor_id, row.timestamp);
    if (!wanted.has(k)) continue;
    check(
      !previous.has(k),
      'Duplicidade preexistente para sensor e timestamp do CSV',
    );
    previous.set(k, row);
  }
  const create: Prisma.MedicaoCreateManyInput[] = [];
  let reuse = 0;
  for (const row of included) {
    const sensorId = maps.get(row.sensorCodigo);
    check(
      Number.isInteger(sensorId),
      `Sensor não resolvido: ${row.sensorCodigo}`,
    );
    const old = previous.get(key(sensorId!, row.timestamp));
    if (old) {
      check(
        measurementFields.every((f) => old[f] === row[f]),
        `Medição existente divergente: ${row.sensorCodigo}/${row.timestamp}`,
      );
      reuse++;
    } else
      create.push({
        sensor_id: sensorId!,
        data_hora: new Date(row.timestamp),
        ...Object.fromEntries(measurementFields.map((f) => [f, row[f]])),
      });
  }
  return {
    create,
    reuse,
    separated: policy === 'separar' ? source.rows.filter(allNull) : [],
  };
}

export function validateHistoryExecution(
  config: HistoryConfig,
  apply: boolean,
  confirmation?: string,
) {
  check(
    config?.version === 1 &&
      config.demonstrativo === true &&
      typeof config.autorizarEscrita === 'boolean' &&
      typeof config.procedenciaConfirmada === 'boolean',
    'Configuração histórica inválida',
  );
  check(
    /^[a-f0-9]{64}$/.test(config.sha256Esperado),
    'SHA-256 esperado deve ter 64 caracteres',
  );
  check(
    ['pendente', 'separar', 'preservar'].includes(config.politicaNulos),
    'Política de nulos inválida',
  );
  check(
    Number.isInteger(config.tamanhoLote) &&
      config.tamanhoLote >= 1 &&
      config.tamanhoLote <= 1000,
    'Lote deve ter entre 1 e 1000 registros',
  );
  check(
    config.espacoLivreConfirmadoBytes === null ||
      (Number.isSafeInteger(config.espacoLivreConfirmadoBytes) &&
        config.espacoLivreConfirmadoBytes >= 0),
    'Espaço livre inválido',
  );
  if (apply)
    check(
      config.autorizarEscrita &&
        config.procedenciaConfirmada &&
        config.politicaNulos !== 'pendente' &&
        config.espacoLivreConfirmadoBytes !== null &&
        confirmation === HISTORY_CONFIRMATION,
      'Aplicação exige autorização, procedência, política de nulos, espaço confirmado e confirmação independente',
    );
}

export async function importHistory(
  client: Pick<PrismaClient, '$transaction'>,
  source: HistorySource,
  sources: Sources,
  manifest: Manifest,
  config: HistoryConfig,
  options: { apply?: boolean; confirmation?: string } = {},
) {
  const apply = options.apply === true;
  validateHistoryExecution(config, apply, options.confirmation);
  check(
    source.sha256 === config.sha256Esperado,
    'Fonte histórica diverge da configuração',
  );
  return client.$transaction(
    async (tx) => {
      // No unique constraint exists on (sensor_id,data_hora). This broad lock also
      // serializes non-cooperating API inserts; READ COMMITTED refreshes after waits.
      if (apply) {
        await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
        await tx.$executeRaw`LOCK TABLE public."Propriedade", public."Talhao", public."Dispositivo", public."Sensor" IN SHARE MODE`;
        await tx.$executeRaw`LOCK TABLE public."Medicao" IN SHARE ROW EXCLUSIVE MODE`;
      } else await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$executeRaw`SET LOCAL TIME ZONE 'UTC'`;
      const storage = (
        await tx.$queryRaw<
          {
            database_bytes: bigint;
            medicao_bytes: bigint;
            medicao_rows: bigint;
          }[]
        >(
          Prisma.sql`SELECT pg_database_size(current_database()) AS database_bytes, pg_total_relation_size('public."Medicao"') AS medicao_bytes, (SELECT count(*) FROM public."Medicao") AS medicao_rows`,
        )
      )[0];
      const columns = await tx.$queryRaw<
        {
          column_name: string;
          data_type: string;
          datetime_precision: number | null;
          is_nullable: string;
        }[]
      >(
        Prisma.sql`SELECT column_name,data_type,datetime_precision,is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='Medicao'`,
      );
      check(
        columns.some(
          (c) =>
            c.column_name === 'data_hora' &&
            c.data_type === 'timestamp without time zone' &&
            c.datetime_precision === 3,
        ) &&
          measurementFields.every((f) =>
            columns.some(
              (c) =>
                c.column_name === f &&
                c.data_type === 'double precision' &&
                c.is_nullable === 'YES',
            ),
          ),
        'Schema de Medicao incompatível; não há adaptação automática',
      );
      const triggers = await tx.$queryRaw<{ name: string }[]>(
        Prisma.sql`SELECT tgname AS name FROM pg_trigger WHERE tgrelid='public."Medicao"'::regclass AND NOT tgisinternal AND tgenabled <> 'D' UNION ALL SELECT rulename AS name FROM pg_rules WHERE schemaname='public' AND tablename='Medicao' AND rulename <> '_RETURN'`,
      );
      const devices = await tx.dispositivo.findMany({
        include: { sensores: true, talhao: { include: { propriedade: true } } },
      });
      const { maps, blockers } = historyMappings(
        source,
        sources,
        manifest,
        devices,
      );
      if (!config.procedenciaConfirmada)
        blockers.push('Referência SHA-256 oficial ainda não confirmada');
      if (source.rows.some(allNull) && config.politicaNulos === 'pendente')
        blockers.push('Tratamento de registros totalmente nulos pendente');
      if (triggers.length)
        blockers.push(
          'Triggers ou regras de usuário em Medicao exigem revisão antes de evitar efeitos retroativos',
        );
      if (config.espacoLivreConfirmadoBytes === null)
        blockers.push(
          'Espaço livre do plano Aiven não confirmado; tamanho do banco não informa cota livre',
        );
      let plan: ReturnType<typeof planHistory> | null = null;
      if (
        maps.size === new Set(source.rows.map((r) => r.sensorCodigo)).size &&
        config.politicaNulos !== 'pendente'
      ) {
        const summary = summarizeHistory(source);
        const existing = await tx.$queryRaw<ExistingHistory[]>(
          Prisma.sql`SELECT sensor_id,to_char(data_hora,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS timestamp,temperatura,umidade,umidade_solo,luminosidade,precipitacao,pressao FROM public."Medicao" WHERE sensor_id IN (${Prisma.join([...maps.values()])}) AND data_hora >= ${summary.inicioUTC}::timestamp AND data_hora <= ${summary.fimUTC}::timestamp LIMIT 200001`,
        );
        check(
          existing.length <= 200000,
          'Mais de 200000 medições existentes no intervalo; revisar estratégia antes de continuar',
        );
        plan = planHistory(source, maps, existing, config.politicaNulos);
      }
      // Explicit operational budget, not a claim about actual disk allocation:
      // 4 KiB per new row plus 64 MiB reserve for WAL/index/page overhead.
      const budget = plan
        ? plan.create.length
          ? plan.create.length * 4096 + 64 * 1024 * 1024
          : 0
        : null;
      if (
        budget !== null &&
        config.espacoLivreConfirmadoBytes !== null &&
        config.espacoLivreConfirmadoBytes < budget
      )
        blockers.push(
          'Espaço livre confirmado abaixo do orçamento de segurança',
        );
      if (apply)
        check(
          blockers.length === 0 && plan,
          `Histórico bloqueado: ${blockers.join('; ')}`,
        );
      let inserted = 0;
      if (apply && plan)
        for (let i = 0; i < plan.create.length; i += config.tamanhoLote) {
          const batch = plan.create.slice(i, i + config.tamanhoLote);
          const result = await tx.medicao.createMany({ data: batch });
          check(
            result.count === batch.length,
            'Inserção incompleta; transação será revertida',
          );
          inserted += result.count;
        }
      return {
        modo: apply ? 'apply' : 'dry-run',
        fonte: summarizeHistory(source),
        politicaNulos: config.politicaNulos,
        bloqueios: blockers,
        pronto: blockers.length === 0 && plan !== null,
        correspondencias: [...maps].map(([codigo, sensorId]) => ({
          codigo,
          sensorId,
        })),
        aCriar: plan?.create.length ?? null,
        reutilizar: plan?.reuse ?? null,
        inseridos: inserted,
        completamenteNulos: source.rows.filter(allNull).map((r) => ({
          linha: r.line,
          sensorCodigo: r.sensorCodigo,
          timestamp: r.timestamp,
        })),
        separados: plan?.separated.length ?? null,
        armazenamento: {
          databaseBytes: storage.database_bytes.toString(),
          medicaoBytes: storage.medicao_bytes.toString(),
          medicaoRows: storage.medicao_rows.toString(),
          espacoLivreConfirmadoBytes: config.espacoLivreConfirmadoBytes,
          orcamentoSegurancaBytes: budget,
          orcamentoTetoArquivoBytes:
            source.rows.length * 4096 + 64 * 1024 * 1024,
          orcamentoTetoSemNulosBytes:
            source.rows.filter((r) => !allNull(r)).length * 4096 +
            64 * 1024 * 1024,
          aviso:
            'Orçamento heurístico de segurança; cota livre precisa ser conferida no painel Aiven imediatamente antes da aplicação.',
        },
        lote: config.tamanhoLote,
        atomicidade:
          'Todos os lotes na mesma transação; nenhum update, skipDuplicates ou alerta. Falha reverte todas as linhas; sequências podem deixar lacunas.',
      };
    },
    {
      isolationLevel: apply
        ? Prisma.TransactionIsolationLevel.ReadCommitted
        : Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: 180000,
      maxWait: 10000,
    },
  );
}
