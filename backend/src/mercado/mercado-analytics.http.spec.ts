import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../app.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { FONTES_MERCADO } from './fontes/mercado-fontes.service.js';
import { PtaxService } from './fontes/ptax.service.js';
import { HttpSeguroService } from './fontes/http-seguro.service.js';

describe('Mercado analytics HTTP (JWT real; Prisma e rede simulados)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  const db = {
    usuario: { findUnique: vi.fn() },
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    valor_Mercado: { findMany: vi.fn(), create: vi.fn() },
  };
  const sources = { id: 'comexstat', buscar: vi.fn() };
  const ptax = { cotacaoAtual: vi.fn() };
  const http = { json: vi.fn() };
  const paths = [
    '/mercado/analytics/serie',
    '/mercado/referencias',
    '/mercado/previsao',
    '/mercado/modelo',
  ];
  const users = ['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO', 'COMUM'].map(
    (tipo, index) => ({
      id: index + 1,
      tipo,
      status: 'ATIVO',
      tokenVersion: 0,
    }),
  );
  function get(path: string, id?: number, version = 0) {
    const req = request(app.getHttpServer()).get(path);
    return id
      ? req.set(
          'Authorization',
          `Bearer ${jwt.sign({ sub: id, tokenVersion: version })}`,
        )
      : req;
  }
  beforeAll(async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        throw new Error('Rede proibida');
      }),
    );
    const secret = randomBytes(32).toString('hex');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(db)
      .overrideProvider(FONTES_MERCADO)
      .useValue([sources])
      .overrideProvider(PtaxService)
      .useValue(ptax)
      .overrideProvider(HttpSeguroService)
      .useValue(http)
      .overrideProvider(ConfigService)
      .useValue({
        getOrThrow: () => secret,
        get: (_key: string, fallback?: unknown) => fallback,
      })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
    jwt = app.get(JwtService);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    db.usuario.findUnique.mockImplementation(
      async ({ where }) => users.find((user) => user.id === where.id) ?? null,
    );
    db.$queryRaw.mockResolvedValue([]);
  });
  afterEach(() => {
    expect(db.$executeRaw).not.toHaveBeenCalled();
    expect(db.valor_Mercado.findMany).not.toHaveBeenCalled();
    expect(db.valor_Mercado.create).not.toHaveBeenCalled();
    expect(sources.buscar).not.toHaveBeenCalled();
    expect(ptax.cotacaoAtual).not.toHaveBeenCalled();
    expect(http.json).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
  afterAll(async () => {
    await app?.close();
    vi.unstubAllGlobals();
  });

  it.each(paths)(
    '%s exige JWT e classificação e rejeita token revogado',
    async (path) => {
      await get(path).expect(401);
      await get(path, 5).expect(403);
      await get(path, 2, 999).expect(401);
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', 'Bearer invalid')
        .expect(401);
      expect(db.$queryRaw).not.toHaveBeenCalled();
    },
  );
  it.each([1, 2, 3, 4])(
    'perfil oficial %s consulta as quatro rotas globais sem vínculo por propriedade',
    async (id) => {
      for (const path of paths) {
        const result = await get(path, id).expect(200);
        expect(result.body.dados).toEqual([]);
        expect(result.body.origem.precos_simulados).toBe(true);
      }
      expect(db.$queryRaw).toHaveBeenCalledTimes(4);
    },
  );
  it.each([7, 14, 30])(
    'aceita horizonte %s na previsão e no modelo',
    async (horizon) => {
      await get(
        `/mercado/previsao?cultura=Manga&destino=Petrolina%20(PE)&horizonte_dias=${horizon}`,
        2,
      ).expect(200);
      expect(db.$queryRaw.mock.calls[0][0].values).toEqual([
        'Manga',
        'Petrolina (PE)',
        horizon,
      ]);
      await get(`/mercado/modelo?horizonte_dias=${horizon}`, 2).expect(200);
      expect(db.$queryRaw.mock.calls[1][0].values).toEqual([horizon]);
    },
  );
  it('aceita praça canônica, datas de calendário e período explícito', async () => {
    await get(
      '/mercado/analytics/serie?cultura=Mel%C3%A3o&praca=CEAGESP%20(SP)&periodo=12m&data_inicio=2026-01-01&data_fim=2026-11-30',
      3,
    ).expect(200);
    expect(db.$queryRaw.mock.calls[0][0].values).toEqual([
      'Melão',
      'CEAGESP (SP)',
      '2026-01-01',
      '2026-11-30',
      365,
    ]);
  });
  it.each([
    '/mercado/previsao?horizonte_dias=8',
    '/mercado/modelo?horizonte_dias=0',
    '/mercado/previsao?horizonte_dias=7.0',
    '/mercado/modelo?horizonte_dias=07',
    '/mercado/previsao?horizonte_dias=7&horizonte_dias=14',
    '/mercado/analytics/serie?periodo=7d',
    '/mercado/analytics/serie?periodo=30d&periodo=90d',
    '/mercado/referencias?cultura=Banana',
    '/mercado/referencias?cultura=Manga&cultura=Uva',
    '/mercado/referencias?praca=',
    '/mercado/referencias?destino=',
    '/mercado/referencias?praca=A&destino=B',
    '/mercado/referencias?data_inicio=2026-02-30',
    '/mercado/previsao?data_fim=2026-13-01',
    '/mercado/referencias?data_inicio=2026-11-30&data_fim=2026-11-01',
    '/mercado/analytics/serie?data_inicio=2026-11-01T00:00:00Z',
    '/mercado/modelo?cultura=Manga',
    '/mercado/modelo?data_inicio=2026-11-01',
    '/mercado/referencias?horizonte_dias=7',
    '/mercado/previsao?periodo=90d',
    '/mercado/analytics/serie?frete=1',
    '/mercado/previsao?liquido=true',
  ])('valida filtros antes de consultar: %s', async (path) => {
    await get(path, 4).expect(400);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it.each(paths)(
    '%s retorna 503 sanitizado quando a publicação está indisponível',
    async (path) => {
      db.$queryRaw.mockRejectedValue(
        new Error('sensitive connection details 42P01'),
      );
      const response = await get(path, 2).expect(503);
      expect(response.body.message).toBe(
        'Dados analíticos de mercado indisponíveis no momento',
      );
      expect(JSON.stringify(response.body)).not.toContain('sensitive');
      expect(response.body).not.toHaveProperty('dados');
    },
  );
});
