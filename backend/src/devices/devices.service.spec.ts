import { BadRequestException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DevicesService } from './devices.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

describe('DevicesService', () => {
  let service: DevicesService;
  let prismaMock: any;

  beforeEach(() => {
    prismaMock = {
      talhao: {
        findUnique: vi.fn(),
      },
      dispositivo: {
        findUnique: vi.fn(),
        create: vi.fn(),
        findMany: vi.fn(),
        update: vi.fn(),
      },
      sensor: {
        updateMany: vi.fn(),
      },
    };

    prismaMock.$transaction = vi.fn(async (callback) => callback(prismaMock));

    service = new DevicesService(prismaMock as unknown as PrismaService);
  });

  describe('create (Requisito 5.1)', () => {
    it('deve lançar erro se o talhão não existir', async () => {
      prismaMock.talhao.findUnique.mockResolvedValue(null);

      await expect(
        service.create({
          codigo: 'ESP32-01',
          modelo: 'ESP32',
          talhaoId: 999,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('deve lançar erro se o dispositivo já existir', async () => {
      prismaMock.talhao.findUnique.mockResolvedValue({
        id: 1,
        propriedade_id: 10,
      });
      prismaMock.dispositivo.findUnique.mockResolvedValue({
        id: 1,
        codigo: 'ESP32-01',
      });

      await expect(
        service.create({
          codigo: 'ESP32-01',
          modelo: 'ESP32',
          talhaoId: 1,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('deve cadastrar dispositivo e criar sensor vinculado com sucesso', async () => {
      prismaMock.talhao.findUnique.mockResolvedValue({
        id: 1,
        propriedade_id: 10,
      });
      prismaMock.dispositivo.findUnique.mockResolvedValue(null);
      prismaMock.dispositivo.create.mockResolvedValue({
        id: 1,
        codigo: 'ESP32-01',
        modelo: 'ESP32',
        status: 'ativo',
        talhao_id: 1,
        sensores: [{ id: 1, tipo: 'temperatura_umidade', status: 'ativo' }],
      });

      const result = await service.create({
        codigo: 'ESP32-01',
        modelo: 'ESP32',
        talhaoId: 1,
        propriedadeId: 10,
      });

      expect(result.id).toBe(1);
      expect(result.codigo).toBe('ESP32-01');
      expect(prismaMock.dispositivo.create).toHaveBeenCalled();
    });
  });

  describe('findAll (Requisito 5.2)', () => {
    it('deve aplicar filtros por propriedade, lote e status', async () => {
      prismaMock.dispositivo.findMany.mockResolvedValue([]);

      await service.findAll({
        propriedadeId: 10,
        talhaoId: 2,
        status: 'ativo',
      });

      expect(prismaMock.dispositivo.findMany).toHaveBeenCalledWith({
        where: {
          AND: [{ talhao: { propriedade_id: { in: [] } } }],
          status: 'ativo',
          talhao_id: 2,
          talhao: {
            propriedade_id: 10,
          },
        },
        include: {
          talhao: {
            include: {
              propriedade: true,
            },
          },
          sensores: { include: { medicoes: { select: { data_hora: true }, orderBy: [{ data_hora: 'desc' }, { id: 'desc' }], take: 1 } } },
        },
        orderBy: {
          codigo: 'asc',
        },
      });
    });
  });

  describe('updateStatus (Requisito 5.3)', () => {
    it('deve atualizar status do hardware e seus sensores para inativo', async () => {
      prismaMock.dispositivo.findUnique.mockResolvedValue({
        id: 1,
        status: 'ativo',
      });
      prismaMock.sensor.updateMany.mockResolvedValue({ count: 1 });
      prismaMock.dispositivo.update.mockResolvedValue({
        id: 1,
        status: 'inativo',
      });

      const updated = await service.updateStatus(1, 'inativo');

      expect(updated.status).toBe('inativo');
      expect(prismaMock.sensor.updateMany).toHaveBeenCalledWith({
        where: { dispositivo_id: 1 },
        data: { status: 'inativo' },
      });
    });
  });

  it('calcula última comunicação como maior timestamp persistido de todos os sensores', async () => {
    const older = new Date('2026-11-20T12:00:00Z');
    const newer = new Date('2026-11-21T12:00:00Z');
    prismaMock.dispositivo.findMany.mockResolvedValue([{ id: 1, codigo: 'EXISTENTE', sensores: [
      { id: 10, status: 'ativo', medicoes: [{ data_hora: older }] },
      { id: 11, status: 'inativo', medicoes: [{ data_hora: newer }] },
      { id: 12, status: 'ativo', medicoes: [] },
    ] }]);
    const result = await service.findAll({}, [1]);
    expect(result[0].ultima_comunicacao).toEqual(newer);
    expect(result[0].sensores).toEqual([{ id: 10, status: 'ativo' }, { id: 11, status: 'inativo' }, { id: 12, status: 'ativo' }]);
    expect(result[0]).not.toHaveProperty('bateria');
    expect(result[0]).not.toHaveProperty('sinal');
    expect(result[0].codigo).toBe('EXISTENTE');
  });
  it('sem medição retorna null, sem usar instalação ou relógio atual', async () => {
    prismaMock.dispositivo.findUnique.mockResolvedValue({ id: 1, data_instalacao: new Date(), sensores: [{ id: 1, medicoes: [] }] });
    const device = await service.findOne(1, [1]);
    expect(device.ultima_comunicacao).toBeNull();
  });
  it('dispositivo sem sensores mantém lista vazia e comunicação null', async () => {
    prismaMock.dispositivo.findMany.mockResolvedValue([{ id: 1, sensores: [] }]);
    await expect(service.findAll({}, null)).resolves.toMatchObject([{ sensores: [], ultima_comunicacao: null }]);
  });
});
