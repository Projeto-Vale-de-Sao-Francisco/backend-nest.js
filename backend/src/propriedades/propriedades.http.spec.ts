import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { AppModule } from '../app.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';

describe('Propriedades HTTP (JWT real e Prisma simulado)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let links: any[];
  let properties: any[];
  const users = ['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM', 'PROPRIETARIO', 'PROPRIETARIO', 'PROPRIETARIO']
    .map((tipo, i) => ({ id: i + 1, nome: `Pessoa ${i + 1}`, email: `p${i + 1}@example.com`, tipo, status: 'ATIVO', tokenVersion: 0 }));
  const input = { empresa_id: 1, nome: 'Fazenda nova', municipio: 'Petrolina', estado: 'PE', area_total: 20, status: 'ativo' };
  const companies = [{ id: 1, razao_social: 'Empresa 1', nome_fantasia: null }, { id: 2, razao_social: 'Empresa 2', nome_fantasia: 'Marca' }];
  const db = {
    usuario: { findUnique: vi.fn() }, usuario_Propriedade: { findMany: vi.fn() },
    empresa: { findUnique: vi.fn() },
    propriedade: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
  };
  function matches(row: any, where: any = {}): boolean {
    return Object.entries(where).every(([key, value]: [string, any]) => {
      if (key === 'AND') return value.every((part: any) => matches(row, part));
      if (key === 'usuarios') return links.some((link) => link.propriedade_id === row.id && matches(link, value.some));
      if (value && typeof value === 'object') {
        if ('in' in value) return value.in.includes(row[key]);
        if ('equals' in value) return value.mode === 'insensitive' ? row[key].toLowerCase() === value.equals.toLowerCase() : row[key] === value.equals;
        throw new Error(`Predicado não suportado pelo mock: ${key}`);
      }
      return row[key] === value;
    });
  }
  const responseRow = (row: any) => ({ ...row, empresa: companies.find((c) => c.id === row.empresa_id) });
  function req(method: 'get' | 'post' | 'patch', path: string, userId?: number, body?: object) {
    const agent = request(app.getHttpServer());
    const result = method === 'get' ? agent.get(path) : method === 'post' ? agent.post(path) : agent.patch(path);
    if (userId !== undefined) result.set('Authorization', `Bearer ${jwt.sign({ sub: userId, tokenVersion: 0 })}`);
    if (body !== undefined) result.send(body);
    return result;
  }
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(ConfigService).useValue({
        getOrThrow: () => 'propriedades-test-secret',
        get: (key: string, fallback?: unknown) => key === 'MERCADO_FONTES_ATIVAS' ? '' : fallback,
      }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    jwt = app.get(JwtService);
  });
  beforeEach(() => {
    vi.resetAllMocks();
    properties = [
      { id: 10, ...input, nome: 'Fazenda A', latitude: null, longitude: null },
      { id: 20, ...input, nome: 'Fazenda B', latitude: -9.4, longitude: -40.5 },
      { id: 30, ...input, nome: 'Fazenda C', empresa_id: 2, latitude: 0, longitude: 0 },
    ];
    links = [
      { usuario_id: 2, propriedade_id: 10, papel_vinculo: 'PROPRIETARIO', status: 'ativo' },
      { usuario_id: 3, propriedade_id: 10, papel_vinculo: 'PRODUTOR', status: 'ativo' },
      { usuario_id: 4, propriedade_id: 10, papel_vinculo: 'AGRONOMO', status: 'ativo' },
      { usuario_id: 5, propriedade_id: 10, papel_vinculo: 'PROPRIETARIO', status: 'ativo' },
      { usuario_id: 7, propriedade_id: 20, papel_vinculo: 'PROPRIETARIO', status: 'INATIVO' },
      { usuario_id: 8, propriedade_id: 10, papel_vinculo: 'AGRONOMO', status: 'ativo' },
    ];
    db.usuario.findUnique.mockImplementation(async ({ where }) => users.find((u) => u.id === where.id) ?? null);
    db.usuario_Propriedade.findMany.mockImplementation(async ({ where }) => links.filter((link) => matches(link, where)));
    db.empresa.findUnique.mockImplementation(async ({ where }) => companies.find((c) => c.id === where.id) ?? null);
    db.propriedade.findMany.mockImplementation(async ({ where }) => properties.filter((row) => matches(row, where)).map(responseRow));
    db.propriedade.findFirst.mockImplementation(async ({ where }) => {
      const row = properties.find((p) => matches(p, where));
      return row ? responseRow(row) : null;
    });
    db.propriedade.create.mockImplementation(async ({ data }) => responseRow({ id: 40, latitude: null, longitude: null, ...data }));
    db.propriedade.update.mockImplementation(async ({ where, data }) => {
      const row = properties.find((p) => matches(p, where));
      if (!row) throw new Prisma.PrismaClientKnownRequestError('missing', { code: 'P2025', clientVersion: 'test' });
      return responseRow({ ...row, ...data });
    });
    db.$transaction.mockImplementation(async (callback) => callback(db));
  });
  afterAll(async () => { await app?.close(); });

  it.each([['get', '/propriedades'], ['get', '/propriedades/10'], ['post', '/propriedades'], ['patch', '/propriedades/10']] as const)(
    '%s %s exige JWT', async (method, path) => {
      await req(method, path, undefined, method === 'get' ? undefined : input).expect(401);
      expect(db.propriedade.findMany).not.toHaveBeenCalled();
      expect(db.propriedade.findFirst).not.toHaveBeenCalled();
      expect(db.propriedade.create).not.toHaveBeenCalled();
      expect(db.propriedade.update).not.toHaveBeenCalled();
    },
  );
  it('ADMIN consulta todas, incluindo propriedades sem talhões e coordenadas nulas', async () => {
    const result = await req('get', '/propriedades', 1).expect(200);
    expect(result.body.map((p: any) => p.id)).toEqual([10, 20, 30]);
    expect(result.body[0]).toEqual(responseRow(properties[0]));
    expect(result.body[0].latitude).toBeNull();
    expect(result.body[0].longitude).toBeNull();
    expect(result.body[0].empresa).toEqual(companies[0]);
    expect(result.body[0]).not.toHaveProperty('talhoes');
    expect(db.usuario_Propriedade.findMany).not.toHaveBeenCalled();
    await req('get', '/propriedades/30', 1).expect(200);
  });
  it.each([2, 3, 4])('usuário %i lista e consulta somente propriedades vinculadas', async (userId) => {
    const result = await req('get', '/propriedades', userId).expect(200);
    expect(result.body.map((p: any) => p.id)).toEqual([10]);
    await req('get', '/propriedades/10', userId).expect(200);
    await req('get', '/propriedades/20', userId).expect(404);
    await req('get', '/propriedades/30', userId).expect(404);
  });
  it.each([5, 6, 7])('COMUM, ausência de vínculo ou vínculo inativo (usuário %i) não concede acesso', async (userId) => {
    await req('get', '/propriedades', userId).expect(200).expect([]);
    await req('get', '/propriedades/10', userId).expect(404);
    await req('patch', '/propriedades/10', userId, { nome: 'Outro' }).expect(403);
    expect(db.propriedade.update).not.toHaveBeenCalled();
  });
  it('empresa_id filtra sem ampliar escopo, inclusive na mesma empresa', async () => {
    const admin = await req('get', '/propriedades?empresa_id=1', 1).expect(200);
    expect(admin.body.map((p: any) => p.id)).toEqual([10, 20]);
    const own = await req('get', '/propriedades?empresa_id=1', 3).expect(200);
    expect(own.body.map((p: any) => p.id)).toEqual([10]);
    await req('get', '/propriedades?empresa_id=2', 3).expect(200).expect([]);
    await req('get', '/propriedades?empresa_id=999', 1).expect(200).expect([]);
  });
  it('listagem sem registros retorna []', async () => {
    properties = [];
    await req('get', '/propriedades', 1).expect(200).expect([]);
  });
  it('ADMIN cadastra sem coordenadas e sem criar vínculos', async () => {
    const result = await req('post', '/propriedades', 1, input).expect(201);
    expect(result.body).toEqual(responseRow({ id: 40, ...input, latitude: null, longitude: null }));
    expect(db.empresa.findUnique).toHaveBeenCalledWith({ where: { id: 1 }, select: { id: true } });
    expect(db.usuario_Propriedade.findMany).not.toHaveBeenCalled();
  });
  it.each([2, 3, 4, 5])('não ADMIN %i não cadastra propriedades', async (userId) => {
    await req('post', '/propriedades', userId, input).expect(403);
    expect(db.propriedade.create).not.toHaveBeenCalled();
  });
  it('empresa inexistente impede POST e troca de empresa pelo ADMIN', async () => {
    await req('post', '/propriedades', 1, { ...input, empresa_id: 999 }).expect(404);
    await req('patch', '/propriedades/10', 1, { empresa_id: 999 }).expect(404);
    expect(db.propriedade.create).not.toHaveBeenCalled();
    expect(db.propriedade.update).not.toHaveBeenCalled();
  });
  it('ADMIN edita propriedade alheia e pode trocar empresa existente', async () => {
    const result = await req('patch', '/propriedades/30', 1, { empresa_id: 1, nome: 'Nova' }).expect(200);
    expect(result.body.empresa).toEqual(companies[0]);
    expect(result.body.empresa_id).toBe(1);
  });
  it('proprietário edita sua propriedade e limpa coordenadas sem inventar valores', async () => {
    const result = await req('patch', '/propriedades/10', 2, { nome: ' Fazenda nova ', latitude: null, longitude: 0, area_total: 25 }).expect(200);
    expect(result.body).toMatchObject({ nome: 'Fazenda nova', latitude: null, longitude: 0, area_total: 25, empresa_id: 1 });
    expect(db.propriedade.update.mock.calls[0][0].data).toEqual({ nome: 'Fazenda nova', latitude: null, longitude: 0, area_total: 25 });
  });
  it.each([20, 30])('proprietário não edita propriedade alheia %i', async (id) => {
    await req('patch', `/propriedades/${id}`, 2, { nome: 'Outro' }).expect(404);
  });
  it.each([3, 4, 8])('papel local sem propriedade (usuário %i) não edita nem com perfil global de proprietário', async (userId) => {
    await req('patch', '/propriedades/10', userId, { nome: 'Outro' }).expect(403);
    expect(db.propriedade.update).not.toHaveBeenCalled();
  });
  it.each([1, 2])('proprietário não envia empresa_id=%i para contornar autorização', async (empresa_id) => {
    await req('patch', '/propriedades/10', 2, { empresa_id }).expect(403);
    expect(db.empresa.findUnique).not.toHaveBeenCalled();
    expect(db.propriedade.update).not.toHaveBeenCalled();
  });
  it('revogação de vínculo antes da escrita é respeitada pelo predicado Prisma', async () => {
    db.$transaction.mockImplementation(async (callback) => { links = []; return callback(db); });
    await req('patch', '/propriedades/10', 2, { nome: 'Outro' }).expect(404);
    expect(db.propriedade.update.mock.calls[0][0].where.AND[0]).toHaveProperty('usuarios');
  });
  it.each(['empresa_id', 'nome', 'municipio', 'estado', 'area_total', 'status'])('POST exige %s', async (field) => {
    const body: Record<string, unknown> = { ...input };
    delete body[field];
    await req('post', '/propriedades', 1, body).expect(400);
    expect(db.propriedade.create).not.toHaveBeenCalled();
  });
  it.each([
    { empresa_id: 0 }, { empresa_id: 1.5 }, { empresa_id: '1' }, { empresa_id: null },
    { nome: ' ' }, { municipio: '' }, { estado: null }, { status: '' },
    { area_total: 0 }, { area_total: -1 }, { area_total: '20' }, { area_total: null },
    { latitude: -90.1 }, { latitude: 90.1 }, { longitude: -180.1 }, { longitude: 180.1 },
    { latitude: '' }, { longitude: true }, { latitude: '0' },
    { usuarios: [] }, { talhoes: [] }, { empresa: { connect: { id: 2 } } }, { id: 99 },
  ])('POST e PATCH rejeitam valores inválidos ou relações %j', async (patch) => {
    await req('post', '/propriedades', 1, { ...input, ...patch }).expect(400);
    await req('patch', '/propriedades/10', 1, patch).expect(400);
    expect(db.propriedade.create).not.toHaveBeenCalled();
    expect(db.propriedade.update).not.toHaveBeenCalled();
  });
  it.each([{ latitude: -90, longitude: -180 }, { latitude: 90, longitude: 180 }, { latitude: 0, longitude: 0 }, { latitude: null, longitude: null }])(
    'coordenadas limite/ausentes são aceitas %j', async (coords) => {
      const result = await req('post', '/propriedades', 1, { ...input, ...coords }).expect(201);
      expect(result.body).toMatchObject(coords);
    },
  );
  it.each(['0', '-1', '1.5', 'abc', '2147483648'])('ID ou filtro inválido %s retorna 400', async (id) => {
    await req('get', `/propriedades/${id}`, 1).expect(400);
    await req('patch', `/propriedades/${id}`, 1, { nome: 'Outro' }).expect(400);
    await req('get', `/propriedades?empresa_id=${id}`, 1).expect(400);
    expect(db.propriedade.findMany).not.toHaveBeenCalled();
    expect(db.propriedade.update).not.toHaveBeenCalled();
  });
  it('PATCH vazio retorna 400 e IDs inexistentes retornam 404', async () => {
    await req('patch', '/propriedades/10', 1, {}).expect(400);
    await req('get', '/propriedades/999', 1).expect(404);
    await req('patch', '/propriedades/999', 1, { nome: 'Outro' }).expect(404);
  });
  it('JWT adulterado não promove proprietário a ADMIN', async () => {
    await request(app.getHttpServer()).post('/propriedades')
      .set('Authorization', `Bearer ${jwt.sign({ sub: 2, tipo: 'ADMIN', tokenVersion: 0 })}`).send(input).expect(403);
    expect(db.propriedade.create).not.toHaveBeenCalled();
  });
});
