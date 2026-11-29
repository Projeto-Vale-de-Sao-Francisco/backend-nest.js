import { Test } from '@nestjs/testing';
import { BadRequestException, ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { AppModule } from '../app.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { AlertsService } from '../alerts/alerts.service.js';
import { ThingspeakService } from '../thingspeak/thingspeak.service.js';
import { assertTalhaoRecebeLeituras } from './ingestao-talhao.js';

describe('Lotes e culturas HTTP; política de inativação de talhão', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let lots: any[];
  let cultures: any[];
  let sensors: any[];
  let devices: any[];
  let db: any;
  const users = ['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM'].map((tipo, i) => ({ id: i + 1, nome: `Pessoa ${i + 1}`, email: `p${i + 1}@example.com`, tipo, status: 'ATIVO', tokenVersion: 0 }));
  const properties = [{ id: 1, empresa_id: 1, nome: 'Fazenda A', area_total: 10 }, { id: 2, empresa_id: 1, nome: 'Fazenda B', area_total: 20 }];
  const input = { nome: 'Lote novo', propriedade_id: 1, cultura_id: 2, area: 2, data_plantio: '2026-01-01', situacao: 'ativo' };
  const matches = (row: any, where: any = {}): boolean => Object.entries(where).every(([key, value]: [string, any]) => {
    if (key === 'AND') return value.every((part: any) => matches(row, part));
    if (key === 'NOT') return !matches(row, value);
    if (value && typeof value === 'object') {
      if ('in' in value) return value.in.includes(row[key]);
      if ('equals' in value) return value.mode === 'insensitive' ? String(row[key]).toLowerCase() === value.equals.toLowerCase() : row[key] === value.equals;
      throw new Error(`Mock não suporta ${key}`);
    }
    return row[key] === value;
  });
  function req(method: 'get' | 'post' | 'patch' | 'delete', path: string, userId?: number, body?: object) {
    const agent = request(app.getHttpServer());
    const result = method === 'get' ? agent.get(path) : method === 'post' ? agent.post(path) : method === 'patch' ? agent.patch(path) : agent.delete(path);
    if (userId !== undefined) result.set('Authorization', `Bearer ${jwt.sign({ sub: userId, tokenVersion: 0 })}`);
    if (body !== undefined) result.send(body);
    return result;
  }
  beforeAll(async () => {
    db = {
      usuario: { findUnique: vi.fn() }, usuario_Propriedade: { findMany: vi.fn() },
      propriedade: { findUnique: vi.fn() },
      talhao: { findMany: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
      cultura: { findMany: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
      talhao_Cultura: { create: vi.fn(), update: vi.fn(), delete: vi.fn() },
      colheita: { create: vi.fn(), update: vi.fn(), delete: vi.fn() },
      sensor: { findUnique: vi.fn(), update: vi.fn() }, dispositivo: { findUnique: vi.fn(), update: vi.fn() },
      medicao: { create: vi.fn(), delete: vi.fn() }, alerta: { delete: vi.fn() },
      $transaction: vi.fn(), $queryRaw: vi.fn(),
    };
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(ConfigService).useValue({
        getOrThrow: () => 'lotes-test-secret',
        get: (key: string, fallback?: unknown) => key === 'DEVICE_API_KEY' ? 'isolated-iot' : key === 'THINGSPEAK_SENSOR_ID' ? '1' : key === 'MERCADO_FONTES_ATIVAS' ? '' : fallback,
      })
      .overrideProvider(AlertsService).useValue({ checkAndCreateAlerts: vi.fn().mockResolvedValue([]) })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    jwt = app.get(JwtService);
    vi.spyOn(app.get(ThingspeakService), 'buscarDados').mockResolvedValue({ feeds: [{ field1: '25', field2: '50', created_at: '2026-01-01T00:00:00Z' }] });
  });
  beforeEach(() => {
    vi.clearAllMocks();
    cultures = [
      { id: 2, nome: 'Uva', variedade: 'Teste', temperatura_min: 18, temperatura_max: 32, umidade_min: 40, umidade_max: 80, ciclo_medio_dias: 120, descricao: null },
      { id: 3, nome: 'Manga', variedade: null, temperatura_min: null, temperatura_max: null, umidade_min: null, umidade_max: null, ciclo_medio_dias: null, descricao: null },
    ];
    lots = [1, 2].map((propertyId) => ({
      id: propertyId * 10, codigo: null, propriedade_id: propertyId, propriedade: properties[propertyId - 1], nome: `Lote ${propertyId}`, area: 3, status: 'ativo', poligono: null, latitude: null, longitude: null,
      culturas: [{ id: propertyId * 100, talhao_id: propertyId * 10, cultura_id: 2, cultura: cultures[0], status: 'ativo', data_plantio: new Date('2026-01-01'), colheitas: [{ id: 1000 + propertyId, data_prevista: new Date('2026-06-01'), data_realizada: null, status: 'PLANEJADA' }] }],
      dispositivos: [{ id: propertyId, codigo: `D-${propertyId}`, status: 'ativo' }],
    }));
    devices = [1, 2].map((id) => ({ id, codigo: `D-${id}`, talhao_id: id * 10, status: 'ativo', sensores: [{ id, status: 'ativo', tipo: 'temperatura_umidade' }] }));
    sensors = devices.map((dispositivo) => ({ id: dispositivo.id, status: 'ativo', tipo: 'temperatura_umidade', dispositivo }));
    db.usuario.findUnique.mockImplementation(async ({ where }: any) => users.find((u) => u.id === where.id) ?? null);
    db.usuario_Propriedade.findMany.mockImplementation(async ({ where }: any) => where.usuario_id === 1 ? [] : [{ propriedade_id: 1, papel_vinculo: users[where.usuario_id - 1].tipo }]);
    db.propriedade.findUnique.mockImplementation(async ({ where }: any) => properties.find((row) => matches(row, where)) ?? null);
    db.talhao.findMany.mockImplementation(async ({ where }: any) => lots.filter((row) => matches(row, where)));
    db.talhao.findUnique.mockImplementation(async ({ where }: any) => lots.find((row) => matches(row, where)) ?? null);
    db.talhao.findFirst.mockImplementation(async ({ where }: any) => lots.find((row) => matches(row, where)) ?? null);
    db.talhao.update.mockImplementation(async ({ where, data }: any) => {
      const row = lots.find((item) => matches(item, where));
      if (!row) throw new Prisma.PrismaClientKnownRequestError('missing', { code: 'P2025', clientVersion: 'test' });
      if (data.codigo && lots.some((item) => item.id !== row.id && item.codigo === data.codigo)) throw new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: 'test' });
      Object.assign(row, data, data.poligono === Prisma.DbNull ? { poligono: null } : {});
      return row;
    });
    db.talhao.create.mockImplementation(async ({ data }: any) => {
      if (data.codigo && lots.some((item) => item.codigo === data.codigo)) throw new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: 'test' });
      const row = { id: 30, codigo: null, latitude: null, longitude: null, poligono: null, culturas: [], dispositivos: [], propriedade: properties.find((p) => p.id === data.propriedade_id), ...data };
      lots.push(row); return row;
    });
    db.talhao_Cultura.create.mockImplementation(async ({ data }: any) => { const row = { id: 300, ...data, cultura: cultures.find((c) => c.id === data.cultura_id), colheitas: [] }; lots.find((l) => l.id === data.talhao_id).culturas.push(row); return row; });
    db.talhao_Cultura.update.mockImplementation(async ({ where, data }: any) => { const row = lots.flatMap((l) => l.culturas).find((c) => c.id === where.id); Object.assign(row, data); return row; });
    db.cultura.findMany.mockImplementation(async () => cultures);
    db.cultura.findUnique.mockImplementation(async ({ where }: any) => cultures.find((row) => row.id === where.id) ?? null);
    db.cultura.findFirst.mockResolvedValue(null);
    db.cultura.create.mockImplementation(async ({ data }: any) => ({ id: 4, ...data }));
    db.cultura.update.mockImplementation(async ({ where, data }: any) => ({ ...cultures.find((c) => c.id === where.id), ...data }));
    db.sensor.findUnique.mockImplementation(async ({ where }: any) => sensors.find((s) => s.id === where.id) ?? null);
    db.dispositivo.findUnique.mockImplementation(async ({ where }: any) => devices.find((d) => d.codigo === where.codigo) ?? null);
    db.medicao.create.mockImplementation(async ({ data }: any) => ({ id: 99, ...data }));
    db.$transaction.mockImplementation(async (callback: any) => callback(db));
    db.$queryRaw.mockImplementation(async (strings: TemplateStringsArray, sensorId: number) => {
      if (!strings.join('').includes('FOR SHARE')) return [];
      const sensor = sensors.find((s) => s.id === sensorId);
      const lot = lots.find((l) => l.id === sensor?.dispositivo.talhao_id);
      return lot ? [{ status: lot.status }] : [];
    });
  });
  afterAll(async () => { await app?.close(); });

  it('código opcional normalizado, único globalmente e imutável após atribuição', async () => {
    const created = await req('post', '/lotes', 1, { ...input, codigo: ' t-01 ' }).expect(201);
    expect(created.body.codigo).toBe('T-01');
    await req('post', '/lotes', 1, { ...input, nome: 'Outro', propriedade_id: 2, codigo: 'T-01' }).expect(409);
    await req('patch', '/lotes/10', 2, { codigo: 'T-01' }).expect(409);
    const assigned = await req('patch', '/lotes/10', 2, { codigo: ' bv-03 ' }).expect(200);
    expect(assigned.body.codigo).toBe('BV-03');
    await req('patch', '/lotes/10', 2, { codigo: 'bv-03' }).expect(200);
    await req('patch', '/lotes/10', 1, { codigo: 'BV-04' }).expect(409);
    await req('patch', '/lotes/10', 1, { codigo: null }).expect(400);
    await req('patch', '/lotes/10', 1, { codigo: ' ' }).expect(400);
    const detail = await req('get', '/lotes/10', 2).expect(200);
    expect(detail.body.codigo).toBe('BV-03');
    const legacy = await req('get', '/lotes/20', 1).expect(200);
    expect(legacy.body.codigo).toBeNull();
  });
  it('filtro de código não substitui autorização contextual', async () => {
    lots[1].codigo = 'TI-02';
    await req('get', '/lotes?codigo=TI-02').expect(401);
    await req('get', '/lotes?codigo=TI-02', 5).expect(403);
    for (const id of [2, 3, 4]) {
      const other = await req('get', '/lotes?codigo=ti-02', id).expect(200);
      expect(other.body).toEqual([]);
      await req('patch', '/lotes/20', id, { codigo: 'TI-02' }).expect(403);
    }
    const admin = await req('get', '/lotes?codigo=%20ti-02%20&propriedade_id=2', 1).expect(200);
    expect(admin.body.map((item: any) => item.id)).toEqual([20]);
    await req('get', '/lotes?codigo=%20', 1).expect(400);
    const none = await req('get', '/lotes?codigo=T-99', 1).expect(200);
    expect(none.body).toEqual([]);
  });

  it('DELETE exige JWT, mantém escopo e nega papel técnico/COMUM', async () => {
    await req('delete', '/lotes/10').expect(401);
    await req('delete', '/lotes/20', 2).expect(403);
    await req('delete', '/lotes/10', 4).expect(403);
    await req('delete', '/lotes/10', 5).expect(403);
    expect(db.talhao.update).not.toHaveBeenCalled();
  });
  it.each([1, 2, 3])('usuário autorizado %i inativa logicamente, sem tocar nas relações', async (id) => {
    const before = structuredClone(lots[0]);
    const res = await req('delete', '/lotes/10', id).expect(200);
    expect(res.body.status).toBe('inativo');
    expect(res.body.culturas).toEqual(JSON.parse(JSON.stringify(before.culturas)));
    expect(res.body.dispositivos).toEqual(before.dispositivos);
    for (const model of ['talhao', 'talhao_Cultura', 'colheita', 'medicao', 'alerta']) expect(db[model].delete).not.toHaveBeenCalled();
    expect(db.talhao_Cultura.update).not.toHaveBeenCalled();
    expect(db.colheita.update).not.toHaveBeenCalled();
    expect(db.dispositivo.update).not.toHaveBeenCalled();
    expect(db.sensor.update).not.toHaveBeenCalled();
    await req('delete', '/lotes/10', id).expect(200);
    const list = await req('get', '/lotes', id).expect(200);
    expect(list.body.find((row: any) => row.id === 10).status).toBe('inativo');
  });
  it('ADMIN pode inativar talhão de outra propriedade', async () => {
    await req('delete', '/lotes/20', 1).expect(200);
    expect(lots[1].status).toBe('inativo');
  });
  it('listagem e detalhe preservam estrutura persistida para o frontend', async () => {
    const res = await req('get', '/lotes/10', 2).expect(200);
    expect(res.body).toMatchObject({ id: 10, nome: 'Lote 1', propriedade: { id: 1 }, area: 3, status: 'ativo', poligono: null, latitude: null, longitude: null });
    expect(res.body.culturas[0]).toMatchObject({ cultura: { id: 2, nome: 'Uva' }, status: 'ativo', data_plantio: '2026-01-01T00:00:00.000Z', colheitas: [{ data_prevista: '2026-06-01T00:00:00.000Z' }] });
  });
  it('POST/PATCH validam área, referências e preservam formato dos polígonos', async () => {
    await req('post', '/lotes', 1, { ...input, area: 11 }).expect(400);
    await req('post', '/lotes', 1, { ...input, cultura_id: 999 }).expect(404);
    await req('post', '/lotes', 1, { ...input, propriedade_id: 999 }).expect(404);
    const polygon = [[-9.4, -40.5], [-9.41, -40.5], [-9.41, -40.51]];
    const res = await req('post', '/lotes', 1, { ...input, poligono: polygon }).expect(201);
    expect(res.body.poligono).toEqual(polygon);
    await req('patch', '/lotes/10', 2, { area: 11 }).expect(400);
    await req('patch', '/lotes/10', 2, { poligono: null }).expect(200);
    expect(lots[0].poligono).toBeNull();
    await req('patch', '/lotes/10', 2, { cultura_id: 3 }).expect(400);
    await req('patch', '/lotes/10', 2, { data_plantio: '2026-02-01' }).expect(400);
  });
  it('talhão inativo rejeita leituras técnicas por sensor e por código mesmo com dispositivo ativo', async () => {
    await req('delete', '/lotes/10', 2).expect(200);
    for (const identity of [{ sensorId: 1 }, { codigoDispositivo: 'D-1' }]) {
      await request(app.getHttpServer()).post('/readings').set('x-api-key', 'isolated-iot').send({ ...identity, temperatura: 25, umidade: 50 }).expect(400);
    }
    expect(db.medicao.create).not.toHaveBeenCalled();
    expect(devices[0].status).toBe('ativo');
  });
  it('talhão ativo aceita leitura; política verifica status bloqueado no mesmo tx do insert', async () => {
    await request(app.getHttpServer()).post('/readings').set('x-api-key', 'isolated-iot').send({ sensorId: 1, temperatura: 25, umidade: 50 }).expect(201);
    expect(db.medicao.create).toHaveBeenCalledOnce();
    expect(db.$queryRaw.mock.calls[0][0].join('')).toContain('FOR SHARE OF t');
    expect(db.$queryRaw.mock.calls[0][1]).toBe(1);
  });
  it('ThingSpeak também não importa medições novas para talhão inativo', async () => {
    await req('delete', '/lotes/10', 2).expect(200);
    await req('get', '/thingspeak/salvar', 1).expect(400);
    expect(db.medicao.create).not.toHaveBeenCalled();
  });
  it('reativação explícita via PATCH permite leituras sem reativar hardware por efeito colateral', async () => {
    await req('delete', '/lotes/10', 2).expect(200);
    await req('patch', '/lotes/10', 2, { situacao: 'ativo' }).expect(200);
    await request(app.getHttpServer()).post('/readings').set('x-api-key', 'isolated-iot').send({ sensorId: 1, temperatura: 25, umidade: 50 }).expect(201);
    expect(db.dispositivo.update).not.toHaveBeenCalled();
  });
  it('política rejeita talhão ausente, sem inventar estado ativo', async () => {
    db.$queryRaw.mockResolvedValueOnce([]);
    await expect(assertTalhaoRecebeLeituras(db, 999)).rejects.toThrow('Talhão do sensor não encontrado');
  });
  it('culturas retornam dados persistidos para seletores sem limites fictícios', async () => {
    await req('get', '/culturas').expect(401);
    await req('get', '/culturas', 5).expect(403);
    for (const id of [1, 2, 3, 4]) {
      const result = await req('get', '/culturas', id).expect(200);
      expect(result.body).toEqual(cultures);
      expect(result.body[1].temperatura_min).toBeNull();
      expect(result.body[0]).not.toHaveProperty('ph_min');
      expect(result.body[0]).not.toHaveProperty('umidade_solo_min');
    }
  });
  it('culturas mantêm escrita ADMIN e não aceitam pH/umidade do solo', async () => {
    for (const id of [2, 3, 4]) await req('post', '/culturas', id, { nome: 'Outra' }).expect(403);
    await req('post', '/culturas', 1, { nome: 'Outra', ph_min: 5 }).expect(400);
    await req('post', '/culturas', 1, { nome: 'Outra', umidade_solo_min: 10 }).expect(400);
    await req('patch', '/culturas/2', 1, { temperatura_min: 35 }).expect(400);
    const result = await req('patch', '/culturas/2', 1, { descricao: 'Nova descrição' }).expect(200);
    expect(result.body.temperatura_min).toBe(18);
    expect(result.body.umidade_max).toBe(80);
  });
});
