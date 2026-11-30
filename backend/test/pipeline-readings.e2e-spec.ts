import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'node:crypto';
import type { IncomingHttpHeaders, Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('Autenticação técnica exclusiva de GET /readings', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let pipelineKey: string;
  let deviceKey: string;
  let configured: string | undefined;
  const users = ['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM', 'PROPRIETARIO']
    .map((tipo, i) => ({ id: i + 1, nome: `Pessoa ${i + 1}`, email: `p${i + 1}@example.com`, tipo, status: 'ATIVO', tokenVersion: 0 }));
  const measurements = [1, 2].map((id) => ({
    id, sensor_id: id, data_hora: new Date(`2026-11-0${id}T12:00:00Z`), temperatura: 25, umidade: 50,
    umidade_solo: null, luminosidade: 0, precipitacao: null, pressao: 1013,
    sensor: { id, dispositivo: { id, codigo: `EXISTENTE-${id}`, talhao_id: id, talhao: { id, propriedade_id: id * 10 } } }, alertas: [],
  }));
  const db = { usuario: { findUnique: vi.fn() }, usuario_Propriedade: { findMany: vi.fn() }, medicao: { findMany: vi.fn() } };
  function matches(row: any, where: any = {}): boolean {
    return Object.entries(where).every(([key, value]: [string, any]) => {
      if (key === 'AND') return value.every((part: any) => matches(row, part));
      if (value && typeof value === 'object') {
        if ('in' in value) return value.in.includes(row[key]);
        if ('gte' in value || 'lte' in value) return (!value.gte || row[key] >= value.gte) && (!value.lte || row[key] <= value.lte);
        return row[key] !== undefined && matches(row[key], value);
      }
      return row[key] === value;
    });
  }
  beforeAll(async () => {
    pipelineKey = randomBytes(32).toString('base64url');
    deviceKey = randomBytes(32).toString('base64url');
    const signingSecret = randomBytes(32).toString('base64url');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(ConfigService).useValue({
        getOrThrow: () => signingSecret,
        get: (key: string, fallback?: unknown) => key === 'PIPELINE_API_KEY' ? configured : key === 'DEVICE_API_KEY' ? deviceKey : key === 'MERCADO_FONTES_ATIVAS' ? '' : fallback,
      }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    jwt = app.get(JwtService);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    configured = pipelineKey;
    db.usuario.findUnique.mockImplementation(async ({ where }) => users.find((u) => u.id === where.id) ?? null);
    db.usuario_Propriedade.findMany.mockImplementation(async ({ where }) => where.usuario_id >= 2 && where.usuario_id <= 4
      ? [{ propriedade_id: 10, papel_vinculo: users[where.usuario_id - 1].tipo }] : []);
    db.medicao.findMany.mockImplementation(async ({ where, take }) => measurements.filter((row) => matches(row, where)).sort((a, b) => b.id - a.id).slice(0, take));
  });
  afterAll(async () => { await app?.close(); });
  const token = (id: number, options: object = {}) => jwt.sign({ sub: id, tokenVersion: 0 }, options);

  it('chave válida extrai array com propriedades distintas, sem resolver usuário ADMIN', async () => {
    const res = await request(app.getHttpServer()).get('/readings').set('x-pipeline-key', pipelineKey).expect(200);
    expect(res.body).toEqual(JSON.parse(JSON.stringify([...measurements].reverse())));
    expect(db.usuario.findUnique).not.toHaveBeenCalled();
    expect(db.usuario_Propriedade.findMany).not.toHaveBeenCalled();
    expect(db.medicao.findMany.mock.calls[0][0].where.AND).toEqual([{}]);
  });
  it('pipeline preserva telemetria parcial e nulls no mesmo contrato de array', async () => {
    const partial = { ...measurements[0], temperatura: null, umidade: null, umidade_solo: 0 };
    db.medicao.findMany.mockResolvedValueOnce([partial]);
    const response = await request(app.getHttpServer()).get('/readings').set('x-pipeline-key', pipelineKey).expect(200);
    expect(response.body).toEqual(JSON.parse(JSON.stringify([partial])));
    expect(response.body[0]).toMatchObject({ temperatura: null, umidade: null, umidade_solo: 0 });
    expect(response.body).not.toHaveProperty('data');
  });
  it('pipeline preserva filtros e contrato legado sem envelope', async () => {
    const res = await request(app.getHttpServer()).get('/readings?talhaoId=1&sensorId=1&limit=1')
      .set('x-pipeline-key', pipelineKey).expect(200);
    expect(res.body.map((row: any) => row.id)).toEqual([1]);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).not.toHaveProperty('meta');
    expect(res.body[0]).toMatchObject({ luminosidade: 0, umidade_solo: null });
  });
  it.each(['ausente', 'invalida', 'comprimento-diferente', 'duplicada'])('chave %s retorna 401 sem ler banco', async (mode) => {
    const req = request(app.getHttpServer()).get('/readings');
    const receivedPipelineKeys: string[] = [];
    if (mode === 'invalida') req.set('x-pipeline-key', randomBytes(32).toString('base64url'));
    if (mode === 'comprimento-diferente') req.set('x-pipeline-key', randomBytes(2).toString('hex'));
    if (mode === 'duplicada') {
      const server: Server = app.getHttpServer();
      server.once('request', (incoming) => {
        for (let i = 0; i < incoming.rawHeaders.length; i += 2) {
          if (incoming.rawHeaders[i].toLowerCase() === 'x-pipeline-key') receivedPipelineKeys.push(incoming.rawHeaders[i + 1]);
        }
      });
      req.set({ 'x-pipeline-key': [pipelineKey, pipelineKey] } satisfies IncomingHttpHeaders);
    }
    await req.expect(401);
    if (mode === 'duplicada') expect(receivedPipelineKeys).toEqual([pipelineKey, pipelineKey]);
    expect(db.medicao.findMany).not.toHaveBeenCalled();
  });
  it.each([undefined, '', '   '])('configuração %j desabilita pipeline, mantendo JWT com o mesmo escopo', async (value) => {
    configured = value;
    await request(app.getHttpServer()).get('/readings').set('x-pipeline-key', pipelineKey).expect(401);
    const res = await request(app.getHttpServer()).get('/readings').set('Authorization', `Bearer ${token(2)}`).expect(200);
    expect(res.body.map((row: any) => row.id)).toEqual([1]);
  });
  it.each([2, 3, 4])('JWT do usuário %i mantém isolamento mesmo com chave do pipeline válida', async (id) => {
    const res = await request(app.getHttpServer()).get('/readings').set('Authorization', `Bearer ${token(id)}`)
      .set('x-pipeline-key', pipelineKey).expect(200);
    expect(res.body.map((row: any) => row.id)).toEqual([1]);
    await request(app.getHttpServer()).get('/readings?talhaoId=2').set('Authorization', `Bearer ${token(id)}`)
      .set('x-pipeline-key', pipelineKey).expect(200).expect([]);
  });
  it('JWT ADMIN continua global; sem vínculo/COMUM continua 403', async () => {
    const admin = await request(app.getHttpServer()).get('/readings').set('Authorization', `Bearer ${token(1)}`).expect(200);
    expect(admin.body).toHaveLength(2);
    for (const id of [5, 6]) await request(app.getHttpServer()).get('/readings')
      .set('Authorization', `Bearer ${token(id)}`).set('x-pipeline-key', pipelineKey).expect(403);
  });
  it.each(['invalido', 'expirado', 'revogado'])('JWT %s não é substituído pela chave do pipeline', async (mode) => {
    const jwtValue = mode === 'invalido' ? randomBytes(12).toString('hex') : mode === 'expirado' ? token(2, { expiresIn: -1 }) : jwt.sign({ sub: 2, tokenVersion: 99 });
    await request(app.getHttpServer()).get('/readings').set('Authorization', `Bearer ${jwtValue}`)
      .set('x-pipeline-key', pipelineKey).expect(401);
    expect(db.medicao.findMany).not.toHaveBeenCalled();
  });
  it.each(['x-api-key', 'x-device-token'])('DEVICE_API_KEY via %s não autentica leitura', async (header) => {
    await request(app.getHttpServer()).get('/readings').set(header, deviceKey).expect(401);
    await request(app.getHttpServer()).get('/readings').set('x-pipeline-key', deviceKey).expect(401);
  });
  it.each(['apiKey', 'pipelineKey', 'x-pipeline-key', 'PIPELINE_API_KEY'])('não aceita segredo na query %s', async (name) => {
    await request(app.getHttpServer()).get('/readings').query({ [name]: pipelineKey }).expect(401);
    expect(db.medicao.findMany).not.toHaveBeenCalled();
  });
  it.each([
    ['get', '/readings/latest'], ['get', '/readings/historico'], ['post', '/readings'],
    ['get', '/devices'], ['post', '/devices'], ['get', '/alerts'], ['patch', '/alerts/1/resolve'],
    ['get', '/dashboard/resumo'], ['get', '/auth/me'], ['get', '/users'], ['get', '/propriedades'],
    ['get', '/thingspeak/dados'],
  ])('chave não autentica %s %s', async (method, path) => {
    const agent = request(app.getHttpServer());
    const req = method === 'post' ? agent.post(path) : method === 'patch' ? agent.patch(path) : agent.get(path);
    await req.set('x-pipeline-key', pipelineKey).expect(401);
    expect(db.medicao.findMany).not.toHaveBeenCalled();
  });
  it('filtros inválidos continuam retornando 400 mesmo com pipeline autenticado', async () => {
    await request(app.getHttpServer()).get('/readings?talhaoId=abc').set('x-pipeline-key', pipelineKey).expect(400);
    expect(db.medicao.findMany).not.toHaveBeenCalled();
  });
});
