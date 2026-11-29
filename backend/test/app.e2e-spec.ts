import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { DevicesService } from '../src/devices/devices.service.js';
import { ReadingsService } from '../src/readings/readings.service.js';
import { ConfigService } from '@nestjs/config';

describe('API contracts (e2e)', () => {
  let app: INestApplication;
  let adminToken: string;
  const devices = {
    findAll: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    updateStatus: vi.fn(),
  };
  const readings = { create: vi.fn(), findAll: vi.fn().mockResolvedValue([]) };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({ usuario: { findUnique: vi.fn().mockResolvedValue({ id: 1, nome: 'Admin teste', email: 'admin@example.com', tipo: 'ADMIN', status: 'ATIVO', tokenVersion: 0 }) } })
      .overrideProvider(ConfigService)
      .useValue({
        getOrThrow: () => 'test-jwt-secret',
        get: (key: string, fallback?: unknown) =>
          key === 'DEVICE_API_KEY' ? 'test-key' : key === 'MERCADO_FONTES_ATIVAS' ? '' : fallback,
      })
      .overrideProvider(DevicesService)
      .useValue(devices)
      .overrideProvider(ReadingsService)
      .useValue(readings)
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    adminToken = app.get(JwtService).sign({ sub: 1, tokenVersion: 0 });
  });
  afterAll(async () => {
    await app?.close();
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lista dispositivos na rota registrada', async () => {
    await request(app.getHttpServer()).get('/devices').set('Authorization', `Bearer ${adminToken}`).expect(200).expect([]);
  });
  it.each([
    ['/devices?talhaoId=abc'],
    ['/devices?propriedadeId=0'],
    ['/readings?limit=abc'],
    ['/readings?limit=1.5'],
    ['/readings?sensorId=abc'],
    ['/readings?dataInicio=invalida'],
    ['/alerts?visualizado=banana'],
    ['/alerts?talhaoId=-1'],
    ['/readings?dataInicio=2026-10-12&dataFim=2026-10-11'],
  ])('rejeita query inválida %s', async (path) => {
    await request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${adminToken}`).expect(400);
  });
  it('rejeita codigo numérico antes do serviço', async () => {
    await request(app.getHttpServer())
      .post('/devices')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ codigo: 123, modelo: 'TEST', talhaoId: 1 })
      .expect(400);
    expect(devices.create).not.toHaveBeenCalled();
  });
  it('rejeita status ausente antes do serviço', async () => {
    await request(app.getHttpServer())
      .patch('/devices/1/status')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({})
      .expect(400);
    expect(devices.updateStatus).not.toHaveBeenCalled();
  });
  it('rejeita temperatura string antes do serviço', async () => {
    await request(app.getHttpServer())
      .post('/readings')
      .set('x-api-key', 'test-key')
      .send({ sensorId: 1, temperatura: '25', umidade: 60 })
      .expect(400);
    expect(readings.create).not.toHaveBeenCalled();
  });
  it('exige autenticação', async () => {
    await request(app.getHttpServer())
      .post('/readings')
      .send({ sensorId: 1, temperatura: 25, umidade: 60 })
      .expect(401);
  });
  it('encaminha filtros válidos com tipos corretos', async () => {
    await request(app.getHttpServer())
      .get('/readings?sensorId=1&limit=50')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(readings.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ sensorId: 1, limit: 50 }),
      null,
    );
  });
});
