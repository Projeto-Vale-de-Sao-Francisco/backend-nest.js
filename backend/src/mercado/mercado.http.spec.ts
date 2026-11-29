import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../app.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { FONTES_MERCADO } from './fontes/mercado-fontes.service.js';
import { PtaxService } from './fontes/ptax.service.js';
import { HttpSeguroService } from './fontes/http-seguro.service.js';

type Row = Record<string, any>;
function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'AND') return value.every((part: Row) => matches(row, part));
    if (key === 'OR') return value.some((part: Row) => matches(row, part));
    if (key === 'NOT') return !matches(row, value);
    const actual = row?.[key];
    if (value instanceof Date) return actual instanceof Date && actual.getTime() === value.getTime();
    if (value && typeof value === 'object') {
      if ('equals' in value) return value.mode === 'insensitive' ? String(actual).toLowerCase() === value.equals.toLowerCase() : actual === value.equals;
      if ('contains' in value) return actual != null && (value.mode === 'insensitive' ? String(actual).toLowerCase().includes(value.contains.toLowerCase()) : String(actual).includes(value.contains));
      if ('gte' in value || 'lte' in value) return actual != null && (value.gte === undefined || actual >= value.gte) && (value.lte === undefined || actual <= value.lte);
      return matches(actual, value);
    }
    return actual === value;
  });
}

describe('Mercado HTTP (Prisma, Comex Stat e PTAX simulados)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let values: Row[];
  const cultures = [{ id: 1, nome: 'Manga', variedade: 'Palmer' }, { id: 2, nome: 'Uva', variedade: null }];
  const users = ['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM'].map((tipo, i) => ({ id: i + 1, tipo, nome: 'Teste', email: 'teste@example.com', status: 'ATIVO', tokenVersion: 0 }));
  const now = new Date();
  const month = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  const db = { usuario: { findUnique: vi.fn() }, cultura: { findUnique: vi.fn() }, valor_Mercado: { findMany: vi.fn(), count: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() }, $transaction: vi.fn() };
  const source = { id: 'comexstat', nome: 'Comex Stat simulado em teste', suporta: () => true, buscar: vi.fn() };
  const ptax = { cotacaoAtual: vi.fn() };
  const http = { json: vi.fn() };
  function get(path: string, id?: number) {
    const req = request(app.getHttpServer()).get(path);
    return id ? req.set('Authorization', `Bearer ${jwt.sign({ sub: id, tokenVersion: 0 })}`) : req;
  }
  function write(method: 'post' | 'patch', path: string, id: number, body: object) {
    return request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${jwt.sign({ sub: id, tokenVersion: 0 })}`).send(body);
  }
  beforeAll(async () => {
    vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Rede real proibida'); }));
    const secret = randomBytes(32).toString('hex');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(FONTES_MERCADO).useValue([source])
      .overrideProvider(PtaxService).useValue(ptax)
      .overrideProvider(HttpSeguroService).useValue(http)
      .overrideProvider(ConfigService).useValue({ getOrThrow: () => secret, get: (key: string, fallback?: unknown) => key === 'MERCADO_FONTES_ATIVAS' ? 'comexstat' : fallback })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init(); jwt = app.get(JwtService);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    values = [
      { id: 1, cultura_id: 1, mercado_destino: 'Argentina', pais_destino: 'Argentina', moeda: 'USD', unidade_medida: 'kg', preco: new Prisma.Decimal('2'), data_referencia: month(-2), demanda_estimada: 100 },
      { id: 2, cultura_id: 1, mercado_destino: 'Argentina', pais_destino: 'Argentina', moeda: 'USD', unidade_medida: 'kg', preco: new Prisma.Decimal('2.5'), data_referencia: month(-1), demanda_estimada: 110 },
      { id: 3, cultura_id: 1, mercado_destino: 'Argentina', pais_destino: 'Argentina', moeda: 'BRL', unidade_medida: 'kg', preco: new Prisma.Decimal('10'), data_referencia: month(-1), demanda_estimada: null },
      { id: 4, cultura_id: 1, mercado_destino: 'Chile', pais_destino: 'Chile', moeda: 'USD', unidade_medida: 'ton', preco: new Prisma.Decimal('2000'), data_referencia: month(-1), demanda_estimada: null },
      { id: 5, cultura_id: 2, mercado_destino: 'Argentina', pais_destino: 'Argentina', moeda: 'USD', unidade_medida: 'kg', preco: new Prisma.Decimal('4'), data_referencia: month(-1), demanda_estimada: null },
    ].map((v) => ({ ...v, cultura: cultures.find((c) => c.id === v.cultura_id) }));
    db.usuario.findUnique.mockImplementation(async ({ where }) => users.find((u) => u.id === where.id) ?? null);
    db.cultura.findUnique.mockImplementation(async ({ where }) => cultures.find((c) => c.id === where.id) ?? null);
    const filtered = (args: Row) => values.filter((v) => matches(v, args.where));
    db.valor_Mercado.findMany.mockImplementation(async (args: Row) => {
      let result = filtered(args);
      for (const order of [...(args.orderBy ?? [])].reverse()) {
        const [field, dir] = Object.entries(order)[0];
        result = result.toSorted((a, b) => (a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0) * (dir === 'asc' ? 1 : -1));
      }
      if (args.distinct) result = result.filter((row, index, array) => array.findIndex((r) => args.distinct.every((field: string) => r[field] === row[field])) === index);
      return result.slice(args.skip ?? 0, args.take === undefined ? undefined : (args.skip ?? 0) + args.take);
    });
    db.valor_Mercado.count.mockImplementation(async (args: Row) => filtered(args).length);
    db.valor_Mercado.findUnique.mockImplementation(async (args: Row) => filtered(args)[0] ?? null);
    db.valor_Mercado.findFirst.mockImplementation(async (args: Row) => filtered(args)[0] ?? null);
    db.valor_Mercado.create.mockImplementation(async ({ data }: Row) => { const row = { id: 100, ...data, demanda_estimada: data.demanda_estimada ?? null, cultura: cultures.find((c) => c.id === data.cultura_id) }; values.push(row); return row; });
    db.valor_Mercado.update.mockImplementation(async ({ where, data }: Row) => { const row = values.find((v) => v.id === where.id)!; Object.assign(row, data); return row; });
    db.$transaction.mockImplementation(async (callback) => callback(db));
    source.buscar.mockResolvedValue([{ mercadoDestino: 'Argentina', paisDestino: 'Argentina', preco: '3', moeda: 'USD', unidadeMedida: 'kg', dataReferencia: month(-1), demandaEstimada: 120 }]);
    ptax.cotacaoAtual.mockResolvedValue({ usd_brl: 5, data: '2026-11-27 13:00:00', fonte: 'BCB PTAX' });
    http.json.mockImplementation(() => { throw new Error('Chamada externa real proibida'); });
  });
  afterEach(() => { expect(http.json).not.toHaveBeenCalled(); expect(globalThis.fetch).not.toHaveBeenCalled(); });
  afterAll(async () => { await app?.close(); vi.unstubAllGlobals(); });

  it.each(['/mercado', '/mercado/1', '/mercado/resumo', '/mercado/serie', '/mercado/cotacao?cultura_id=1', '/mercado/fontes'])('%s exige JWT e bloqueia COMUM', async (path) => {
    await get(path).expect(401); await get(path, 5).expect(403);
  });
  it.each([1, 2, 3, 4])('perfil %s consulta catálogo global sem precisar de vínculo por propriedade', async (userId) => {
    const list = await get('/mercado?cultura_id=1&variedade=Palmer&pais_destino=Argentina&moeda=USD&unidade_medida=kg&page=1&limit=1', userId).expect(200);
    expect(list.body.meta).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });
    expect(list.body.data[0]).toMatchObject({ id: 2, preco: '2.5', cultura: { variedade: 'Palmer' }, pais_destino: 'Argentina', moeda: 'USD', unidade_medida: 'kg' });
    const serie = await get('/mercado/serie?cultura=Manga&destino=Argentina&periodo=12m&moeda=USD', userId).expect(200);
    expect(serie.body.grupos).toHaveLength(1);
    expect(serie.body.grupos[0]).toMatchObject({ variacao_percentual: '25', cotacao_instantanea: false });
    expect(source.buscar).not.toHaveBeenCalled(); expect(ptax.cotacaoAtual).not.toHaveBeenCalled();
  });
  it('paginação estável, novas condições e dados ausentes preservam o contrato', async () => {
    const page = await get('/mercado?cultura_id=1&pais_destino=Argentina&moeda=USD&page=2&limit=1', 2).expect(200);
    expect(page.body.data.map((v: Row) => v.id)).toEqual([1]);
    expect((await get('/mercado?cultura_id=999', 2).expect(200)).body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0, totalPages: 0 } });
    expect((await get('/mercado/serie?destino=Inexistente&periodo=12m', 2).expect(200)).body.grupos).toEqual([]);
    await get('/mercado/999', 2).expect(404);
  });
  it('série separa países, moeda e unidade sem interpolar períodos', async () => {
    const result = await get('/mercado/serie?cultura_id=1&periodo=12m', 2).expect(200);
    expect(result.body.grupos).toHaveLength(3);
    const usd = result.body.grupos.find((g: Row) => g.moeda === 'USD' && g.unidade_medida === 'kg');
    expect(usd.pontos.map((p: Row) => p.preco)).toEqual(['2', '2.5']);
    expect(usd.pontos.map((p: Row) => p.variacao_percentual)).toEqual([null, '25']);
    for (const g of result.body.grupos.filter((g: Row) => g !== usd)) { expect(g.pontos).toHaveLength(1); expect(g.variacao_percentual).toBeNull(); }
  });
  it('não divide por referência zero nem fabrica variação com lacunas', async () => {
    values[0].preco = new Prisma.Decimal(0);
    const result = await get('/mercado/serie?cultura_id=1&periodo=12m&moeda=USD&unidade_medida=kg', 2).expect(200);
    expect(result.body.grupos[0].variacao_percentual).toBeNull();
  });
  it.each([2, 3, 4])('perfil %s não cadastra, edita nem força atualização', async (userId) => {
    await write('post', '/mercado', userId, {}).expect(403);
    await write('patch', '/mercado/1', userId, { preco: '3' }).expect(403);
    await write('post', '/mercado/atualizar', userId, { cultura_id: 1, forcar: true }).expect(403);
    expect(source.buscar).not.toHaveBeenCalled(); expect(db.valor_Mercado.create).not.toHaveBeenCalled();
  });
  it('ADMIN continua cadastrando e editando registros', async () => {
    await write('post', '/mercado', 1, { cultura_id: 2, mercado_destino: 'Chile', pais_destino: 'Chile', moeda: 'USD', unidade_medida: 'kg', preco: '2.25', data_referencia: month(-2).toISOString() }).expect(201);
    const update = await write('patch', '/mercado/1', 1, { preco: '2.75' }).expect(200);
    expect(update.body.preco).toBe('2.75');
  });
  it('preserva cache de atualização, restrição administrativa e data da PTAX', async () => {
    const force = await write('post', '/mercado/atualizar', 1, { cultura_id: 1, forcar: true }).expect(200);
    expect(force.body.fontes[0].status).toBe('atualizada');
    const cached = await write('post', '/mercado/atualizar', 3, { cultura_id: 1, forcar: false }).expect(200);
    expect(cached.body.fontes[0].status).toBe('cache');
    expect(source.buscar).toHaveBeenCalledTimes(1);
    const quote = await get('/mercado/cotacao?cultura_id=1', 4).expect(200);
    expect(quote.body.cambio).toEqual({ usd_brl: 5, data: '2026-11-27 13:00:00', fonte: 'BCB PTAX' });
    expect(quote.body.desatualizado).toBe(false);
    const serie = await get('/mercado/serie?cultura_id=1&periodo=12m', 4).expect(200);
    expect(serie.body.grupos[0].desatualizado).toBe(false);
    expect(serie.body.grupos[0].atualizado_em).toBe(force.body.fontes[0].atualizado_em);
  });
  it.each(['/mercado?page=0', '/mercado?limit=101', '/mercado?page=2147483647&limit=100', '/mercado?moeda=xx', '/mercado/serie?periodo=7d', '/mercado/serie?destino=', '/mercado/serie?periodo=12m&periodo=90d', '/mercado/serie?frete=1'])('valida filtros em %s', async (path) => {
    await get(path, 2).expect(400);
    expect(db.valor_Mercado.findMany).not.toHaveBeenCalled();
  });
});
