import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DashboardService } from './dashboard.service.js';
import { HistoricoFiltrosDto } from './dto/dashboard-filtros.dto.js';

const cultura = {
  id: 1,
  nome: 'Uva Vitória',
  variedade: 'Sem semente',
  temperatura_min: 18,
  temperatura_max: 32,
  umidade_min: 40,
  umidade_max: 80,
  ciclo_medio_dias: 110,
  descricao: null,
};

const leitura = {
  id: 10,
  sensor_id: 5,
  data_hora: new Date('2026-10-12T15:00:00Z'),
  temperatura: 35,
  umidade: 60,
  umidade_solo: 0,
  luminosidade: null,
  precipitacao: 0,
  pressao: 1013,
  sensor: {
    id: 5,
    tipo: 'temperatura_umidade',
    unidade_medida: '°C, %',
    status: 'ativo',
    dispositivo: {
      id: 7,
      codigo: 'DEV-01',
      status: 'ativo',
      talhao: {
        id: 2,
        nome: 'Lote 2',
        codigo: 'T-01',
        propriedade_id: 1,
        propriedade: { id: 1, nome: 'Fazenda' },
        culturas: [
          {
            id: 3,
            talhao_id: 2,
            cultura_id: 1,
            data_plantio: new Date('2026-01-01'),
            status: 'ativo',
            cultura,
          },
        ],
      },
    },
  },
};

describe('DashboardService', () => {
  let db: {
    medicao: {
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      aggregate: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
    };
    sensor: { count: ReturnType<typeof vi.fn> };
    propriedade: { count: ReturnType<typeof vi.fn> };
    talhao: { count: ReturnType<typeof vi.fn>; findMany: ReturnType<typeof vi.fn> };
    dispositivo: { count: ReturnType<typeof vi.fn> };
    alerta: { groupBy: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
    $queryRaw: ReturnType<typeof vi.fn>;
  };
  let service: DashboardService;

  beforeEach(() => {
    db = {
      medicao: {
        findFirst: vi.fn().mockResolvedValue(leitura),
        findMany: vi.fn().mockResolvedValue([leitura]),
        aggregate: vi.fn().mockResolvedValue({
          _avg: { temperatura: 29.5, umidade: 61.2, umidade_solo: 0 },
        }),
        count: vi.fn().mockResolvedValue(1),
      },
      sensor: { count: vi.fn().mockResolvedValue(2) },
      propriedade: { count: vi.fn().mockResolvedValue(1) },
      talhao: { count: vi.fn().mockResolvedValue(1), findMany: vi.fn().mockResolvedValue([{ codigo: 'T-01' }]) },
      dispositivo: { count: vi.fn().mockResolvedValue(1) },
      alerta: { groupBy: vi.fn().mockResolvedValue([{ nivel: 'CRITICO', _count: { _all: 2 } }]) },
      $transaction: vi.fn().mockImplementation((callback) => callback(db)),
      $queryRaw: vi.fn().mockResolvedValue([]),
    };
    service = new DashboardService(db as unknown as PrismaService);
  });

  it('resume leitura atual, médias, sensores ativos e comparação climática', async () => {
    const resultado = await service.resumo({
      propriedade_id: 1,
      talhao_id: 2,
      cultura_id: 1,
      data_inicio: '2026-10-01',
      data_fim: '2026-10-12',
    });
    expect(resultado).toMatchObject({
      medias: { temperatura: 29.5, umidade: 61.2 },
      sensores_ativos: 2,
      total_leituras: 1,
      atual: {
        temperatura: 35,
        comparacao: {
          disponivel: true,
          status: 'fora_da_faixa',
          temperatura: { status: 'acima' },
          umidade: { status: 'dentro' },
        },
      },
    });
    expect(db.medicao.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ data_hora: 'desc' }, { id: 'desc' }],
      }),
    );
  });

  it('responde adequadamente quando não existem medições', async () => {
    db.medicao.findFirst.mockResolvedValueOnce(null);
    db.medicao.aggregate.mockResolvedValueOnce({
      _avg: { temperatura: null, umidade: null, umidade_solo: null },
    });
    db.medicao.count.mockResolvedValueOnce(0);
    const resultado = await service.resumo({});
    expect(resultado.atual).toBeNull();
    expect(resultado.ultima_comunicacao).toBeNull();
    expect(resultado.medias).toEqual({ temperatura: null, umidade: null, umidade_solo: null });
    expect(resultado.mensagem).toContain('Nenhuma medição');
  });

  it('retorna histórico cronológico paginado e sinaliza parâmetros ausentes', async () => {
    const semParametros = {
      ...leitura,
      sensor: {
        ...leitura.sensor,
        dispositivo: {
          ...leitura.sensor.dispositivo,
          talhao: {
            ...leitura.sensor.dispositivo.talhao,
            culturas: [
              {
                ...leitura.sensor.dispositivo.talhao.culturas[0],
                cultura: {
                  ...cultura,
                  temperatura_min: null,
                  temperatura_max: null,
                  umidade_min: null,
                  umidade_max: null,
                },
              },
            ],
          },
        },
      },
    };
    db.medicao.findMany.mockResolvedValueOnce([semParametros]);
    db.medicao.count.mockResolvedValueOnce(3);
    const resultado = await service.historico({ page: 2, limit: 2 });
    expect(resultado.meta).toEqual({
      page: 2,
      limit: 2,
      total: 3,
      totalPages: 2,
    });
    expect(resultado.data[0].comparacao).toMatchObject({
      disponivel: false,
      status: 'indisponivel',
    });
    expect(db.medicao.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 2,
        take: 2,
        orderBy: [{ data_hora: 'asc' }, { id: 'asc' }],
      }),
    );
  });

  it('rejeita período invertido e limite acima do máximo', async () => {
    await expect(
      service.resumo({
        data_inicio: '2026-10-13',
        data_fim: '2026-10-12',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const pipe = new ValidationPipe({ transform: true });
    await expect(
      pipe.transform(
        { limit: '501' },
        { type: 'query', metatype: HistoricoFiltrosDto },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('preserva telemetria, unidades cadastradas, timestamps, zero e null no histórico', async () => {
    const result = await service.historico({ page: 1, limit: 100 }, [1]);
    expect(result.data[0]).toMatchObject({ temperatura: 35, umidade: 60, umidade_solo: 0, luminosidade: null, precipitacao: 0, pressao: 1013, data_hora: leitura.data_hora, sensor: { id: 5, unidade_medida: '°C, %' }, talhao: { codigo: 'T-01' } });
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'RepeatableRead' });
    const select = db.medicao.findMany.mock.calls[0][0].select;
    for (const field of ['temperatura', 'umidade', 'umidade_solo', 'luminosidade', 'precipitacao', 'pressao', 'data_hora']) expect(select[field]).toBe(true);
  });
  it('solo isolado não indica condições climáticas adequadas no resumo ou histórico', async () => {
    const partial = { ...leitura, temperatura: null, umidade: null, umidade_solo: 0 };
    db.medicao.findFirst.mockResolvedValue(partial);
    db.medicao.findMany.mockResolvedValue([partial]);
    db.medicao.aggregate.mockResolvedValue({ _avg: { temperatura: null, umidade: null, umidade_solo: 0 } });
    const summary = await service.resumo({});
    const history = await service.historico({ page: 1, limit: 100 });
    for (const comparison of [summary.atual!.comparacao, history.data[0].comparacao]) {
      expect(comparison).toMatchObject({ disponivel: false, status: 'indisponivel', temperatura: { valor: null, status: 'sem_leitura' }, umidade: { valor: null, status: 'sem_leitura' } });
    }
    expect(summary.medias).toEqual({ temperatura: null, umidade: null, umidade_solo: 0 });
    expect(summary.atual).toMatchObject({ medicao_id: leitura.id, temperatura: null, umidade: null, umidade_solo: 0 });
  });
  it.each([[25, 'dentro_da_faixa'], [40, 'fora_da_faixa'], [0, 'fora_da_faixa']])('compara somente temperatura disponível %s', async (temperatura, status) => {
    db.medicao.findFirst.mockResolvedValue({ ...leitura, temperatura, umidade: null });
    const result = await service.resumo({});
    expect(result.atual!.comparacao).toMatchObject({ disponivel: true, status, umidade: { status: 'sem_leitura' } });
  });
  it('sem canal com valor e parâmetro simultaneamente a comparação fica indisponível', async () => {
    const partial: any = structuredClone(leitura);
    partial.temperatura = null;
    partial.sensor.dispositivo.talhao.culturas[0].cultura.umidade_min = null;
    partial.sensor.dispositivo.talhao.culturas[0].cultura.umidade_max = null;
    db.medicao.findFirst.mockResolvedValue(partial);
    const result = await service.resumo({});
    expect(result.atual!.comparacao).toMatchObject({ disponivel: false, status: 'indisponivel', temperatura: { status: 'sem_leitura' }, umidade: { status: 'sem_parametros' } });
  });
  it('soma alertas pela distribuição persistida sem inventar níveis', async () => {
    db.alerta.groupBy.mockResolvedValue([{ nivel: 'CRITICO', _count: { _all: 2 } }, { nivel: 'LEGADO', _count: { _all: 1 } }]);
    const result = await service.resumo({ data_inicio: '2026-11-01', data_fim: '2026-11-02', sensor_id: 5 }, [1]);
    expect(result.alertas_ativos).toBe(3);
    expect(result.alertas_por_criticidade).toEqual([{ criticidade: 'CRITICO', total: 2 }, { criticidade: 'LEGADO', total: 1 }]);
    expect(db.alerta.groupBy.mock.calls[0][0].where).toEqual({ AND: [{ medicao: { sensor: { dispositivo: { talhao: { propriedade_id: { in: [1] } } } } } }, { status: 'ativo', medicao: { sensor_id: 5 }, data_hora: { gte: new Date('2026-11-01Z'), lte: new Date('2026-11-02T23:59:59.999Z') } }] });
    expect(result.medias.umidade_solo).toBe(0);
  });
  it.each([{ page: 0, limit: 1 }, { page: 1, limit: 501 }, { page: 2147483647, limit: 500 }])('nega paginação inválida %j antes da consulta', async (dto) => {
    await expect(service.historico(dto, null)).rejects.toThrow(BadRequestException);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it('indicadores usam códigos autorizados e SQL parametrizado, sem equivalência de fazenda_id', async () => {
    await service.indicadores({ talhoes: 'T-01,BV-03', propriedade_id: 1 }, [1]);
    const sql = db.$queryRaw.mock.calls[0][0];
    expect(sql.values).toEqual(['T-01']);
    expect(sql.sql).toContain('FROM analytics.indicadores_talhao');
    expect(sql.sql).toContain('WHERE talhao_codigo IN (?)');
    expect(sql.sql).not.toContain('T-01');
    expect(sql.sql).not.toContain('fazenda_id =');
    expect(db.talhao.findMany.mock.calls[0][0].where.AND).toContainEqual({ propriedade_id: { in: [1] } });
  });
  it('ADMIN lê indicadores globais e respeita filtro explícito por código', async () => {
    await service.indicadores({}, null);
    expect(db.$queryRaw.mock.calls[0][0].sql).not.toContain('WHERE');
    expect(db.talhao.findMany).not.toHaveBeenCalled();
    await service.indicadores({ talhoes: ' bv-03 ' }, null);
    expect(db.$queryRaw.mock.calls[1][0].values).toEqual(['BV-03']);
  });
  it('ADMIN com filtro de ID local também resolve os códigos locais', async () => {
    await service.indicadores({ talhao_id: 2 }, null);
    expect(db.talhao.findMany).toHaveBeenCalledOnce();
    expect(db.$queryRaw.mock.calls[0][0].values).toEqual(['T-01']);
  });
  it('sem escopo ou sem códigos locais não consulta analytics', async () => {
    expect(await service.indicadores({})).toEqual([]);
    db.talhao.findMany.mockResolvedValue([]);
    expect(await service.indicadores({}, [1])).toEqual([]);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it('analytics indisponível retorna 503 sem fallback ou detalhes do driver', async () => {
    db.$queryRaw.mockRejectedValue(new Error('private driver error'));
    await expect(service.indicadores({}, null)).rejects.toMatchObject({ status: 503, message: 'Dados analíticos indisponíveis no momento' });
  });
});
