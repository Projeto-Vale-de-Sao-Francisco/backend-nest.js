import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadingsService } from './readings.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AlertsService } from '../alerts/alerts.service.js';
import { HistoricoReadingsDto } from './dto/historico-readings.dto.js';

describe('ReadingsService', () => {
  let service: ReadingsService;
  let prismaMock: any;
  let alertsServiceMock: any;

  beforeEach(() => {
    prismaMock = {
      $queryRaw: vi.fn().mockResolvedValue([{ status: 'ativo' }]),
      $transaction: vi.fn(),
      sensor: {
        findUnique: vi.fn(),
        findMany: vi.fn(),
        create: vi.fn(),
      },
      dispositivo: {
        findUnique: vi.fn(),
      },
      medicao: {
        create: vi.fn(),
        findMany: vi.fn(),
        count: vi.fn(),
      },
    };
    prismaMock.$transaction.mockImplementation((callback: (tx: unknown) => unknown) => callback(prismaMock));

    alertsServiceMock = {
      checkAndCreateAlerts: vi.fn().mockResolvedValue([]),
    };

    service = new ReadingsService(
      prismaMock as unknown as PrismaService,
      alertsServiceMock as unknown as AlertsService,
    );
  });

  describe('create (Requisitos 6.1, 6.2, 6.7)', () => {
    it('deve rejeitar temperaturas implausíveis com mensagem clara (Requisito 6.2)', async () => {
      await expect(
        service.create({
          sensorId: 1,
          temperatura: 150, // Implausível
          umidade: 50,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('deve rejeitar umidade implausível com mensagem clara (Requisito 6.2)', async () => {
      await expect(
        service.create({
          sensorId: 1,
          temperatura: 25,
          umidade: 120, // > 100%
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('deve rejeitar se o sensor estiver inativo (Requisito 6.2)', async () => {
      prismaMock.sensor.findUnique.mockResolvedValue({
        id: 1,
        status: 'inativo',
        dispositivo: { status: 'inativo' },
      });

      await expect(
        service.create({
          sensorId: 1,
          temperatura: 25,
          umidade: 60,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('deve registrar leitura válida e acionar verificação de alertas (Requisito 6.1, 9.1)', async () => {
      prismaMock.sensor.findUnique.mockResolvedValue({
        id: 1,
        status: 'ativo',
        dispositivo: { status: 'ativo' },
      });

      prismaMock.medicao.create.mockResolvedValue({
        id: 1,
        sensor_id: 1,
        temperatura: 28.5,
        umidade: 62,
        umidade_solo: 50,
        data_hora: new Date(),
      });

      const response = await service.create({
        sensorId: 1,
        temperatura: 28.5,
        umidade: 62,
        umidadeSolo: 50,
      });

      expect(response.sucesso).toBe(true);
      expect(prismaMock.medicao.create).toHaveBeenCalled();
      expect(alertsServiceMock.checkAndCreateAlerts).toHaveBeenCalledWith(1, 1);
    });
  });

  it('rejeita dispositivo inativo mesmo com sensor ativo', async () => {
    prismaMock.sensor.findUnique.mockResolvedValue({
      id: 1,
      status: 'ativo',
      dispositivo: { status: 'inativo' },
    });
    await expect(
      service.create({ sensorId: 1, temperatura: 25, umidade: 60 }),
    ).rejects.toThrow(BadRequestException);
    expect(prismaMock.medicao.create).not.toHaveBeenCalled();
  });

  it('não cria sensor substituto quando os sensores estão inativos', async () => {
    prismaMock.dispositivo.findUnique.mockResolvedValue({
      id: 1,
      status: 'ativo',
      sensores: [{ id: 1, status: 'inativo' }],
    });
    await expect(
      service.create({
        codigoDispositivo: 'TEST',
        temperatura: 25,
        umidade: 60,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prismaMock.sensor.create).not.toHaveBeenCalled();
    expect(prismaMock.medicao.create).not.toHaveBeenCalled();
  });

  it('persiste pressão atmosférica', async () => {
    prismaMock.sensor.findUnique.mockResolvedValue({
      id: 1,
      status: 'ativo',
      dispositivo: { status: 'ativo' },
    });
    prismaMock.medicao.create.mockResolvedValue({ id: 1 });
    await service.create({
      sensorId: 1,
      temperatura: 25,
      umidade: 60,
      pressao: 1013,
    });
    expect(prismaMock.medicao.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ pressao: 1013 }),
      }),
    );
  });

  describe('findLatestReadings (Requisito 6.5)', () => {
    it('deve retornar sensores associados à sua última medição', async () => {
      prismaMock.sensor.findMany.mockResolvedValue([
        {
          id: 1,
          tipo: 'temperatura_umidade',
          unidade_medida: '°C, %',
          status: 'ativo',
          dispositivo: { codigo: 'DEV-01' },
          medicoes: [{ id: 10, temperatura: 26, umidade: 70 }],
        },
      ]);

      const result = await service.findLatestReadings();

      expect(result.length).toBe(1);
      expect(result[0].ultimaLeitura?.temperatura).toBe(26);
    });
  });
  it('latest combina talhão/propriedade com escopo autorizado, em uma consulta de sensores', async () => {
    prismaMock.sensor.findMany.mockResolvedValue([]);
    await expect(service.findLatestReadings([10], { talhaoId: 2, propriedadeId: 20 })).resolves.toEqual([]);
    expect(prismaMock.sensor.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { AND: [{ dispositivo: { talhao: { propriedade_id: { in: [10] } } } }, { dispositivo: { talhao_id: 2, talhao: { propriedade_id: 20 } } }] },
      include: expect.objectContaining({ medicoes: { orderBy: [{ data_hora: 'desc' }, { id: 'desc' }], take: 1 } }),
    }));
    expect(prismaMock.sensor.findMany).toHaveBeenCalledOnce();
  });
  it('latest preserva sensores sem leitura e telemetria nula/zero sem preencher valores', async () => {
    const reading = { id: 10, data_hora: new Date('2026-11-20'), temperatura: null, umidade: 0, umidade_solo: null, luminosidade: 0, precipitacao: null, pressao: 1013 };
    prismaMock.sensor.findMany.mockResolvedValue([
      { id: 1, tipo: 'temperatura_umidade', unidade_medida: 'C,%', status: 'ativo', dispositivo: { id: 1 }, medicoes: [reading] },
      { id: 2, tipo: 'umidade_solo', unidade_medida: '%', status: 'ativo', dispositivo: { id: 1 }, medicoes: [] },
    ]);
    const result = await service.findLatestReadings([1], { talhaoId: 10 });
    expect(result[0].ultimaLeitura).toEqual(reading);
    expect(result[1].ultimaLeitura).toBeNull();
  });
  it('histórico pagina e conta usando o mesmo filtro autorizado na transação', async () => {
    prismaMock.medicao.findMany.mockResolvedValue([{ id: 2, temperatura: 0, pressao: null }]);
    prismaMock.medicao.count.mockResolvedValue(5);
    const result = await service.historico({ page: 2, limit: 2, talhaoId: 10, propriedadeId: 1, sensorId: 1 }, [1]);
    expect(result).toEqual({ data: [{ id: 2, temperatura: 0, pressao: null }], meta: { page: 2, limit: 2, total: 5, totalPages: 3 } });
    const args = prismaMock.medicao.findMany.mock.calls[0][0];
    expect(args).toMatchObject({ skip: 2, take: 2, orderBy: [{ data_hora: 'desc' }, { id: 'desc' }] });
    expect(args.where.AND[0]).toEqual({ sensor: { dispositivo: { talhao: { propriedade_id: { in: [1] } } } } });
    expect(prismaMock.medicao.count).toHaveBeenCalledWith({ where: args.where });
    expect(prismaMock.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'RepeatableRead' });
  });
  it('histórico vazio retorna data [] e total 0', async () => {
    prismaMock.medicao.findMany.mockResolvedValue([]);
    prismaMock.medicao.count.mockResolvedValue(0);
    await expect(service.historico(new HistoricoReadingsDto(), [])).resolves.toEqual({ data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 0 } });
  });
  it('histórico rejeita período invertido e offset excessivo antes de consultar banco', async () => {
    await expect(service.historico({ page: 1, limit: 10, dataInicio: '2026-11-21', dataFim: '2026-11-20' }, null)).rejects.toThrow(BadRequestException);
    await expect(service.historico({ page: 2147483647, limit: 1000 }, null)).rejects.toThrow(BadRequestException);
    expect(prismaMock.medicao.findMany).not.toHaveBeenCalled();
  });
});
