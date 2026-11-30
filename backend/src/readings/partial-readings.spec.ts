import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AlertsService } from '../alerts/alerts.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CreateReadingDto } from './dto/create-reading.dto.js';
import { ReadingsService } from './readings.service.js';

const fields = ['temperatura', 'umidade', 'umidadeSolo', 'luminosidade', 'precipitacao', 'pressao'] as const;
const persisted = ['temperatura', 'umidade', 'umidade_solo', 'luminosidade', 'precipitacao', 'pressao'] as const;

describe('Ingestão parcial com persistência simulada e alertas reais', () => {
  let service: ReadingsService;
  let db: any;
  let sensor: any;
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const dto = (body: object) => pipe.transform(body, { type: 'body', metatype: CreateReadingDto });
  beforeEach(() => {
    let reading: any;
    sensor = { id: 1, tipo: 'umidade_solo', status: 'ativo', dispositivo: { status: 'ativo', talhao: {
      nome: 'Talhão teste', culturas: [{ cultura: { nome: 'Teste', temperatura_min: 18, temperatura_max: 32, umidade_min: 40, umidade_max: 80 } }],
    } } };
    db = {
      sensor: { findUnique: vi.fn(async () => sensor) },
      dispositivo: { findUnique: vi.fn(async () => ({ status: 'ativo', sensores: [sensor] })) },
      medicao: {
        create: vi.fn(async ({ data }) => (reading = { id: 10, ...data })),
        findUnique: vi.fn(async () => reading),
      },
      alerta: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn(async ({ data }) => ({ id: 1, ...data })) },
      $queryRaw: vi.fn().mockResolvedValue([{ status: 'ativo' }]),
      $transaction: vi.fn(async (work) => work(db)),
    };
    const prisma = db as PrismaService;
    service = new ReadingsService(prisma, new AlertsService(prisma));
  });

  it.each([{ sensorId: 1 }, { codigoDispositivo: 'SOLO-1' }])('aceita solo isolado por %j e persiste ausências como null', async (identity) => {
    const response = await service.create(await dto({ ...identity, umidadeSolo: 42.5 }));
    expect(response.medicao).toMatchObject({ sensor_id: 1, temperatura: null, umidade: null, umidade_solo: 42.5, luminosidade: null, precipitacao: null, pressao: null });
    expect(response.alertasGerados).toEqual([]);
    expect(db.alerta.create).not.toHaveBeenCalled();
    expect(db.alerta.findFirst).not.toHaveBeenCalled();
    expect(db.$queryRaw).toHaveBeenCalledOnce();
  });

  it.each(fields)('aceita zero isolado em %s sem preencher outros canais', async (field) => {
    const response = await service.create(await dto({ sensorId: 1, [field]: 0 }));
    const storedField = field === 'umidadeSolo' ? 'umidade_solo' : field;
    for (const key of persisted) expect(response.medicao[key]).toBe(key === storedField ? 0 : null);
  });

  it.each([{}, { sensorId: 1 }, { sensorId: 1, temperatura: null, umidade: null, umidadeSolo: null, luminosidade: null, precipitacao: null, pressao: null }])('rejeita corpo sem telemetria válida %j', async (body) => {
    await expect(service.create(await dto(body))).rejects.toThrow(BadRequestException);
    expect(db.medicao.create).not.toHaveBeenCalled();
    expect(db.sensor.findUnique).not.toHaveBeenCalled();
  });

  it.each(fields.flatMap((field) => ['0', '', ' ', true, false, [], {}, NaN, Infinity, -Infinity].map((value) => ({ field, value }))))('rejeita tipo/finito inválido em $field: $value', async ({ field, value }) => {
    const body = { sensorId: 1, umidadeSolo: 42.5, [field]: value };
    await expect(dto(body)).rejects.toThrow(BadRequestException);
    // Direct callers cannot bypass the strict service validation either.
    await expect(service.create(body as unknown as CreateReadingDto)).rejects.toThrow(BadRequestException);
    expect(db.medicao.create).not.toHaveBeenCalled();
  });

  it.each([
    ['temperatura', -50], ['temperatura', 65], ['umidade', 100], ['umidadeSolo', 100],
  ])('preserva limite válido %s=%s', async (field, value) => {
    await expect(service.create(await dto({ sensorId: 1, [field]: value }))).resolves.toHaveProperty('sucesso', true);
  });

  it.each([
    ['temperatura', -50.1], ['temperatura', 65.1], ['umidade', -0.1], ['umidade', 100.1],
    ['umidadeSolo', -0.1], ['umidadeSolo', 100.1], ['luminosidade', -0.1], ['precipitacao', -0.1], ['pressao', -0.1],
  ])('preserva rejeição fora da faixa %s=%s', async (field, value) => {
    const body = { sensorId: 1, [field]: value };
    await expect(dto(body)).rejects.toThrow(BadRequestException);
    await expect(service.create(body as CreateReadingDto)).rejects.toThrow(BadRequestException);
    expect(db.medicao.create).not.toHaveBeenCalled();
  });

  it('preserva payload climático anterior e avaliação independente dos canais presentes', async () => {
    const response = await service.create(await dto({ sensorId: 1, temperatura: 25, umidade: 50 }));
    expect(response.medicao).toMatchObject({ temperatura: 25, umidade: 50, umidade_solo: null });
    expect(response.alertasGerados).toEqual([]);
    const partial = await service.create(await dto({ sensorId: 1, temperatura: 40 }));
    expect(partial.alertasGerados.map((alert) => alert.tipo)).toEqual(['TEMPERATURA_ALTA']);
    expect(partial.medicao.umidade).toBeNull();
  });

  it('null explícito não conta como valor e permanece null quando outro canal está presente', async () => {
    const response = await service.create(await dto({ sensorId: 1, temperatura: null, umidade: null, umidadeSolo: 0 }));
    expect(response.medicao).toMatchObject({ temperatura: null, umidade: null, umidade_solo: 0 });
    expect(response.alertasGerados).toEqual([]);
  });

  it('preserva exigência de identificação e estados ativos para solo isolado', async () => {
    await expect(service.create({ umidadeSolo: 10 })).rejects.toThrow(BadRequestException);
    sensor.status = 'inativo';
    await expect(service.create({ sensorId: 1, umidadeSolo: 10 })).rejects.toThrow(BadRequestException);
    sensor.status = 'ativo'; sensor.dispositivo.status = 'inativo';
    await expect(service.create({ sensorId: 1, umidadeSolo: 10 })).rejects.toThrow(BadRequestException);
    sensor.dispositivo.status = 'ativo'; db.$queryRaw.mockResolvedValue([{ status: 'inativo' }]);
    await expect(service.create({ sensorId: 1, umidadeSolo: 10 })).rejects.toThrow(BadRequestException);
    expect(db.medicao.create).not.toHaveBeenCalled();
  });
});
