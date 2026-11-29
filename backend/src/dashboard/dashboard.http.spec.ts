import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../app.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';

type Row = Record<string, any>;
function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'AND') return value.every((part: Row) => matches(row, part));
    const actual = row?.[key];
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      if ('some' in value) return Array.isArray(actual) && actual.some((child) => matches(child, value.some));
      if ('not' in value) return actual !== value.not;
      if ('in' in value) return value.in.includes(actual);
      if ('equals' in value) return value.mode === 'insensitive' ? String(actual).toLowerCase() === value.equals.toLowerCase() : actual === value.equals;
      if ('gte' in value || 'lte' in value) return actual != null && (value.gte === undefined || actual >= value.gte) && (value.lte === undefined || actual <= value.lte);
      return matches(actual, value);
    }
    return actual === value;
  });
}
function project(row: Row, args: Row = {}): Row {
  if (!args.select && !args.include) return row;
  const result: Row = args.select ? {} : { ...row };
  for (const [field, selector] of Object.entries(args.select ?? args.include)) {
    if (!selector) continue;
    const value = row[field];
    if (selector === true || value == null) result[field] = value;
    else if (Array.isArray(value)) {
      const sub = selector as Row;
      result[field] = value.filter((item) => matches(item, sub.where)).map((item) => project(item, sub));
    } else result[field] = project(value, selector as Row);
  }
  return result;
}

describe('Dashboard HTTP (JWT e serviços reais, persistência simulada)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let rows: Record<string, Row[]>;
  let analytics: Row[];
  const db: Row = {};
  const paths = ['/dashboard/resumo', '/dashboard/historico', '/dashboard/indicadores'];
  function get(path: string, userId?: number) {
    const req = request(app.getHttpServer()).get(path);
    return userId === undefined ? req : req.set('Authorization', `Bearer ${jwt.sign({ sub: userId, tokenVersion: 0 })}`);
  }
  beforeAll(async () => {
    for (const model of ['usuario', 'usuario_Propriedade', 'propriedade', 'talhao', 'dispositivo', 'sensor', 'medicao', 'alerta']) {
      const filtered = (args: Row) => rows[model].filter((row) => matches(row, args.where));
      db[model] = {
        findMany: vi.fn(async (args: Row) => {
          let selected = filtered(args);
          for (const order of [...(args.orderBy ?? [])].reverse()) {
            const [field, direction] = Object.entries(order)[0];
            selected = selected.toSorted((a, b) => (a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0) * (direction === 'asc' ? 1 : -1));
          }
          return selected.slice(args.skip ?? 0, args.take ? (args.skip ?? 0) + args.take : undefined).map((row) => project(row, args));
        }),
        findFirst: vi.fn(async (args: Row) => (await db[model].findMany(args))[0] ?? null),
        findUnique: vi.fn(async (args: Row) => { const row = filtered(args)[0]; return row ? project(row, args) : null; }),
        count: vi.fn(async (args: Row) => filtered(args).length),
        aggregate: vi.fn(async (args: Row) => ({ _avg: Object.fromEntries(Object.keys(args._avg).map((field) => {
          const values = filtered(args).map((row) => row[field]).filter((v) => v !== null && v !== undefined);
          return [field, values.length ? values.reduce((sum, n) => sum + n, 0) / values.length : null];
        })) })),
        groupBy: vi.fn(async (args: Row) => {
          const values = filtered(args); const field = args.by[0];
          return [...new Set(values.map((row) => row[field]))].sort().map((value) => ({ [field]: value, _count: { _all: values.filter((row) => row[field] === value).length } }));
        }),
      };
    }
    db.$transaction = vi.fn(async (callback: (tx: Row) => unknown) => callback(db));
    db.$queryRaw = vi.fn(async (sql: Prisma.Sql) => analytics.filter((row) => !sql.values.length || sql.values.includes(row.talhao_codigo)));
    const secret = randomBytes(32).toString('hex');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(ConfigService).useValue({ getOrThrow: () => secret, get: (key: string, fallback?: unknown) => key === 'MERCADO_FONTES_ATIVAS' ? '' : fallback })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init(); jwt = app.get(JwtService);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    rows = { usuario: [], usuario_Propriedade: [], propriedade: [], talhao: [], dispositivo: [], sensor: [], medicao: [], alerta: [] };
    rows.usuario = ['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM', 'PROPRIETARIO', 'PROPRIETARIO', 'AGRONOMO'].map((tipo, i) => ({ id: i + 1, tipo, nome: 'Pessoa de teste', email: 'p@example.com', status: 'ATIVO', tokenVersion: 0 }));
    for (const userId of [2, 3, 4]) for (const propertyId of [101, 102]) rows.usuario_Propriedade.push({ usuario_id: userId, propriedade_id: propertyId, papel_vinculo: rows.usuario[userId - 1].tipo, status: 'ativo' });
    rows.usuario_Propriedade.push({ usuario_id: 5, propriedade_id: 101, papel_vinculo: 'PROPRIETARIO', status: 'ativo' }, { usuario_id: 7, propriedade_id: 202, papel_vinculo: 'PROPRIETARIO', status: 'inativo' }, { usuario_id: 8, propriedade_id: 303, papel_vinculo: 'AGRONOMO', status: 'ativo' });
    rows.propriedade = [101, 102, 202, 303].map((id) => ({ id, nome: `Propriedade ${id}`, talhoes: [] }));
    rows.talhao = [[11, 101, 'ativo', 'T-01', 1], [12, 101, 'inativo', 'T-02', 2], [21, 202, 'ativo', 'BV-03', 1]].map(([id, propertyId, status, codigo, cultureId]) => ({ id, propriedade_id: propertyId, propriedade: rows.propriedade.find((p) => p.id === propertyId), status, codigo, nome: `Talhão ${id}`, dispositivos: [], culturas: [{ id, cultura_id: cultureId, status: 'ativo', cultura: { id: cultureId, nome: 'Cultura teste', temperatura_min: 10, temperatura_max: 35, umidade_min: 20, umidade_max: 90 } }] }));
    rows.dispositivo = [[1, 11, 'ativo'], [2, 11, 'inativo'], [3, 12, 'ativo'], [4, 21, 'ativo']].map(([id, lotId, status]) => ({ id, talhao_id: lotId, status, codigo: `DISP-${id}`, talhao: rows.talhao.find((t) => t.id === lotId), sensores: [] }));
    rows.sensor = [[1, 1, 'ativo'], [2, 1, 'inativo'], [3, 2, 'ativo'], [4, 3, 'ativo'], [5, 4, 'ativo']].map(([id, deviceId, status]) => ({ id, dispositivo_id: deviceId, status, tipo: 'temperatura_umidade', unidade_medida: '°C, %', dispositivo: rows.dispositivo.find((d) => d.id === deviceId) }));
    for (const p of rows.propriedade) p.talhoes = rows.talhao.filter((t) => t.propriedade_id === p.id);
    for (const t of rows.talhao) t.dispositivos = rows.dispositivo.filter((d) => d.talhao_id === t.id);
    for (const d of rows.dispositivo) d.sensores = rows.sensor.filter((s) => s.dispositivo_id === d.id);
    rows.medicao = [
      { id: 1, sensor_id: 1, data_hora: new Date('2026-11-01T12:00:00Z'), temperatura: 25, umidade: 50, umidade_solo: 0 },
      { id: 2, sensor_id: 1, data_hora: new Date('2026-11-02T12:00:00Z'), temperatura: 30, umidade: 70, umidade_solo: 20 },
      { id: 3, sensor_id: 1, data_hora: new Date('2026-11-02T23:59:59.999Z'), temperatura: null, umidade: null, umidade_solo: null },
      { id: 4, sensor_id: 4, data_hora: new Date('2026-11-01T10:00:00Z'), temperatura: 18, umidade: 60, umidade_solo: null },
      { id: 5, sensor_id: 5, data_hora: new Date('2026-11-03T12:00:00Z'), temperatura: 60, umidade: 99, umidade_solo: 100 },
    ].map((m) => ({ ...m, luminosidade: null, precipitacao: 0, pressao: 1013, sensor: rows.sensor.find((s) => s.id === m.sensor_id) }));
    rows.alerta = [
      { id: 1, medicao_id: 1, nivel: 'ALERTA', status: 'ativo', data_hora: new Date('2026-11-01T12:00:00Z') },
      { id: 2, medicao_id: 2, nivel: 'CRITICO', status: 'ativo', data_hora: new Date('2026-11-02T12:00:00Z') },
      { id: 3, medicao_id: 3, nivel: 'CRITICO', status: 'resolvido', data_hora: new Date('2026-11-02T23:59:59.999Z') },
      { id: 4, medicao_id: 2, nivel: 'INFO', status: 'ativo', data_hora: new Date('2026-11-03T12:00:00Z') },
      { id: 5, medicao_id: 5, nivel: 'CRITICO', status: 'ativo', data_hora: new Date('2026-11-02T12:00:00Z') },
      { id: 6, medicao_id: 2, nivel: 'PERSONALIZADO', status: 'ativo', data_hora: new Date('2026-11-02T12:00:00Z') },
    ].map((a) => ({ ...a, medicao: rows.medicao.find((m) => m.id === a.medicao_id) }));
    analytics = ['T-01', 'T-02', 'BV-03', 'TI-02'].map((talhao_codigo) => ({ talhao_codigo, fazenda_id: 1n, nome: `Talhão ${talhao_codigo}`, cultura: 'Manga', variedade: 'Palmer', previsao_colheita_cadastro: '2026-12-08', data_plantio: '2026-07-12', indice_condicoes_adequadas_7d: new Prisma.Decimal('80.5'), horas_temp_fora_faixa_7d: 10n, horas_umid_fora_faixa_7d: 0n, temp_media_7d: 25.5, umidade_solo_7d: null, evolucao_condicoes_pp: -2.5, tendencia: 'piorando', dias_desde_plantio: 138, dias_ate_colheita_cadastro: 11, atualizado_em: new Date('2026-11-27T09:00:00.123Z') }));
  });
  afterAll(async () => { await app?.close(); });

  it.each(paths)('%s exige JWT e nega COMUM, sem vínculo e vínculo inativo', async (path) => {
    await get(path).expect(401);
    await get(path).set('x-pipeline-key', randomBytes(32).toString('hex')).expect(401);
    for (const id of [5, 6, 7]) await get(path, id).expect(403);
  });
  it.each([2, 3, 4])('usuário operacional %s recebe inventário e medições apenas de suas propriedades', async (userId) => {
    const result = await get('/dashboard/resumo', userId).expect(200);
    expect(result.body).toMatchObject({ total_propriedades: 2, total_talhoes: 2, talhoes_ativos: 1, total_dispositivos: 3, dispositivos_ativos: 2, total_sensores: 4, sensores_ativos: 2, total_leituras: 4, medias: { temperatura: 73 / 3, umidade: 60, umidade_solo: 10 }, ultima_comunicacao: '2026-11-02T23:59:59.999Z', alertas_ativos: 4 });
    expect(result.body.atual).toMatchObject({ medicao_id: 3, temperatura: null, sensor: { unidade_medida: '°C, %' }, talhao: { propriedade: { id: 101 } } });
  });
  it('ADMIN mantém acesso global e conta propriedades sem talhões', async () => {
    const result = await get('/dashboard/resumo', 1).expect(200);
    expect(result.body).toMatchObject({ total_propriedades: 4, total_talhoes: 3, total_dispositivos: 4, total_sensores: 5, total_leituras: 5, alertas_ativos: 5, atual: { medicao_id: 5 } });
    const empty = await get('/dashboard/resumo?propriedade_id=102', 2).expect(200);
    expect(empty.body).toMatchObject({ total_propriedades: 1, total_talhoes: 0, total_dispositivos: 0, total_leituras: 0, atual: null });
  });
  it('período inclusivo filtra médias, leitura atual e alertas por seus próprios timestamps', async () => {
    const result = await get('/dashboard/resumo?data_inicio=2026-11-02&data_fim=2026-11-02', 2).expect(200);
    expect(result.body).toMatchObject({ total_propriedades: 2, total_talhoes: 2, total_leituras: 2, medias: { temperatura: 30, umidade: 70, umidade_solo: 20 }, ultima_comunicacao: '2026-11-02T23:59:59.999Z', alertas_ativos: 2, alertas_por_criticidade: [{ criticidade: 'CRITICO', total: 1 }, { criticidade: 'PERSONALIZADO', total: 1 }] });
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'RepeatableRead' });
  });
  it.each(['propriedade_id=202', 'talhao_id=21', 'sensor_id=5', 'cultura_id=999'])('nenhum indicador vaza dados pelo filtro %s', async (filter) => {
    const summary = await get(`/dashboard/resumo?${filter}`, 2).expect(200);
    expect(summary.body).toMatchObject({ total_propriedades: 0, total_talhoes: 0, talhoes_ativos: 0, total_dispositivos: 0, dispositivos_ativos: 0, total_sensores: 0, sensores_ativos: 0, total_leituras: 0, atual: null, ultima_comunicacao: null, medias: { temperatura: null, umidade: null, umidade_solo: null }, alertas_ativos: 0, alertas_por_criticidade: [] });
    const history = await get(`/dashboard/historico?${filter}`, 2).expect(200);
    expect(history.body.data).toEqual([]); expect(history.body.meta.total).toBe(0);
  });
  it('filtro de sensor restringe também propriedade, talhão, dispositivo e alertas', async () => {
    const result = await get('/dashboard/resumo?sensor_id=1', 2).expect(200);
    expect(result.body).toMatchObject({ total_propriedades: 1, total_talhoes: 1, total_dispositivos: 1, total_sensores: 1, sensores_ativos: 1, total_leituras: 3, alertas_ativos: 4 });
  });
  it('cultura e status cadastral não são confundidos com disponibilidade online', async () => {
    const result = await get('/dashboard/resumo?cultura_id=2', 2).expect(200);
    expect(result.body).toMatchObject({ total_propriedades: 1, total_talhoes: 1, talhoes_ativos: 0, dispositivos_ativos: 1, sensores_ativos: 1, total_leituras: 1 });
    expect(result.body).not.toHaveProperty('dispositivos_online');
  });
  it('período vazio não inventa séries ou médias; inventário não depende de medições', async () => {
    const result = await get('/dashboard/resumo?data_inicio=2027-01-01&data_fim=2027-01-02', 2).expect(200);
    expect(result.body).toMatchObject({ total_propriedades: 2, total_talhoes: 2, total_leituras: 0, medias: { temperatura: null, umidade: null, umidade_solo: null }, ultima_comunicacao: null, alertas_ativos: 0, atual: null });
    const history = await get('/dashboard/historico?data_inicio=2027-01-01', 2).expect(200);
    expect(history.body.data).toEqual([]); expect(history.body.meta.totalPages).toBe(0);
  });
  it('histórico preserva paginação, cronologia, contexto, telemetria, unidades e nulls', async () => {
    const first = await get('/dashboard/historico?page=1&limit=2', 2).expect(200);
    expect(first.body.meta).toEqual({ page: 1, limit: 2, total: 4, totalPages: 2 });
    expect(first.body.data.map((m: Row) => m.id)).toEqual([4, 1]);
    expect(first.body.data[1]).toMatchObject({ id: 1, temperatura: 25, umidade: 50, umidade_solo: 0, luminosidade: null, precipitacao: 0, pressao: 1013, sensor: { id: 1, unidade_medida: '°C, %' }, talhao: { id: 11, codigo: 'T-01' } });
    const next = await get('/dashboard/historico?page=2&limit=2', 2).expect(200);
    expect(next.body.data.map((m: Row) => m.id)).toEqual([2, 3]);
    expect(next.body.data[1]).toMatchObject({ data_hora: '2026-11-02T23:59:59.999Z', temperatura: null, umidade: null, umidade_solo: null });
  });
  it('revogação de vínculo restringe a próxima requisição com o mesmo JWT', async () => {
    await get('/dashboard/resumo', 2).expect(200);
    rows.usuario_Propriedade.filter((link) => link.usuario_id === 2).forEach((link) => { link.status = 'inativo'; });
    await get('/dashboard/resumo', 2).expect(403);
  });
  it.each([2, 3, 4])('indicadores do usuário %s são restritos pelos códigos autorizados', async (userId) => {
    const result = await get('/dashboard/indicadores?talhoes=T-01,BV-03', userId).expect(200);
    expect(result.body.map((row: Row) => row.talhao_codigo)).toEqual(['T-01']);
    expect(result.body[0]).toMatchObject({ fazenda_id: 1, indice_condicoes_adequadas_7d: 80.5, horas_temp_fora_faixa_7d: 10, horas_umid_fora_faixa_7d: 0, umidade_solo_7d: null, data_plantio: '2026-07-12', atualizado_em: '2026-11-27T09:00:00.123Z' });
    expect(db.$queryRaw.mock.calls[0][0].values).toEqual(['T-01']);
  });
  it('indicadores ADMIN são globais; filtros locais e códigos só restringem', async () => {
    expect((await get('/dashboard/indicadores', 1).expect(200)).body).toHaveLength(4);
    const local = await get('/dashboard/indicadores?propriedade_id=101&talhoes=T-01,BV-03', 1).expect(200);
    expect(local.body.map((r: Row) => r.talhao_codigo)).toEqual(['T-01']);
    expect((await get('/dashboard/indicadores?talhao_id=21', 2).expect(200)).body).toEqual([]);
    expect((await get('/dashboard/indicadores?talhoes=BV-03', 2).expect(200)).body).toEqual([]);
    expect((await get('/dashboard/indicadores', 8).expect(200)).body).toEqual([]);
  });
  it('indicadores sem dados retornam vazio; indisponibilidade de analytics não gera fallback', async () => {
    analytics = [];
    expect((await get('/dashboard/indicadores', 1).expect(200)).body).toEqual([]);
    db.$queryRaw.mockRejectedValueOnce(new Error('private connection information'));
    const result = await get('/dashboard/indicadores', 2).expect(503);
    expect(result.body.message).toBe('Dados analíticos indisponíveis no momento');
    expect(JSON.stringify(result.body)).not.toContain('private connection information');
  });
  it.each(['data_inicio=2026-11-01', 'sensor_id=1', 'talhoes=', 'talhoes=T-01&talhoes=BV-03', 'fazenda_id=1'])('indicadores rejeitam filtro não suportado/malformado %s', async (query) => {
    await get(`/dashboard/indicadores?${query}`, 2).expect(400);
  });
  it.each(['data_inicio=2026-12-02&data_fim=2026-12-01', 'page=0', 'limit=501', 'page=2147483647&limit=500'])('histórico rejeita filtros/paginação inválidos %s', async (query) => {
    await get(`/dashboard/historico?${query}`, 2).expect(400);
  });
});
