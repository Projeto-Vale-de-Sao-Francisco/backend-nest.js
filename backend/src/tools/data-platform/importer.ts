import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { rememberImportFailure } from './import-diagnostics.js';

export class ImportConflict extends Error {}
const fail = (message: string): never => { throw new ImportConflict(message); };
const check: (condition: unknown, message: string) => asserts condition = (condition, message) => { if (!condition) fail(message); };
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const id = (v: unknown): v is number => Number.isInteger(v) && Number(v) > 0 && Number(v) <= 2147483647;
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const coord = (v: unknown, max: number) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max;
const code = (v: unknown): v is string => text(v) && v === v.trim().toUpperCase();
const date = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const utc = (v: string) => new Date(`${v}T00:00:00.000Z`);
const sameDate = (a: Date | null, b: string) => a !== null && a.getTime() === utc(b).getTime();
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export interface Farm { id: number; nome: string; municipio: string; uf: string; area_total_ha: number; produtor: string; status: string; latitude: number; longitude: number }
export interface Plot { codigo: string; fazenda_id: number; nome: string; cultura: string; variedade: string; data_plantio_atual: string; previsao_colheita_atual: string; estagio: string; poligono: { type: string; coordinates: number[][][] }; ph_referencia: number }
export interface SourceSensor { codigo: string; talhao_codigo: string; fazenda_id: number; tipo: string; latitude: number; longitude: number; offline_atual: boolean; bateria: number; sinal_dbm: number; firmware: string }
export interface Sources { fazendas: Farm[]; talhoes: Plot[]; sensores: SourceSensor[] }

// All supplemental values are operator-reviewed inputs, never inferred defaults.
export interface Manifest {
  version: 1;
  demonstrativo: true;
  sensorIdentity: 'codigo-oficial-em-Dispositivo.codigo';
  fazendas: { fazendaId: number; propriedadeId: number; empresaId: number; unidadeArea: 'ha' }[];
  culturas: { nome: string; variedade: string; culturaId: number }[];
  talhoes: { codigo: string; areaHa: number }[];
  sensores: { codigo: string; modelo: string; tipoSensor: string; unidadeMedida: string; statusDispositivo: 'ativo' | 'inativo'; statusSensor: 'ativo' | 'inativo' }[];
}

function unique<T>(rows: T[], key: (row: T) => unknown, label: string) {
  check(new Set(rows.map(key)).size === rows.length, `Duplicidade: ${label}`);
}
function exactKeys(rows: unknown[], expected: unknown[], label: string) {
  check(rows.length === expected.length && rows.every((key) => expected.includes(key)), `Mapeamento incompleto ou excedente: ${label}`);
}
const cultureKey = (nome: string, variedade: string) => JSON.stringify([nome, variedade]);

export function polygon(plot: Plot): number[][] {
  const geo = plot.poligono;
  check(geo?.type === 'Polygon' && Array.isArray(geo.coordinates) && geo.coordinates.length === 1, `Polígono não suportado: ${plot.codigo}`);
  const ring = geo.coordinates[0];
  check(Array.isArray(ring) && ring.length >= 4 && sameJson(ring[0], ring.at(-1)), `Anel não fechado: ${plot.codigo}`);
  check(ring.every((p) => Array.isArray(p) && p.length === 2 && coord(p[0], 180) && coord(p[1], 90)), `Coordenadas inválidas: ${plot.codigo}`);
  check(new Set(ring.map((p) => JSON.stringify(p))).size >= 3, `Polígono degenerado: ${plot.codigo}`);
  // Source GeoJSON is [longitude, latitude]; the lot API stores [latitude, longitude].
  return ring.map(([longitude, latitude]) => [latitude, longitude]);
}

export function validateSources(s: Sources): void {
  check(s && Array.isArray(s.fazendas) && s.fazendas.length && Array.isArray(s.talhoes) && s.talhoes.length && Array.isArray(s.sensores) && s.sensores.length, 'Arquivos de origem vazios ou inválidos');
  for (const f of s.fazendas) check(id(f.id) && [f.nome, f.municipio, f.uf, f.produtor].every(text) && f.status === 'Ativa' && positive(f.area_total_ha) && coord(f.latitude, 90) && coord(f.longitude, 180), 'Fazenda inválida ou status sem política');
  unique(s.fazendas, (f) => f.id, 'fazenda.id');
  for (const t of s.talhoes) {
    check(code(t.codigo) && s.fazendas.some((f) => f.id === t.fazenda_id) && [t.nome, t.cultura, t.variedade, t.estagio].every(text) && date(t.data_plantio_atual) && date(t.previsao_colheita_atual) && t.previsao_colheita_atual >= t.data_plantio_atual && typeof t.ph_referencia === 'number' && Number.isFinite(t.ph_referencia), `Talhão inválido: ${t.codigo}`);
    polygon(t);
  }
  unique(s.talhoes, (t) => t.codigo, 'talhao.codigo');
  for (const sensor of s.sensores) {
    const t = s.talhoes.find((p) => p.codigo === sensor.talhao_codigo);
    check(code(sensor.codigo) && t && t.fazenda_id === sensor.fazenda_id && ['estacao_climatica', 'sonda_solo'].includes(sensor.tipo) && coord(sensor.latitude, 90) && coord(sensor.longitude, 180) && typeof sensor.offline_atual === 'boolean' && typeof sensor.bateria === 'number' && sensor.bateria >= 0 && sensor.bateria <= 100 && Number.isFinite(sensor.sinal_dbm) && text(sensor.firmware), `Sensor inválido ou vínculo inconsistente: ${sensor.codigo}`);
  }
  unique(s.sensores, (sensor) => sensor.codigo, 'sensor.codigo');
}

export async function loadSources(directory: string): Promise<Sources> {
  const read = async <T>(file: string): Promise<T[]> => {
    const content = (await readFile(join(directory, file), 'utf8')).replace(/^\uFEFF/, '').trim();
    // The official .json files are JSON Lines, not JSON arrays.
    return content.startsWith('[') ? JSON.parse(content) as T[] : content.split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line) as T);
  };
  const [fazendas, talhoes, sensores] = await Promise.all([read<Farm>('fazendas.json'), read<Plot>('talhoes.json'), read<SourceSensor>('sensores.json')]);
  const s = { fazendas, talhoes, sensores };
  validateSources(s);
  return s;
}

function validateManifest(s: Sources, m: Manifest) {
  check(m?.version === 1 && m.demonstrativo === true && m.sensorIdentity === 'codigo-oficial-em-Dispositivo.codigo', 'Manifesto deve reconhecer cadastro demonstrativo e identidade física dos sensores');
  for (const field of ['fazendas', 'culturas', 'talhoes', 'sensores'] as const) check(Array.isArray(m[field]), `Lista ausente no manifesto: ${field}`);
  unique(m.fazendas, (f) => f.fazendaId, 'mapa.fazendaId');
  unique(m.fazendas, (f) => f.propriedadeId, 'mapa.propriedadeId');
  unique(m.culturas, (c) => cultureKey(c.nome, c.variedade), 'mapa.cultura/variedade');
  unique(m.culturas, (c) => c.culturaId, 'mapa.culturaId');
  unique(m.talhoes, (t) => t.codigo, 'mapa.talhao');
  unique(m.sensores, (sensor) => sensor.codigo, 'mapa.sensor');
  exactKeys(m.fazendas.map((f) => f.fazendaId), s.fazendas.map((f) => f.id), 'fazendas');
  exactKeys(m.culturas.map((c) => cultureKey(c.nome, c.variedade)), [...new Set(s.talhoes.map((t) => cultureKey(t.cultura, t.variedade)))], 'culturas');
  exactKeys(m.talhoes.map((t) => t.codigo), s.talhoes.map((t) => t.codigo), 'talhoes');
  exactKeys(m.sensores.map((sensor) => sensor.codigo), s.sensores.map((sensor) => sensor.codigo), 'sensores');
  for (const f of m.fazendas) check(id(f.propriedadeId) && id(f.empresaId) && f.unidadeArea === 'ha', 'Propriedade, empresa e unidade ha devem ser confirmadas');
  for (const c of m.culturas) check(id(c.culturaId), 'culturaId deve ser informado');
  for (const t of m.talhoes) check(positive(t.areaHa), `Área ausente/inválida (ha): ${t.codigo}`);
  for (const sensor of m.sensores) check([sensor.modelo, sensor.tipoSensor, sensor.unidadeMedida].every(text) && ['ativo', 'inativo'].includes(sensor.statusDispositivo) && ['ativo', 'inativo'].includes(sensor.statusSensor), `Metadados obrigatórios ausentes: ${sensor.codigo}`);
}

export interface Snapshot {
  empresas: { id: number }[];
  propriedades: { id: number; empresa_id: number; nome: string; municipio: string; estado: string; area_total: number; latitude: number | null; longitude: number | null; status: string }[];
  culturas: { id: number; nome: string; variedade: string | null }[];
  talhoes: { id: number; codigo: string | null; propriedade_id: number; nome: string; area: number; poligono: unknown; status: string; culturas: { cultura_id: number; data_plantio: Date; status: string; colheitas: { data_prevista: Date | null; data_realizada: Date | null; status: string }[] }[] }[];
  dispositivos: { id: number; codigo: string; talhao_id: number; modelo: string; status: string; sensores: { id: number; tipo: string; unidade_medida: string; status: string }[] }[];
}
export interface Plan {
  talhoes: { codigo: string; data: Prisma.TalhaoUncheckedCreateInput }[];
  dispositivos: { codigo: string; talhaoCodigo: string; data: Omit<Prisma.DispositivoUncheckedCreateInput, 'talhao_id'> }[];
  correspondencias: { fazendaId: number; propriedadeId: number; empresaId: number; unidadeArea: 'ha' }[];
}

export function planImport(s: Sources, m: Manifest, db: Snapshot): Plan {
  validateSources(s); validateManifest(s, m);
  const plan: Plan = { talhoes: [], dispositivos: [], correspondencias: m.fazendas };
  for (const f of s.fazendas) {
    const mapping = m.fazendas.find((row) => row.fazendaId === f.id)!;
    const property = db.propriedades.find((row) => row.id === mapping.propriedadeId);
    check(db.empresas.some((e) => e.id === mapping.empresaId) && property && property.empresa_id === mapping.empresaId, `Empresa/propriedade não encontrada ou vínculo divergente: fazenda ${f.id}`);
    check(property.nome === f.nome && property.municipio === f.municipio && property.estado === f.uf && property.area_total === f.area_total_ha && property.latitude === f.latitude && property.longitude === f.longitude && property.status === 'ativo', `Propriedade divergente da origem: fazenda ${f.id}. Nenhuma correção automática.`);
  }
  for (const c of m.culturas) {
    const candidates = db.culturas.filter((row) => row.nome === c.nome && row.variedade === c.variedade);
    check(candidates.length === 1 && candidates[0].id === c.culturaId, `Cultura/variedade ausente, ambígua ou divergente: ${c.nome}/${c.variedade}`);
  }
  for (const t of s.talhoes) {
    const mapping = m.fazendas.find((f) => f.fazendaId === t.fazenda_id)!;
    const area = m.talhoes.find((row) => row.codigo === t.codigo)!.areaHa;
    const farm = s.fazendas.find((f) => f.id === t.fazenda_id)!;
    check(area <= farm.area_total_ha, `Área do talhão excede propriedade: ${t.codigo}`);
    const culturaId = m.culturas.find((c) => c.nome === t.cultura && c.variedade === t.variedade)!.culturaId;
    const data = { codigo: t.codigo, propriedade_id: mapping.propriedadeId, nome: t.nome, area, poligono: polygon(t), status: 'ativo' };
    const candidates = db.talhoes.filter((row) => row.codigo?.trim().toUpperCase() === t.codigo);
    check(candidates.length <= 1, `Código de talhão ambíguo: ${t.codigo}`);
    const existing = candidates[0];
    // A name match is a conflict, never an automatic assignment to a legacy plot.
    check(!db.talhoes.some((row) => row.id !== existing?.id && row.propriedade_id === mapping.propriedadeId && row.nome.trim().toLowerCase() === t.nome.trim().toLowerCase()), `Talhão homônimo sem correspondência segura: ${t.codigo}`);
    if (existing) {
      check(existing.codigo === data.codigo && existing.propriedade_id === data.propriedade_id && existing.nome === data.nome && existing.area === area && existing.status === data.status && sameJson(existing.poligono, data.poligono), `Talhão existente divergente: ${t.codigo}`);
      check(existing.culturas.length === 1, `Plantio ausente/ambíguo: ${t.codigo}`);
      const planting = existing.culturas[0];
      check(planting.cultura_id === culturaId && sameDate(planting.data_plantio, t.data_plantio_atual) && planting.status === 'ativo' && planting.colheitas.length === 1 && sameDate(planting.colheitas[0].data_prevista, t.previsao_colheita_atual) && planting.colheitas[0].data_realizada === null && planting.colheitas[0].status === 'PLANEJADA', `Plantio/previsão divergente: ${t.codigo}`);
    } else {
      plan.talhoes.push({ codigo: t.codigo, data: { ...data, culturas: { create: { cultura_id: culturaId, data_plantio: utc(t.data_plantio_atual), status: 'ativo', colheitas: { create: { data_prevista: utc(t.previsao_colheita_atual), status: 'PLANEJADA' } } } } } });
    }
  }
  for (const sensor of s.sensores) {
    const meta = m.sensores.find((row) => row.codigo === sensor.codigo)!;
    const lot = db.talhoes.find((row) => row.codigo === sensor.talhao_codigo);
    const candidates = db.dispositivos.filter((row) => row.codigo.trim().toUpperCase() === sensor.codigo);
    check(candidates.length <= 1, `Código de dispositivo ambíguo: ${sensor.codigo}`);
    const existing = candidates[0];
    if (existing) {
      check(existing.codigo === sensor.codigo && lot && existing.talhao_id === lot.id && existing.modelo === meta.modelo && existing.status === meta.statusDispositivo && existing.sensores.length === 1, `Dispositivo/vínculo divergente: ${sensor.codigo}`);
      const child = existing.sensores[0];
      check(child.tipo === meta.tipoSensor && child.unidade_medida === meta.unidadeMedida && child.status === meta.statusSensor, `Sensor existente divergente: ${sensor.codigo}`);
    } else {
      plan.dispositivos.push({ codigo: sensor.codigo, talhaoCodigo: sensor.talhao_codigo, data: { codigo: sensor.codigo, modelo: meta.modelo, status: meta.statusDispositivo, sensores: { create: { tipo: meta.tipoSensor, unidade_medida: meta.unidadeMedida, status: meta.statusSensor } } } });
    }
  }
  return plan;
}

async function snapshot(tx: Prisma.TransactionClient): Promise<Snapshot> {
  const [empresas, propriedades, culturas, talhoes, dispositivos] = await Promise.all([
    tx.empresa.findMany({ select: { id: true } }), tx.propriedade.findMany(), tx.cultura.findMany({ select: { id: true, nome: true, variedade: true } }),
    tx.talhao.findMany({ include: { culturas: { include: { colheitas: true } } } }), tx.dispositivo.findMany({ include: { sensores: true } }),
  ]);
  return { empresas, propriedades, culturas, talhoes, dispositivos };
}

export async function importCatalog(client: PrismaClient, s: Sources, m: Manifest, dryRun = true) {
  // Input validation happens before any database access; all conflicts are planned before any insert.
  const started = performance.now();
  let stage = 'validation', codigo: string | undefined, stageStarted = started;
  const mark = (next: string, code?: string) => { stage = next; codigo = code; stageStarted = performance.now(); };
  try {
    validateSources(s); validateManifest(s, m);
    mark('transaction-start');
    return await client.$transaction(async (tx) => {
      mark('snapshot');
      const state = await snapshot(tx);
      mark('plan');
      const plan = planImport(s, m, state);
      const lotIds = new Map(state.talhoes.filter((t) => t.codigo).map((t) => [t.codigo!, t.id]));
      const sensorIds = new Map(state.dispositivos.map((d) => [d.codigo, { dispositivoId: d.id, sensorId: d.sensores[0]?.id ?? null }]));
      if (!dryRun) {
        for (const action of plan.talhoes) {
          mark('write-talhao-plantio-colheita', action.codigo);
          const created = await tx.talhao.create({ data: action.data });
          lotIds.set(action.codigo, created.id);
        }
        for (const action of plan.dispositivos) {
          mark('write-dispositivo-sensor', action.codigo);
          const talhaoId = lotIds.get(action.talhaoCodigo);
          check(talhaoId, `Referência de talhão não resolvida: ${action.talhaoCodigo}`);
          const created = await tx.dispositivo.create({ data: { ...action.data, talhao_id: talhaoId }, include: { sensores: true } });
          sensorIds.set(action.codigo, { dispositivoId: created.id, sensorId: created.sensores[0].id });
        }
      }
      mark('commit');
      return {
        dryRun, criacoes: { talhoes: plan.talhoes.length, plantios: plan.talhoes.length, previsoesColheita: plan.talhoes.length, dispositivos: plan.dispositivos.length, sensores: plan.dispositivos.length },
        fazendas: plan.correspondencias,
        talhoes: s.talhoes.map((t) => ({ codigo: t.codigo, id: lotIds.get(t.codigo) ?? null, fazendaId: t.fazenda_id, propriedadeId: m.fazendas.find((f) => f.fazendaId === t.fazenda_id)!.propriedadeId })),
        sensores: s.sensores.map((sensor) => ({ codigo: sensor.codigo, talhaoCodigo: sensor.talhao_codigo, ...(sensorIds.get(sensor.codigo) ?? { dispositivoId: null, sensorId: null }) })),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 60000 });
  } catch (error: unknown) {
    rememberImportFailure(error, { stage, codigo, elapsedMs: Math.round(performance.now() - started), stageElapsedMs: Math.round(performance.now() - stageStarted), transactionTimeoutMs: 60000 });
    throw error;
  }
}
