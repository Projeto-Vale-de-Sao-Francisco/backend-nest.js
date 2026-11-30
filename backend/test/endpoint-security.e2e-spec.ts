import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ThingspeakService } from '../src/thingspeak/thingspeak.service.js';

// Only the persistence/external boundaries are mocked. Controllers, JWT strategy,
// guards, authorization and business services execute their real implementations.
// These fixtures do not replace production code or connect to a database.
type Row = Record<string, any>;
function matches(row: any, where: Row = {}): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (value === undefined) return true;
    if (key === 'AND') return (Array.isArray(value) ? value : [value]).every((part) => matches(row, part));
    if (key === 'NOT') return !matches(row, value);
    if (row == null) return false;
    const actual = row[key];
    if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
      const filter = value as Row;
      if ('some' in filter) return Array.isArray(actual) && actual.some((item) => matches(item, filter.some));
      if ('in' in filter) return filter.in.includes(actual);
      if ('equals' in filter) return filter.mode === 'insensitive'
        ? String(actual).toLowerCase() === String(filter.equals).toLowerCase() : actual === filter.equals;
      if ('contains' in filter) return String(actual).toLowerCase().includes(String(filter.contains).toLowerCase());
      if ('gte' in filter || 'lte' in filter) return actual != null &&
        (filter.gte === undefined || actual >= filter.gte) && (filter.lte === undefined || actual <= filter.lte);
      return matches(actual, filter);
    }
    return actual === value;
  });
}

const users = [
  'ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM',
  'PROPRIETARIO', 'PROPRIETARIO', 'PROPRIETARIO',
].map((tipo, index) => ({ id: index + 1, nome: `Pessoa ${index + 1}`, email: `p${index + 1}@example.com`, tipo, status: 'ATIVO', tokenVersion: 0 }));

function fixtureRows(): Record<string, Row[]> {
  const rows: Record<string, Row[]> = {
    usuario: structuredClone(users), usuario_Propriedade: [],
    propriedade: [], talhao: [], dispositivo: [], sensor: [], medicao: [], alerta: [],
    colheita: [], operacao_Logistica: [],
    cultura: [{ id: 1, nome: 'Uva', temperatura_min: 10, temperatura_max: 35, umidade_min: 20, umidade_max: 90 }],
    empresa: [{ id: 100, razao_social: 'Empresa teste' }],
  };
  for (const id of [1, 2]) {
    const propriedade = { id: id * 10, empresa_id: 100, nome: `Propriedade ${id}`, municipio: 'Teste', estado: 'PE', area_total: 100, status: 'ativo' };
    const harvest = { id, talhao_cultura_id: id, data_prevista: new Date('2026-12-01'), data_realizada: null, status: 'PLANEJADA' };
    const plantio = { id, talhao_id: id, cultura_id: 1, data_plantio: new Date('2026-01-01'), status: 'ativo', cultura: rows.cultura[0], colheitas: [harvest] };
    const device = { id, talhao_id: id, codigo: `DEVICE-${id}`, modelo: 'TEST', status: 'ativo' };
    const talhao = { id, propriedade_id: propriedade.id, nome: `Lote ${id}`, area: 10, status: 'ativo', propriedade, culturas: [plantio], dispositivos: [device] };
    const measurement = { id, sensor_id: id, data_hora: new Date(`2026-11-0${id}T12:00:00Z`), temperatura: id === 1 ? 25 : 33, umidade: id === 1 ? 50 : 80, umidade_solo: id === 1 ? 0 : null, luminosidade: 0, precipitacao: null, pressao: id === 1 ? 1013 : null };
    const sensor = { id, dispositivo_id: id, tipo: 'temperatura_umidade', unidade_medida: 'C,%', status: 'ativo', dispositivo: { ...device, talhao }, medicoes: [measurement] };
    const medicao = { ...measurement, sensor, alertas: [] };
    rows.propriedade.push(propriedade);
    rows.talhao.push(talhao);
    rows.dispositivo.push({ ...device, talhao, sensores: [{ id, status: 'ativo' }] });
    rows.sensor.push(sensor);
    rows.medicao.push(medicao);
    rows.alerta.push({ id, medicao_id: id, medicao, tipo: 'TEMPERATURA_ALTA', nivel: 'ALERTA', titulo: 'Teste', data_hora: measurement.data_hora, visualizado: false, status: 'ativo' });
    const colheita = { ...harvest, talhao_cultura: { ...plantio, talhao } };
    rows.colheita.push(colheita);
  }
  rows.usuario_Propriedade = [
    { usuario_id: 2, propriedade_id: 10, papel_vinculo: 'PROPRIETARIO', status: 'ativo' },
    { usuario_id: 3, propriedade_id: 10, papel_vinculo: 'PRODUTOR', status: 'ativo' },
    { usuario_id: 4, propriedade_id: 10, papel_vinculo: 'AGRONOMO', status: 'ativo' },
    { usuario_id: 5, propriedade_id: 10, papel_vinculo: 'PROPRIETARIO', status: 'ativo' },
    // User 6 has no memberships; user 7 has only an inactive owner membership.
    { usuario_id: 7, propriedade_id: 10, papel_vinculo: 'PROPRIETARIO', status: 'inativo' },
    { usuario_id: 8, propriedade_id: 10, papel_vinculo: 'AGRONOMO', status: 'ativo' },
  ];
  return rows;
}

describe('Segurança HTTP dos endpoints existentes (Prisma isolado)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let rows: Record<string, Row[]>;
  const db: Record<string, any> = {};
  const external = {
    enviarDados: vi.fn(), buscarDados: vi.fn(), listarDispositivos: vi.fn(), salvarUltimaMedicao: vi.fn(),
  };
  const endpoints = [
    ['get', '/lotes'], ['get', '/lotes/1'], ['post', '/lotes'], ['patch', '/lotes/1'],
    ['get', '/devices'], ['get', '/devices/1'], ['post', '/devices'], ['patch', '/devices/1/status'],
    ['get', '/readings'], ['get', '/readings/latest'], ['get', '/readings/historico'],
    ['get', '/alerts'], ['get', '/alerts/active'], ['patch', '/alerts/1/view'], ['patch', '/alerts/1/resolve'],
    ['get', '/dashboard/resumo'], ['get', '/dashboard/historico'],
    ['get', '/thingspeak/enviar?temperatura=25&umidade=50'], ['get', '/thingspeak/dados'],
    ['get', '/thingspeak/dispositivos'], ['get', '/thingspeak/salvar'],
  ] as const;
  const lists = ['/lotes', '/devices', '/readings', '/readings/latest', '/readings/historico', '/alerts', '/alerts/active', '/dashboard/resumo', '/dashboard/historico'];
  function http(method: string, path: string, userId?: number, payload?: Row) {
    const agent = request(app.getHttpServer());
    const req = method === 'post' ? agent.post(path) : method === 'patch' ? agent.patch(path) : agent.get(path);
    if (userId !== undefined) req.set('Authorization', `Bearer ${jwt.sign({ sub: userId, tokenVersion: 0 })}`);
    if (payload) req.send(payload);
    return req;
  }
  function noWrites() {
    for (const model of ['talhao', 'dispositivo', 'sensor', 'medicao', 'alerta', 'colheita', 'operacao_Logistica']) {
      expect(db[model].create).not.toHaveBeenCalled();
      expect(db[model].update).not.toHaveBeenCalled();
      expect(db[model].updateMany).not.toHaveBeenCalled();
    }
    for (const mock of Object.values(external)) expect(mock).not.toHaveBeenCalled();
  }

  beforeAll(async () => {
    rows = fixtureRows();
    function project(model: string, row: Row, args: Row) {
      const latest = (sensorId: number) => rows.medicao.filter((m) => m.sensor_id === sensorId)
        .sort((a, b) => b.data_hora.getTime() - a.data_hora.getTime() || b.id - a.id).slice(0, 1);
      if (model === 'dispositivo' && args.include?.sensores?.include?.medicoes) {
        return { ...row, sensores: rows.sensor.filter((s) => s.dispositivo_id === row.id).map(({ dispositivo, medicoes, ...sensor }) => ({
          ...sensor, medicoes: latest(sensor.id).map((m) => ({ data_hora: m.data_hora })),
        })) };
      }
      if (model === 'sensor' && args.include?.medicoes) {
        return { ...row, medicoes: latest(row.id).map(({ sensor, alertas, ...m }) => m) };
      }
      return row;
    }
    for (const model of Object.keys(rows)) {
      const filtered = (args: Row = {}) => rows[model].filter((row) => matches(row, args.where));
      db[model] = {
        findMany: vi.fn(async (args: Row = {}) => {
          let selected = filtered(args);
          if (args.orderBy) {
            for (const order of [...(Array.isArray(args.orderBy) ? args.orderBy : [args.orderBy])].reverse()) {
              const [field, dir] = Object.entries(order)[0];
              selected = [...selected].sort((a, b) => (a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0) * (dir === 'desc' ? -1 : 1));
            }
          }
          return selected.slice(args.skip ?? 0, args.take === undefined ? undefined : (args.skip ?? 0) + args.take).map((row) => project(model, row, args));
        }),
        findUnique: vi.fn(async (args: Row) => filtered(args)[0] ? project(model, filtered(args)[0], args) : null),
        findFirst: vi.fn(async (args: Row) => (await db[model].findMany(args))[0] ?? null),
        count: vi.fn(async (args: Row) => filtered(args).length),
        update: vi.fn(async (args: Row) => {
          const row = filtered(args)[0];
          if (!row) throw new Error('Mock: update sem registro autorizado');
          Object.assign(row, args.data);
          return project(model, row, args);
        }),
        updateMany: vi.fn(async (args: Row) => {
          const selected = filtered(args);
          selected.forEach((row) => Object.assign(row, args.data));
          return { count: selected.length };
        }),
        create: vi.fn(async ({ data }: Row) => {
          const row = { id: 100 + rows[model].length, ...data };
          if (model === 'medicao') Object.assign(row, { sensor: rows.sensor.find((s) => s.id === data.sensor_id), alertas: [] });
          rows[model].push(row);
          return row;
        }),
        aggregate: vi.fn(async (args: Row) => {
          const selected = filtered(args);
          const avg = (field: string) => {
            const values = selected.map((row) => row[field]).filter((v) => v !== null && v !== undefined);
            return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
          };
          return {
            _count: { _all: selected.length },
            _sum: { custo_estimado: selected.length ? selected.reduce((sum, row) => sum + row.custo_estimado, 0) : null },
            _avg: { temperatura: avg('temperatura'), umidade: avg('umidade'), umidade_solo: avg('umidade_solo'), tempo_estimado_horas: avg('tempo_estimado_horas') },
          };
        }),
        groupBy: vi.fn(async (args: Row) => {
          const selected = filtered(args);
          const field = args.by[0];
          return [...new Set(selected.map((row) => row[field]))].map((value) => ({ [field]: value, _count: { _all: selected.filter((row) => row[field] === value).length } }));
        }),
      };
    }
    db.$transaction = vi.fn(async (fn: (tx: unknown) => unknown) => fn(db));
    db.$queryRaw = vi.fn(async (_strings: TemplateStringsArray, sensorId: number) => {
      const sensor = rows.sensor.find((row) => row.id === sensorId);
      return sensor ? [{ status: sensor.dispositivo.talhao.status }] : [];
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(ConfigService).useValue({
        getOrThrow: () => 'endpoint-security-test-secret',
        get: (key: string, fallback?: unknown) => key === 'DEVICE_API_KEY' ? 'isolated-device-key' : key === 'MERCADO_FONTES_ATIVAS' ? '' : fallback,
      })
      .overrideProvider(ThingspeakService).useValue(external)
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    jwt = app.get(JwtService);
  });
  beforeEach(() => {
    rows = fixtureRows();
    vi.clearAllMocks();
    for (const mock of Object.values(external)) mock.mockResolvedValue({ isolado: true });
  });
  afterAll(async () => { await app?.close(); });

  it.each(endpoints)('%s %s exige JWT (401)', async (method, path) => {
    await http(method, path).expect(401);
    noWrites();
  });

  it.each(lists)('COMUM recebe 403 em %s mesmo com vínculo privilegiado', async (path) => {
    await http('get', path, 5).expect(403);
  });
  it.each([6, 7])('usuário %i sem vínculo ativo recebe 403 em todos os módulos operacionais', async (userId) => {
    for (const path of lists) await http('get', path, userId).expect(403);
  });
  it.each(['/lotes/2', '/devices/2'])('recurso de terceiro %s retorna 403; inexistente retorna 404', async (path) => {
    await http('get', path, 2).expect(403);
    await http('get', path.replace('/2', '/999'), 2).expect(404);
    await http('get', path, 1).expect(200).expect((res) => expect(res.body.id).toBe(2));
  });

  const writes = [
    ['/lotes/2', { nome: 'Alterado' }], ['/devices/2/status', { status: 'inativo' }],
    ['/alerts/2/view', {}], ['/alerts/2/resolve', {}],
  ] as const;
  it.each(writes)('proprietário não modifica recurso de terceiro %s', async (path, payload) => {
    await http('patch', path, 2, payload).expect(403);
    noWrites();
  });
  it.each(writes)('ADMIN pode modificar recurso de qualquer propriedade em %s', async (path, payload) => {
    await http('patch', path, 1, payload).expect(200);
  });
  it.each([
    ['patch', '/lotes/1', 4, { nome: 'Sem permissão' }],
    ['patch', '/devices/1/status', 3, { status: 'inativo' }],
    ['patch', '/alerts/1/resolve', 3, {}],
    ['patch', '/devices/1/status', 8, { status: 'inativo' }],
    ['post', '/devices', 3, { codigo: 'NEW', modelo: 'TEST', talhaoId: 1 }],
  ] as const)('%s %s nega papel contextual sem permissão (usuário %i)', async (method, path, userId, payload) => {
    await http(method, path, userId, payload).expect(403);
    noWrites();
  });
  it.each([
    ['/lotes/1', 3, { nome: 'Novo lote' }],
    ['/devices/1/status', 2, { status: 'inativo' }], ['/alerts/1/resolve', 4, {}], ['/alerts/1/view', 3, {}],
  ] as const)('papel autorizado pode modificar recurso próprio %s', async (path, userId, payload) => {
    await http('patch', path, userId, payload).expect(200);
  });

  it.each([
    ['post', '/lotes', { nome: 'Novo', propriedade_id: 20, cultura_id: 1, area: 1, data_plantio: '2026-01-01', situacao: 'ativo' }],
    ['patch', '/lotes/1', { propriedade_id: 20 }],
    ['post', '/devices', { codigo: 'NEW', modelo: 'TEST', talhaoId: 2 }],
    ['post', '/devices', { codigo: 'NEW', modelo: 'TEST', talhaoId: 1, propriedadeId: 20 }],
  ] as const)('%s %s não aceita referência ou destino de propriedade alheia', async (method, path, payload) => {
    await http(method, path, 2, payload).expect(403);
    noWrites();
  });

  it.each(['/lotes', '/devices', '/readings', '/alerts', '/alerts/active'])('listagem %s filtra os registros e relações antes de responder', async (path) => {
    const own = await http('get', path, 2).expect(200);
    expect(own.body.map((row: Row) => row.id)).toEqual([1]);
    const global = await http('get', path, 1).expect(200);
    expect(global.body.map((row: Row) => row.id).sort()).toEqual([1, 2]);
    expect(JSON.stringify(own.body)).not.toContain('Propriedade 2');
    expect(JSON.stringify(own.body)).not.toContain('DEVICE-2');
  });
  it('últimas leituras respeitam o escopo também no dispositivo e propriedade incluídos', async () => {
    const own = await http('get', '/readings/latest', 4).expect(200);
    expect(own.body.map((row: Row) => row.sensorId)).toEqual([1]);
    expect(own.body[0].dispositivo.talhao.propriedade.id).toBe(10);
    const global = await http('get', '/readings/latest', 1).expect(200);
    expect(global.body).toHaveLength(2);
  });
  it.each([
    '/lotes?propriedade_id=20', '/devices?propriedadeId=20', '/devices?talhaoId=2', '/devices?lote=2',
    '/readings?sensorId=2', '/readings?talhaoId=2', '/readings?codigoDispositivo=DEVICE-2',
    '/alerts?talhaoId=2',
  ])('filtro %s não amplia o escopo autorizado', async (path) => {
    await http('get', path, 2).expect(200).expect([]);
  });

  it('dashboard filtra última leitura, médias, contagens e histórico antes de paginar', async () => {
    const own = await http('get', '/dashboard/resumo', 4).expect(200);
    expect(own.body).toMatchObject({ total_leituras: 1, sensores_ativos: 1, medias: { temperatura: 25, umidade: 50 }, atual: { medicao_id: 1, talhao: { propriedade: { id: 10 } } } });
    const global = await http('get', '/dashboard/resumo', 1).expect(200);
    expect(global.body).toMatchObject({ total_leituras: 2, sensores_ativos: 2, medias: { temperatura: 29, umidade: 65 }, atual: { medicao_id: 2 } });
    const history = await http('get', '/dashboard/historico?page=1&limit=1', 4).expect(200);
    expect(history.body.meta).toMatchObject({ total: 1, totalPages: 1 });
    expect(history.body.data.map((row: Row) => row.id)).toEqual([1]);
    const secondPage = await http('get', '/dashboard/historico?page=2&limit=1', 4).expect(200);
    expect(secondPage.body.data).toEqual([]);
    expect(secondPage.body.meta.total).toBe(1);
    // Explicit predicates catch accidental masking by a fixture's returned values.
    expect(db.medicao.aggregate.mock.calls[0][0].where).toEqual({ AND: [{}, { sensor: { dispositivo: { talhao: { propriedade_id: { in: [10] } } } } }] });
  });
  it.each(['propriedade_id=20', 'talhao_id=2', 'sensor_id=2'])('dashboard não agrega propriedade alheia pelo filtro %s', async (query) => {
    const summary = await http('get', `/dashboard/resumo?${query}`, 2).expect(200);
    expect(summary.body).toMatchObject({ atual: null, total_leituras: 0, sensores_ativos: 0, medias: { temperatura: null, umidade: null } });
    const history = await http('get', `/dashboard/historico?${query}`, 2).expect(200);
    expect(history.body.data).toEqual([]);
    expect(history.body.meta.total).toBe(0);
  });
  it('solo isolado persiste nulls, não gera alertas e permanece no GET legado', async () => {
    rows.sensor[0].tipo = 'umidade_solo';
    const result = await request(app.getHttpServer()).post('/readings').set('x-api-key', 'isolated-device-key')
      .send({ sensorId: 1, umidadeSolo: 0 }).expect(201);
    expect(result.body.medicao).toMatchObject({ temperatura: null, umidade: null, umidade_solo: 0, luminosidade: null, precipitacao: null, pressao: null });
    expect(result.body.alertasGerados).toEqual([]);
    expect(db.alerta.create).not.toHaveBeenCalled();
    const history = await http('get', '/readings?sensorId=1', 1).expect(200);
    expect(Array.isArray(history.body)).toBe(true);
    expect(history.body.find((row: Row) => row.id === result.body.medicao.id)).toMatchObject({ temperatura: null, umidade: null, umidade_solo: 0 });
  });
  it.each([{}, { sensorId: 1 }, { sensorId: 1, temperatura: null }, { sensorId: 1, umidadeSolo: '' }, { sensorId: 1, umidadeSolo: '0' }, { sensorId: 1, umidadeSolo: false }])('IoT nega corpo parcial inválido %j', async (body) => {
    await request(app.getHttpServer()).post('/readings').set('x-api-key', 'isolated-device-key').send(body).expect(400);
    noWrites();
  });
  it('solo isolado mantém autenticação IoT obrigatória', async () => {
    await request(app.getHttpServer()).post('/readings').send({ sensorId: 1, umidadeSolo: 42.5 }).expect(401);
    noWrites();
  });
  it.each(['x-api-key', 'x-device-token'])('IoT aceita %s válida sem JWT', async (header) => {
    const res = await request(app.getHttpServer()).post('/readings').set(header, 'isolated-device-key')
      .send({ sensorId: 1, temperatura: 25, umidade: 50 }).expect(201);
    expect(res.body.sucesso).toBe(true);
    expect(db.medicao.create).toHaveBeenCalledOnce();
    expect(db.usuario.findUnique).not.toHaveBeenCalled();
  });
  it.each(['ausente', 'invalida', 'somente-jwt'])('IoT rejeita credencial %s sem gravar', async (mode) => {
    const req = request(app.getHttpServer()).post('/readings');
    if (mode === 'invalida') req.set('x-api-key', 'incorrect-key');
    if (mode === 'somente-jwt') req.set('Authorization', `Bearer ${jwt.sign({ sub: 1, tokenVersion: 0 })}`);
    await req.send({ sensorId: 1, temperatura: 25, umidade: 50 }).expect(401);
    noWrites();
  });
  it('chave IoT não substitui JWT nas consultas', async () => {
    await request(app.getHttpServer()).get('/readings').set('x-api-key', 'isolated-device-key').expect(401);
  });
  it('IoT rejeita x-device-token inválido sem gravar', async () => {
    await request(app.getHttpServer()).post('/readings').set('x-device-token', 'incorrect-key')
      .send({ sensorId: 1, temperatura: 25, umidade: 50 }).expect(401);
    noWrites();
  });
  it('documenta limitação atual: a chave IoT compartilhada aceita sensor de qualquer propriedade', async () => {
    // Characterization, not a claim of per-device isolation: the technical guard
    // authenticates a shared credential and has no device/property association.
    const res = await request(app.getHttpServer()).post('/readings').set('x-api-key', 'isolated-device-key')
      .send({ sensorId: 2, temperatura: 25, umidade: 50 }).expect(201);
    expect(res.body.medicao.sensor_id).toBe(2);
    expect(db.usuario.findUnique).not.toHaveBeenCalled();
  });
  it.each(['/thingspeak/enviar?temperatura=25&umidade=50', '/thingspeak/dados', '/thingspeak/dispositivos', '/thingspeak/salvar'])(
    'ThingSpeak %s nega não ADMIN sem chamar integração e aceita ADMIN', async (path) => {
      for (const userId of [2, 3, 4, 5]) await http('get', path, userId).expect(403);
      noWrites();
      await http('get', path, 1).expect(200).expect({ isolado: true });
      expect(Object.values(external).reduce((sum, mock) => sum + mock.mock.calls.length, 0)).toBe(1);
    },
  );
  it('token inválido, expirado ou revogado não permite acesso', async () => {
    const tokens = ['invalid', jwt.sign({ sub: 2, tokenVersion: 0 }, { expiresIn: -1 }), jwt.sign({ sub: 2, tokenVersion: 99 })];
    for (const token of tokens) await request(app.getHttpServer()).get('/devices').set('Authorization', `Bearer ${token}`).expect(401);
  });
  it('perfil ADMIN no payload não sobrepõe o perfil atual da conta', async () => {
    await request(app.getHttpServer()).get('/devices/2')
      .set('Authorization', `Bearer ${jwt.sign({ sub: 2, tipo: 'ADMIN', tokenVersion: 0 })}`).expect(403);
  });

  it('latest filtra múltiplos sensores do mesmo talhão e preserva telemetria, zeros e null', async () => {
    rows.sensor.push({ ...rows.sensor[0], id: 3, medicoes: [] });
    const res = await http('get', '/readings/latest?talhaoId=1&propriedadeId=10', 2).expect(200);
    expect(res.body.map((row: Row) => row.sensorId)).toEqual([1, 3]);
    expect(res.body[0].ultimaLeitura).toMatchObject({ id: 1, sensor_id: 1, data_hora: '2026-11-01T12:00:00.000Z', temperatura: 25, umidade: 50, umidade_solo: 0, luminosidade: 0, precipitacao: null, pressao: 1013 });
    expect(res.body[1].ultimaLeitura).toBeNull();
    expect(db.sensor.findMany).toHaveBeenCalledOnce();
  });
  it.each(['/readings/latest?propriedadeId=20', '/readings/latest?talhaoId=2', '/readings/latest?talhaoId=1&propriedadeId=20'])(
    'latest não amplia acesso por filtro %s', async (path) => {
      await http('get', path, 2).expect(200).expect([]);
    },
  );
  it('ADMIN filtra latest por propriedade; ausência de sensores retorna []', async () => {
    const res = await http('get', '/readings/latest?propriedadeId=20', 1).expect(200);
    expect(res.body.map((row: Row) => row.sensorId)).toEqual([2]);
    await http('get', '/readings/latest?talhaoId=999', 1).expect(200).expect([]);
  });
  it('histórico separado pagina dados e totais autorizados, sem alterar GET /readings', async () => {
    const old = await http('get', '/readings?limit=1', 1).expect(200);
    expect(Array.isArray(old.body)).toBe(true);
    expect(old.body[0].id).toBe(2);
    const admin = await http('get', '/readings/historico?page=1&limit=1', 1).expect(200);
    expect(admin.body.meta).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });
    expect(admin.body.data[0].id).toBe(2);
    const own = await http('get', '/readings/historico?page=1&limit=1&talhaoId=1&propriedadeId=10', 4).expect(200);
    expect(own.body.meta).toEqual({ page: 1, limit: 1, total: 1, totalPages: 1 });
    expect(own.body.data[0]).toMatchObject({ id: 1, umidade_solo: 0, luminosidade: 0, precipitacao: null, pressao: 1013 });
    const next = await http('get', '/readings/historico?page=2&limit=1', 4).expect(200);
    expect(next.body.data).toEqual([]);
    expect(next.body.meta.total).toBe(1);
  });
  it.each(['propriedadeId=20', 'talhaoId=2', 'sensorId=2', 'codigoDispositivo=DEVICE-2'])(
    'histórico não vaza registros nem contagens com %s', async (query) => {
      const res = await http('get', `/readings/historico?${query}`, 3).expect(200);
      expect(res.body.data).toEqual([]);
      expect(res.body.meta.total).toBe(0);
    },
  );
  it('histórico usa timestamp e ID para desempatar e respeita período exato', async () => {
    rows.medicao.push({ ...rows.medicao[0], id: 3 });
    const res = await http('get', '/readings/historico?dataInicio=2026-11-01T00:00:00Z&dataFim=2026-11-01T23:59:59Z&limit=1', 2).expect(200);
    expect(res.body.data.map((row: Row) => row.id)).toEqual([3]);
    expect(res.body.meta.total).toBe(2);
    const second = await http('get', '/readings/historico?limit=1&page=2', 2).expect(200);
    expect(second.body.data.map((row: Row) => row.id)).toEqual([1]);
  });
  it.each([
    '/readings/latest?talhaoId=abc', '/readings/latest?propriedadeId=0',
    '/readings/historico?page=0', '/readings/historico?limit=1001', '/readings/historico?limit=1.5',
    '/readings/historico?propriedadeId=-1', '/readings/historico?dataInicio=invalida',
    '/readings/historico?dataInicio=2026-11-02&dataFim=2026-11-01',
    '/readings/historico?page=2147483647&limit=1000',
  ])('rejeita filtro/paginação inválida %s', async (path) => {
    await http('get', path, 1).expect(400);
  });
  it('dispositivo apresenta última comunicação persistida de todos os seus sensores', async () => {
    rows.sensor.push({ ...rows.sensor[0], id: 3, status: 'inativo', medicoes: [] });
    rows.medicao.push({ ...rows.medicao[0], id: 3, sensor_id: 3, data_hora: new Date('2026-11-03T12:00:00Z') });
    const res = await http('get', '/devices/1', 2).expect(200);
    expect(res.body.ultima_comunicacao).toBe('2026-11-03T12:00:00.000Z');
    expect(res.body.sensores).toHaveLength(2);
    expect(res.body.sensores[0]).not.toHaveProperty('medicoes');
    expect(res.body).not.toHaveProperty('bateria');
    expect(res.body).not.toHaveProperty('firmware');
    const list = await http('get', '/devices', 2).expect(200);
    expect(list.body[0].ultima_comunicacao).toBe(res.body.ultima_comunicacao);
    rows.medicao = [];
    const empty = await http('get', '/devices/1', 2).expect(200);
    expect(empty.body.ultima_comunicacao).toBeNull();
  });
  it('alertas mantêm criticidade, data e contexto após visualizar/resolver', async () => {
    const initial = await http('get', '/alerts', 4).expect(200);
    expect(initial.body[0]).toMatchObject({ id: 1, nivel: 'ALERTA', data_hora: '2026-11-01T12:00:00.000Z', status: 'ativo', medicao: { sensor: { id: 1, dispositivo: { id: 1, codigo: 'DEVICE-1', talhao: { id: 1, nome: 'Lote 1' } } } } });
    const viewed = await http('patch', '/alerts/1/view', 3).expect(200);
    expect(viewed.body).toMatchObject({ nivel: 'ALERTA', status: 'ativo', visualizado: true, medicao: { sensor: { id: 1 } } });
    await http('patch', '/alerts/1/resolve', 3).expect(403);
    const resolved = await http('patch', '/alerts/1/resolve', 4).expect(200);
    expect(resolved.body).toMatchObject({ nivel: 'ALERTA', status: 'resolvido', visualizado: true, data_hora: initial.body[0].data_hora, medicao: { sensor: { dispositivo: { talhao: { id: 1 } } } } });
    const after = await http('get', '/alerts?status=resolvido&visualizado=true', 4).expect(200);
    expect(after.body.map((row: Row) => row.id)).toEqual([1]);
  });
  it.each([
    ['get', '/logistica'], ['get', '/logistica/resumo'], ['get', '/logistica/1'],
    ['post', '/logistica'], ['patch', '/logistica/1'],
  ] as const)('%s %s is unavailable after scope removal, including for ADMIN', async (method, path) => {
    for (const userId of [undefined, 1, 2, 3, 4, 5]) {
      await http(method, path, userId).expect(404);
    }
    for (const mock of Object.values(db.operacao_Logistica) as Array<ReturnType<typeof vi.fn>>) {
      expect(mock).not.toHaveBeenCalled();
    }
    noWrites();
  });

  it('auth/me does not advertise retired permissions', async () => {
    for (const userId of [1, 2, 3, 4, 5]) {
      const res = await http('get', '/auth/me', userId).expect(200);
      expect(res.body.permissoesGlobais.some((key: string) => key.startsWith('logistica:'))).toBe(false);
      for (const property of res.body.propriedades) {
        expect(property.permissoes.some((key: string) => key.startsWith('logistica:'))).toBe(false);
      }
    }
  });

});
