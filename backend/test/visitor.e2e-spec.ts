import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { VISITOR_AUDIENCE, VISITOR_EMAIL } from '../src/auth/visitor-policy.js';

type Row = Record<string, unknown>;
function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'AND') return (value as Row[]).every(w => matches(row, w));
    if (value && typeof value === 'object') {
      const condition = value as Row;
      if ('in' in condition) return (condition.in as unknown[]).includes(row[key]);
      if ('not' in condition) return row[key] !== condition.not;
      if ('some' in condition) return (row[key] as Row[]).some(x => matches(x, condition.some as Row));
      return matches(row[key] as Row, condition);
    }
    return row[key] === value;
  });
}
function model(rows: Row[]) {
  return {
    findMany: vi.fn(async (args: { where?: Row } = {}) => rows.filter(r => matches(r, args.where))),
    findFirst: vi.fn(async (args: { where?: Row }) => rows.find(r => matches(r, args.where)) ?? null),
    findUnique: vi.fn(async (args: { where?: Row }) => rows.find(r => matches(r, args.where)) ?? null),
    count: vi.fn(async () => 0), groupBy: vi.fn(async () => []),
    aggregate: vi.fn(async () => ({ _avg: { temperatura: null, umidade: null, umidade_solo: null } })),
    create: vi.fn(), update: vi.fn(), delete: vi.fn(),
  };
}

describe('Visitante HTTP: autenticação real e isolamento com Prisma sintético', () => {
  let app: INestApplication, jwt: JwtService, token: string;
  let enabled = 'true';
  const user = { id: 4, nome: 'Teste COMUM E7-A', email: VISITOR_EMAIL, tipo: 'COMUM', status: 'ATIVO', tokenVersion: 0 };
  const properties = [1, 3, 4, 5, 99].map(id => ({ id, nome: 'Propriedade '+id, empresa_id: 2 }));
  const lots = properties.map(p => ({ id: p.id * 10, codigo: 'T-'+p.id, propriedade_id: p.id, nome: 'Talhão '+p.id, propriedade: p, culturas: [], dispositivos: [] }));
  const db = {
    onModuleInit: vi.fn(), usuario: model([user, { ...user, id: 7, email: 'other@example.com' }]), propriedade: model(properties), talhao: model(lots),
    usuario_Propriedade: model([]), cultura: model([
      { id: 10, nome: 'Demo', talhoes: [{ talhao: { propriedade_id: 3 } }] },
      { id: 20, nome: 'Legada', talhoes: [{ talhao: { propriedade_id: 1 } }] },
    ]),
    sensor: model([]), dispositivo: model([]), medicao: model([]), alerta: model([]),
    valor_Mercado: model([]), $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>): Promise<unknown> => work(db)),
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(ConfigService).useValue({
        getOrThrow: () => 'visitor-e2e-isolated-secret',
        get: (key: string, fallback?: unknown) => key === 'VISITOR_ACCESS_ENABLED' ? enabled : key === 'MERCADO_FONTES_ATIVAS' ? '' : fallback,
      }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init(); jwt = app.get(JwtService);
    const response = await request(app.getHttpServer()).post('/auth/visitante').send({}).expect(200);
    token = response.body.accessToken;
  });
  beforeEach(() => { enabled = 'true'; user.status = 'ATIVO'; user.tipo = 'COMUM'; user.tokenVersion = 0; vi.clearAllMocks(); });
  afterAll(async () => { await app?.close(); });
  const get = (path: string, bearer = token) => request(app.getHttpServer()).get(path).set('Authorization', 'Bearer '+bearer);

  it('contrato sem credenciais, cache desativado e JWT de 15 minutos', async () => {
    const r = await request(app.getHttpServer()).post('/auth/visitante').send({}).expect(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body).toMatchObject({ tokenType: 'Bearer', expiresIn: 900, somenteLeitura: true, propriedadesPermitidas: [3, 4, 5], user: { id: 4, tipo: 'COMUM', visitante: true } });
    expect(r.body).not.toHaveProperty('senha');
    expect(jwt.verify(r.body.accessToken, { audience: VISITOR_AUDIENCE })).toMatchObject({ sub: 4, visitante: true });
  });
  it('não aceita identidade ou escopo no corpo público', async () => {
    await request(app.getHttpServer()).post('/auth/visitante').send({ sub: 1, propriedades: [99] }).expect(400);
  });
  it('perfil informa apenas leitura e propriedades demonstrativas', async () => {
    const r = await get('/auth/me').expect(200);
    expect(r.body).toMatchObject({ tipo: 'COMUM', visitante: true, acessoGlobal: false, somenteLeitura: true });
    expect(r.body.propriedades.map((p: { id: number }) => p.id)).toEqual([3, 4, 5]);
    expect(r.body.propriedades.every((p: { permissoes: string[] }) => p.permissoes.every(v => v.endsWith(':consultar')))).toBe(true);
  });
  it('lista propriedades sem expor legadas ou outras', async () => {
    const r = await get('/propriedades').expect(200); expect(r.body.map((p: { id: number }) => p.id)).toEqual([3, 4, 5]);
    await get('/propriedades/1').expect(404); await get('/propriedades/99').expect(404);
  });
  it('mapas e talhões mantêm o filtro de propriedade no SQL', async () => {
    const r = await get('/lotes').expect(200); expect(r.body.map((l: { propriedade_id: number }) => l.propriedade_id)).toEqual([3, 4, 5]);
    await get('/lotes/10').expect(403);
    const filtered = await get('/lotes?propriedade_id=99').expect(200); expect(filtered.body).toEqual([]);
  });
  it('culturas são limitadas aos plantios demonstrativos', async () => {
    const r = await get('/culturas').expect(200); expect(r.body.map((c: { id: number }) => c.id)).toEqual([10]);
    await get('/culturas/20').expect(404);
  });
  it('predição de código fora do escopo não consulta analytics', async () => {
    await get('/predicoes/vigor/T-99').expect(404); expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it.each(['/dashboard/resumo', '/dashboard/indicadores', '/dashboard/historico', '/predicoes/modelo', '/predicoes/fatores', '/mercado/analytics/serie', '/mercado/referencias', '/mercado/previsao?horizonte_dias=7', '/mercado/modelo'])('disponibiliza consulta %s sem escrita', async path => {
    await get(path).expect(200);
    for (const m of [db.usuario, db.talhao, db.dispositivo, db.medicao, db.alerta]) {
      expect(m.create).not.toHaveBeenCalled(); expect(m.update).not.toHaveBeenCalled(); expect(m.delete).not.toHaveBeenCalled();
    }
  });
  it.each(['/readings/latest', '/readings/historico?limit=1', '/devices', '/predicoes/talhoes'])('consulta permitida e filtrada: %s', async path => {
    await get(path).expect(200);
    const calls = [...db.sensor.findMany.mock.calls, ...db.medicao.findMany.mock.calls, ...db.dispositivo.findMany.mock.calls, ...db.talhao.findMany.mock.calls];
    expect(JSON.stringify(calls)).toContain('[3,4,5]');
  });
  it.each([
    ['post', '/lotes'], ['patch', '/lotes/30'], ['post', '/devices'], ['patch', '/devices/1/status'],
    ['post', '/users/admin'], ['patch', '/users/4'], ['post', '/propriedades/3/equipe'],
    ['delete', '/propriedades/3/equipe/4'], ['get', '/propriedades/3/equipe'],
    ['get', '/thingspeak/enviar'], ['get', '/thingspeak/salvar'], ['get', '/thingspeak/dados'],
    ['post', '/readings'], ['patch', '/alerts/1/view'], ['patch', '/alerts/1/resolve'],
    ['get', '/alerts'], ['get', '/users'], ['post', '/mercado/atualizar'],
    ['post', '/ia/qualidade-uva'], ['post', '/auth/logout'], ['post', '/auth/login'],
  ] as const)('bloqueia %s %s antes de qualquer escrita', async (method, path) => {
    await request(app.getHttpServer())[method](path).set('Authorization', 'Bearer '+token).send({}).expect(403);
    expect(db.$transaction).not.toHaveBeenCalled();
    for (const m of [db.usuario, db.talhao, db.dispositivo, db.medicao, db.alerta]) {
      expect(m.create).not.toHaveBeenCalled(); expect(m.update).not.toHaveBeenCalled(); expect(m.delete).not.toHaveBeenCalled();
    }
  });
  it('token expirado, assinatura inválida e audiência errada recebem 401', async () => {
    const payload = { sub: 4, email: VISITOR_EMAIL, tipo: 'COMUM', visitante: true, tokenVersion: 0 };
    for (const bearer of [jwt.sign(payload, { expiresIn: -1, audience: VISITOR_AUDIENCE }), jwt.sign(payload, { audience: 'other' }), token.slice(0, -8)+'invalid']) {
      await get('/auth/me', bearer).expect(401);
    }
  });
  it('desativar configuração bloqueia emissão e tokens já emitidos', async () => {
    enabled = 'false'; await request(app.getHttpServer()).post('/auth/visitante').send({}).expect(503);
    await get('/auth/me').expect(503);
  });
  it('inativação, reclassificação ou revogação invalidam o JWT', async () => {
    user.status = 'INATIVO'; await get('/auth/me').expect(401);
    user.status = 'ATIVO'; user.tipo = 'ADMIN'; await get('/auth/me').expect(401);
    user.tipo = 'COMUM'; user.tokenVersion++; await get('/auth/me').expect(401);
  });
  it('COMUM sem claim visitante não recebe acesso extra, inclusive ID 4', async () => {
    for (const id of [4, 7]) {
      const bearer = jwt.sign({ sub: id, tipo: 'COMUM', tokenVersion: 0 });
      await get('/readings/latest', bearer).expect(403);
      if (id === 4) { const r = await get('/propriedades', bearer).expect(200); expect(r.body).toEqual([]); }
    }
  });
  it('limita o endpoint público sem confiar em X-Forwarded-For', async () => {
    let limited = false;
    for (let i = 0; i < 11; i++) {
      const r = await request(app.getHttpServer()).post('/auth/visitante').set('X-Forwarded-For', '198.51.100.'+i).send({});
      if (r.status === 429) { limited = true; expect(r.headers['retry-after']).toBe('60'); break; }
      expect(r.status).toBe(200);
    }
    expect(limited).toBe(true);
  });
});
