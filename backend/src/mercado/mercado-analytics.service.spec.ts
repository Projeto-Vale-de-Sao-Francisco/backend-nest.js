import { ServiceUnavailableException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { MercadoAnalyticsService } from './mercado-analytics.service.js';

describe('Mercado analytics (Prisma simulado)', () => {
  const db = {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    valor_Mercado: { findMany: vi.fn(), create: vi.fn() },
  };
  let service: MercadoAnalyticsService;
  beforeEach(() => {
    vi.resetAllMocks();
    db.$queryRaw.mockResolvedValue([]);
    service = new MercadoAnalyticsService(db as unknown as PrismaService);
  });
  const sql = (): Prisma.Sql => db.$queryRaw.mock.calls[0][0];

  it.each(['serie', 'referencias'] as const)(
    '%s serializa data como calendário UTC e preserva texto, nulos, zeros e timestamps',
    async (method) => {
      db.$queryRaw.mockResolvedValue([
        { data: new Date('2026-12-01T00:00:00Z'), preco_atual: 0, gerado_em: new Date('2026-12-01T16:44:00Z') },
        { data: '2026-11-30', preco_atual: null },
        { data: null },
      ]);
      expect((await service[method]({})).dados).toEqual([
        { data: '2026-12-01', preco_atual: 0, gerado_em: '2026-12-01T16:44:00.000Z' },
        { data: '2026-11-30', preco_atual: null },
        { data: null },
      ]);
      expect(db.$executeRaw).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['serie', 'mercado_serie'],
    ['referencias', 'mercado_referencias'],
    ['previsao', 'mercado_previsao'],
    ['modelo', 'mercado_modelo_metadados'],
  ] as const)(
    '%s lê somente a tabela correspondente e não fabrica linhas ausentes',
    async (method, table) => {
      const result = await service[method]({});
      expect(result.dados).toEqual([]);
      expect(result.origem).toMatchObject({
        sistema: 'Databricks',
        tabela: `analytics.${table}`,
        precos_simulados: true,
      });
      expect(sql().sql).toContain(`FROM analytics.${table}`);
      expect(sql().sql).not.toMatch(
        /SELECT\s+\*|frete|liquido|INSERT|UPDATE|DELETE/i,
      );
      expect(db.$queryRaw).toHaveBeenCalledOnce();
      expect(db.$executeRaw).not.toHaveBeenCalled();
      expect(db.valor_Mercado.findMany).not.toHaveBeenCalled();
      expect(db.valor_Mercado.create).not.toHaveBeenCalled();
    },
  );
  it('parametriza cultura, praça e datas sem interpolar entradas no SQL', async () => {
    const malicious = "x'); DROP TABLE public.x; --";
    await service.serie({
      cultura: 'Manga',
      praca: malicious,
      data_inicio: '2026-11-01',
      data_fim: '2026-11-30',
    });
    expect(sql().values).toEqual([
      'Manga',
      malicious,
      '2026-11-01',
      '2026-11-30',
    ]);
    expect(sql().sql).not.toContain(malicious);
    expect(sql().sql).toContain('data >= ?::date');
    expect(sql().sql).toContain('data <= ?::date');
    expect(sql().sql).not.toContain('CURRENT_TIMESTAMP');
  });
  it.each([
    ['30d', 30],
    ['90d', 90],
    ['12m', 365],
  ] as const)(
    'período %s usa %s dias de Brasília, sem agregação/interpolação',
    async (periodo, days) => {
      await service.serie({ periodo });
      expect(sql().values).toEqual([days]);
      expect(sql().sql).toContain("AT TIME ZONE 'America/Sao_Paulo'");
      expect(sql().sql).not.toContain('AVG');
    },
  );
  it('usa 90 dias por padrão e combina período explícito com datas por interseção', async () => {
    await service.serie({});
    expect(sql().values).toEqual([90]);
    await service.serie({ periodo: '30d', data_inicio: '2026-11-01' });
    expect(db.$queryRaw.mock.calls[1][0].values).toEqual(['2026-11-01', 30]);
  });
  it('referências preservam a origem publicada, nulos e zeros', async () => {
    db.$queryRaw.mockResolvedValue([
      {
        cultura: 'Manga',
        praca: 'Petrolina (PE)',
        data: new Date('2026-11-30T00:00:00Z'),
        preco_atual: new Prisma.Decimal(0),
        variacao_30d_pct: 0,
        variacao_90d_pct: null,
        minima_90d: null,
        maxima_90d: 0,
        preco_previsto_30d: null,
        origem_preco: 'simulado_ancorado_comexstat',
      },
    ]);
    const result = await service.referencias({
      destino: 'Petrolina (PE)',
      data_fim: '2026-11-30',
    });
    expect(sql().values).toEqual(['Petrolina (PE)', '2026-11-30']);
    expect(result.dados).toEqual([
      {
        cultura: 'Manga',
        praca: 'Petrolina (PE)',
        data: '2026-11-30',
        preco_atual: 0,
        variacao_30d_pct: 0,
        variacao_90d_pct: null,
        minima_90d: null,
        maxima_90d: 0,
        preco_previsto_30d: null,
        origem_preco: 'simulado_ancorado_comexstat',
      },
    ]);
  });
  it.each([7, 14, 30])(
    'previsão filtra horizonte %s e período pela data-alvo',
    async (horizonte_dias) => {
      await service.previsao({
        cultura: 'Uva',
        praca: 'CEAGESP (SP)',
        horizonte_dias,
        data_inicio: '2026-12-01',
        data_fim: '2026-12-31',
      });
      expect(sql().values).toEqual([
        'Uva',
        'CEAGESP (SP)',
        '2026-12-01',
        '2026-12-31',
        horizonte_dias,
      ]);
      expect(sql().sql).toContain('data_alvo >= ?::date');
      expect(sql().sql).toContain('horizonte_dias IN (7, 14, 30)');
      expect(sql().sql).toContain('horizonte_dias = ?');
      expect(sql().sql).toContain('data_base, data_alvo');
      expect(sql().sql).toContain('preco_p05, preco_p95');
      expect(sql().sql).not.toContain('origem_preco'); // This column does not exist in this table.
    },
  );
  it('previsão serializa datas e intervalos sem recalcular variação ou completar nulos', async () => {
    db.$queryRaw.mockResolvedValue([
      {
        horizonte_dias: 7n,
        data_base: new Date('2026-11-30T00:00:00Z'),
        data_alvo: new Date('2026-12-07T00:00:00Z'),
        preco_atual: 0,
        preco_previsto: new Prisma.Decimal('7.33'),
        preco_p05: 0,
        preco_p95: null,
        variacao_prevista_pct: null,
        modelo_run_id: null,
        gerado_em: '2026-11-30T09:00:00Z',
      },
    ]);
    expect((await service.previsao({})).dados).toEqual([
      {
        horizonte_dias: 7,
        data_base: '2026-11-30',
        data_alvo: '2026-12-07',
        preco_atual: 0,
        preco_previsto: 7.33,
        preco_p05: 0,
        preco_p95: null,
        variacao_prevista_pct: null,
        modelo_run_id: null,
        gerado_em: '2026-11-30T09:00:00Z',
      },
    ]);
  });
  it('metadados retornam todas as métricas reais e não agregam horizontes', async () => {
    const row = {
      modelo: 'fixture',
      horizonte_dias: 30n,
      mape: 0,
      mape_ingenuo: null,
      mape_sazonal: 9.4,
      mae_brl: 0,
      mae_brl_ingenuo: null,
      acerto_direcao: 0,
      cobertura_90: 0.9,
      n_treino: 9007199254740993n,
      n_teste: 0n,
      mlflow_run_id: null,
      treinado_em: new Date('2026-11-30T08:37:00Z'),
    };
    db.$queryRaw.mockResolvedValue([row]);
    const result = await service.modelo({ horizonte_dias: 30 });
    expect(result.dados).toEqual([
      {
        ...row,
        horizonte_dias: 30,
        n_treino: '9007199254740993',
        n_teste: 0,
        treinado_em: '2026-11-30T08:37:00.000Z',
      },
    ]);
    expect(sql().values).toEqual([30]);
    expect(sql().sql).not.toMatch(/MAX\(|AVG\(/);
  });
  it.each(['serie', 'referencias', 'previsao', 'modelo'] as const)(
    '%s responde indisponibilidade sem fallback ou erro SQL exposto',
    async (method) => {
      db.$queryRaw.mockRejectedValue(new Error('42P01 secret connection SQL'));
      const operation = service[method]({});
      await expect(operation).rejects.toThrow(ServiceUnavailableException);
      await expect(operation).rejects.not.toThrow('secret');
      expect(db.$executeRaw).not.toHaveBeenCalled();
      expect(db.valor_Mercado.findMany).not.toHaveBeenCalled();
    },
  );
});
