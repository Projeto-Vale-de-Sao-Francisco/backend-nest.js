import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../app.module.js';
import { PrismaService } from '../prisma/prisma.service.js';

const input = { variety: 'Thompson', acidity_ph: 3.5, sugar_content_brix: 18, berry_size_mm: 16 };
describe('POST /ia/qualidade-uva (JWT real, Prisma e FastAPI simulados)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let fetchMock: ReturnType<typeof vi.fn>;
  let settings: Record<string, unknown>;
  let users: any[];
  const db = { usuario: { findUnique: vi.fn() }, usuario_Propriedade: { findMany: vi.fn() }, $transaction: vi.fn(), $executeRaw: vi.fn() };
  function post(id?: number, body: unknown = input) {
    const req = request(app.getHttpServer()).post('/ia/qualidade-uva').send(body as object);
    return id === undefined ? req : req.set('Authorization', `Bearer ${jwt.sign({ sub: id, tokenVersion: 0 })}`);
  }
  beforeAll(async () => {
    const secret = randomBytes(32).toString('hex');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(ConfigService).useValue({ getOrThrow: () => secret, get: (key: string, fallback?: unknown) => key === 'MERCADO_FONTES_ATIVAS' ? '' : Object.hasOwn(settings ?? {}, key) ? settings[key] : fallback })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init(); jwt = app.get(JwtService);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    settings = { GRAPE_QUALITY_API_URL: 'https://uva.invalid', GRAPE_QUALITY_API_KEY: 'test-only-server-ml-key', GRAPE_QUALITY_API_TIMEOUT_MS: 50 };
    fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ quality_score: 3.21, quality_category: 'High' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    users = ['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM'].map((tipo, i) => ({ id: i + 1, tipo, nome: `Pessoa ${i + 1}`, email: `p${i + 1}@example.com`, status: 'ATIVO', tokenVersion: 0 }));
    db.usuario.findUnique.mockImplementation(async ({ where }) => users.find((u) => u.id === where.id) ?? null);
    db.usuario_Propriedade.findMany.mockResolvedValue([]);
  });
  afterEach(() => {
    expect(db.$transaction).not.toHaveBeenCalled(); expect(db.$executeRaw).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  afterAll(async () => { await app?.close(); });

  it('anônimo e chaves técnicas não autenticam a operação', async () => {
    await post().expect(401);
    await post().set('x-pipeline-key', randomBytes(32).toString('hex')).set('x-api-key', randomBytes(32).toString('hex')).expect(401);
    await post().set('x-ml-api-key', String(settings.GRAPE_QUALITY_API_KEY)).expect(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('COMUM recebe 403 sem consultar o Python', async () => {
    await post(5).expect(403); expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([1, 2, 3, 4])('perfil classificado %s pode inferir sem vínculo a propriedade e vê a capacidade em /auth/me', async (id) => {
    const response = await post(id).expect(200);
    expect(response.body).toEqual({ quality_score: 3.21, quality_category: 'High' });
    const profile = await request(app.getHttpServer()).get('/auth/me').set('Authorization', `Bearer ${jwt.sign({ sub: id, tokenVersion: 0 })}`).expect(200);
    expect(profile.body.permissoesGlobais).toContain('ia:qualidade-uva');
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://uva.invalid/predict/grape-quality');
    expect(JSON.parse(init.body)).toEqual(input);
    expect(init.headers['x-ml-api-key']).toBe(settings.GRAPE_QUALITY_API_KEY);
    expect(JSON.stringify(response.body)).not.toContain(settings.GRAPE_QUALITY_API_KEY);
    expect(JSON.stringify(profile.body)).not.toContain(settings.GRAPE_QUALITY_API_KEY);
    expect(init.headers).not.toHaveProperty('authorization'); expect(init.headers).not.toHaveProperty('Authorization');
  });
  it('preserva opcionais null, zero permitido e unidades sem completar medições ausentes', async () => {
    const body = { ...input, cluster_weight_g: null, sun_exposure_hours: 0, soil_moisture_percent: 100, rainfall_mm: 0 };
    await post(2, body).expect(200);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(body);
  });
  it('ignora a chave enviada pelo frontend e usa somente a configuração do servidor', async () => {
    await post(2).set('x-ml-api-key', 'untrusted-client-value').expect(200);
    expect(fetchMock.mock.calls[0][1].headers['x-ml-api-key']).toBe(settings.GRAPE_QUALITY_API_KEY);
  });
  it('sem chave configurada retorna 503 e mantém JWT e demais endpoints', async () => {
    delete settings.GRAPE_QUALITY_API_KEY;
    await post(2).set('x-ml-api-key', 'untrusted-client-value').expect(503);
    expect(fetchMock).not.toHaveBeenCalled();
    await request(app.getHttpServer()).get('/auth/me').set('Authorization', `Bearer ${jwt.sign({ sub: 2, tokenVersion: 0 })}`).expect(200);
  });
  it.each([
    {}, { ...input, variety: null }, { ...input, acidity_ph: null }, { ...input, acidity_ph: 14.01 },
    { ...input, sugar_content_brix: -1 }, { ...input, berry_size_mm: 0 }, { ...input, cluster_weight_g: 0 },
    { ...input, sun_exposure_hours: 25 }, { ...input, soil_moisture_percent: 101 }, { ...input, rainfall_mm: -1 },
    { ...input, acidity_ph: '3.5' }, { ...input, sugar_content_brix: true }, { ...input, propriedade_id: 1 },
  ])('entrada inválida resulta em 400 antes da comunicação (%#)', async (body) => {
    await post(2, body).expect(400); expect(fetchMock).not.toHaveBeenCalled();
  });
  it('mantém variedades livres como definidas no Pydantic', async () => {
    await post(2, { ...input, variety: '' }).expect(200);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).variety).toBe('');
  });
  it('sem configuração retorna 503, preservando outros endpoints', async () => {
    delete settings.GRAPE_QUALITY_API_URL;
    const response = await post(2).expect(503);
    expect(response.body.message).toBe('Serviço de qualidade da uva não configurado corretamente');
    expect(fetchMock).not.toHaveBeenCalled();
    await request(app.getHttpServer()).get('/auth/me').set('Authorization', `Bearer ${jwt.sign({ sub: 2, tokenVersion: 0 })}`).expect(200);
  });
  it('erro de validação do Python retorna 422, sem expor detalhes/inputs', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ detail: [{ input: 'private input', traceback: 'private traceback' }] }), { status: 422 }));
    const response = await post(2).expect(422);
    expect(response.body.message).toBe('Dados rejeitados pelo serviço de qualidade da uva');
    expect(JSON.stringify(response.body)).not.toContain('private');
  });
  it.each([401, 403, 429, 500, 503])('falha Python HTTP %s não gera resultado artificial', async (status) => {
    fetchMock.mockResolvedValueOnce(new Response('erro interno Python', { status }));
    const response = await post(2).expect(503);
    expect(response.body).not.toHaveProperty('quality_score');
  });
  it('falha de conexão retorna 503', async () => {
    fetchMock.mockRejectedValueOnce(new Error('URL privada/erro de conexão'));
    const response = await post(2).expect(503);
    expect(JSON.stringify(response.body)).not.toContain('URL privada');
  });
  it('timeout HTTP retorna 504 sem persistir nem retornar uma previsão', async () => {
    settings.GRAPE_QUALITY_API_TIMEOUT_MS = 10;
    fetchMock.mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('cancelado')))));
    const response = await post(2).expect(504);
    expect(response.body).not.toHaveProperty('quality_category');
  });
  it.each([{ quality_score: '3', quality_category: 'High' }, { quality_score: 3, quality_category: 'Alta' }, null, []])('resposta incompatível do Python retorna 502 (%#)', async (body) => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 200 }));
    await post(2).expect(502);
  });
  it('JSON inválido e redirecionamento não são aceitos como previsão', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>erro</html>', { status: 200 }));
    await post(2).expect(502);
    fetchMock.mockResolvedValueOnce(new Response('', { status: 302, headers: { location: 'https://outra.invalid' } }));
    await post(2).expect(502);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('categoria é preservada mesmo quando o score arredondado coincide com limite', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ quality_score: 1.5, quality_category: 'Medium' })));
    expect((await post(2).expect(200)).body).toEqual({ quality_score: 1.5, quality_category: 'Medium' });
  });
  it('conta inativa, token revogado e token expirado não consultam Python', async () => {
    users[1].status = 'INATIVO'; await post(2).expect(401);
    users[1].status = 'ATIVO'; users[1].tokenVersion = 1; await post(2).expect(401);
    await post().set('Authorization', `Bearer ${jwt.sign({ sub: 3, tokenVersion: 0 }, { expiresIn: -1 })}`).expect(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
