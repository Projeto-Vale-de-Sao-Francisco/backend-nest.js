import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AlertsService } from './alerts.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

describe('AlertsService', () => {
  let service: AlertsService;
  let prismaMock: any;

  beforeEach(() => {
    prismaMock = {
      medicao: {
        findUnique: vi.fn(),
      },
      sensor: {
        findUnique: vi.fn(),
      },
      alerta: {
        findFirst: vi.fn(),
        create: vi.fn(),
        findMany: vi.fn(),
        findUnique: vi.fn(),
        update: vi.fn(),
      },
    };

    service = new AlertsService(prismaMock as unknown as PrismaService);
  });

  describe('checkAndCreateAlerts (Requisitos 9.1, 9.2, 9.5)', () => {
    it('deve gerar alerta quando a temperatura ultrapassar a máxima da cultura', async () => {
      prismaMock.medicao.findUnique.mockResolvedValue({
        id: 100,
        temperatura: 38.5,
        umidade: 50,
        data_hora: new Date(),
      });

      prismaMock.sensor.findUnique.mockResolvedValue({
        id: 1,
        dispositivo: {
          talhao: {
            nome: 'Talhão de Uvas',
            culturas: [
              {
                cultura: {
                  nome: 'Uva Niágara',
                  temperatura_min: 15,
                  temperatura_max: 32,
                  umidade_min: 40,
                  umidade_max: 80,
                },
              },
            ],
          },
        },
      });

      // Sem alerta recente
      prismaMock.alerta.findFirst.mockResolvedValue(null);
      prismaMock.alerta.create.mockResolvedValue({
        id: 1,
        tipo: 'TEMPERATURA_ALTA',
        nivel: 'CRITICO',
        titulo: 'Temperatura acima do recomendado',
        descricao: 'Temperatura de 38.5°C acima do limite máximo...',
      });

      const alertas = await service.checkAndCreateAlerts(100, 1);

      expect(alertas.length).toBe(1);
      expect(prismaMock.alerta.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tipo: 'TEMPERATURA_ALTA',
            nivel: 'CRITICO',
            status: 'ativo',
          }),
        }),
      );
    });

    it('deve evitar alerta repetido em sequência para o mesmo sensor (Requisito 9.5)', async () => {
      prismaMock.medicao.findUnique.mockResolvedValue({
        id: 101,
        temperatura: 39,
        umidade: 50,
        data_hora: new Date(),
      });

      prismaMock.sensor.findUnique.mockResolvedValue({
        id: 1,
        dispositivo: {
          talhao: {
            nome: 'Talhão de Uvas',
            culturas: [
              {
                cultura: {
                  nome: 'Uva Niágara',
                  temperatura_max: 32,
                },
              },
            ],
          },
        },
      });

      // Já existe alerta recente emitido
      prismaMock.alerta.findFirst.mockResolvedValue({
        id: 50,
        tipo: 'TEMPERATURA_ALTA',
        status: 'ativo',
      });

      const alertas = await service.checkAndCreateAlerts(101, 1);

      expect(alertas.length).toBe(0);
      expect(prismaMock.alerta.create).not.toHaveBeenCalled();
    });
  });

  describe('resolve e markAsViewed (Requisito 9.4)', () => {
    it('deve resolver o alerta com sucesso', async () => {
      prismaMock.alerta.findUnique.mockResolvedValue({ id: 1 });
      prismaMock.alerta.update.mockResolvedValue({
        id: 1,
        status: 'resolvido',
        visualizado: true,
      });

      const result = await service.resolve(1);
      expect(result.status).toBe('resolvido');
      expect(result.visualizado).toBe(true);
    });
  });
  it('visualizar mantém status e inclui contexto da medição/sensor/dispositivo/talhão', async () => {
    prismaMock.alerta.findUnique.mockResolvedValue({ id: 1, status: 'ativo' });
    prismaMock.alerta.update.mockResolvedValue({ id: 1, nivel: 'CRITICO', status: 'ativo', visualizado: true });
    const result = await service.markAsViewed(1, [10]);
    expect(result.status).toBe('ativo');
    expect(prismaMock.alerta.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 1, AND: [{ medicao: { sensor: { dispositivo: { talhao: { propriedade_id: { in: [10] } } } } } }] },
      data: { visualizado: true },
      include: { medicao: { include: { sensor: { include: { dispositivo: { include: { talhao: true } } } } } } },
    }));
  });
  it('listagem vazia retorna [], com filtros sempre intersectados com autorização', async () => {
    prismaMock.alerta.findMany.mockResolvedValue([]);
    await expect(service.findAll({ talhaoId: 20, visualizado: false }, [10])).resolves.toEqual([]);
    expect(prismaMock.alerta.findMany.mock.calls[0][0].where).toMatchObject({
      AND: [{ medicao: { sensor: { dispositivo: { talhao: { propriedade_id: { in: [10] } } } } } }],
      visualizado: false, medicao: { sensor: { dispositivo: { talhao_id: 20 } } },
    });
  });
  it('sem limites cadastrados não inventa alertas para temperatura/umidade nem solo/pH', async () => {
    prismaMock.medicao.findUnique.mockResolvedValue({ id: 1, temperatura: 60, umidade: 1, umidade_solo: 0, data_hora: new Date() });
    prismaMock.sensor.findUnique.mockResolvedValue({ dispositivo: { talhao: { nome: 'Lote', culturas: [{ cultura: { nome: 'Uva', temperatura_min: null, temperatura_max: null, umidade_min: null, umidade_max: null } }] } } });
    await expect(service.checkAndCreateAlerts(1, 1)).resolves.toEqual([]);
    expect(prismaMock.alerta.create).not.toHaveBeenCalled();
  });
  it('resolução não altera nivel/data e mantém contexto incluído', async () => {
    prismaMock.alerta.findUnique.mockResolvedValue({ id: 1 });
    prismaMock.alerta.update.mockResolvedValue({ id: 1, status: 'resolvido', visualizado: true });
    await service.resolve(1, [10]);
    expect(prismaMock.alerta.update.mock.calls[0][0]).toMatchObject({
      data: { status: 'resolvido', visualizado: true }, include: expect.objectContaining({ medicao: expect.any(Object) }),
    });
    expect(prismaMock.alerta.update.mock.calls[0][0].data).not.toHaveProperty('nivel');
    expect(prismaMock.alerta.update.mock.calls[0][0].data).not.toHaveProperty('data_hora');
  });
});
