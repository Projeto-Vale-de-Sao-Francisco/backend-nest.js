import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { analyticsJson } from '../predicoes/predicoes.service.js';
import type {
  MercadoAnalyticsFiltersDto,
  MercadoAnalyticsModeloDto,
  MercadoAnalyticsPrevisaoDto,
  MercadoAnalyticsSerieDto,
} from './dto/analytics-mercado.dto.js';

type Table =
  | 'mercado_serie'
  | 'mercado_referencias'
  | 'mercado_previsao'
  | 'mercado_modelo_metadados';
type Row = Record<string, unknown>;

@Injectable()
export class MercadoAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  private filters(
    query: MercadoAnalyticsFiltersDto,
    dateColumn: Prisma.Sql,
  ): Prisma.Sql[] {
    const clauses: Prisma.Sql[] = [];
    if (query.cultura !== undefined)
      clauses.push(Prisma.sql`cultura = ${query.cultura}`);
    const praca = query.praca ?? query.destino;
    if (praca !== undefined) clauses.push(Prisma.sql`praca = ${praca}`);
    if (query.data_inicio !== undefined)
      clauses.push(Prisma.sql`${dateColumn} >= ${query.data_inicio}::date`);
    if (query.data_fim !== undefined)
      clauses.push(Prisma.sql`${dateColumn} <= ${query.data_fim}::date`);
    return clauses;
  }

  private where(clauses: Prisma.Sql[]) {
    return clauses.length
      ? Prisma.sql`WHERE ${Prisma.join(clauses, ' AND ')}`
      : Prisma.empty;
  }

  private async read(table: Table, sql: Prisma.Sql) {
    try {
      const rows = await this.prisma.$queryRaw<Row[]>(sql);
      // DATE columns are calendar dates, not timestamps. Other timestamps/text retain publication semantics.
      const data = rows.map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([field, value]) => [
            field,
            ['data', 'data_base', 'data_alvo'].includes(field) && value instanceof Date
              ? value.toISOString().slice(0, 10)
              : value,
          ]),
        ),
      );
      return {
        origem: {
          sistema: 'Databricks',
          tabela: `analytics.${table}`,
          precos_simulados: true,
          aviso:
            'Valores ilustrativos. Preços simulados, inclusive quando ancorados na forma mensal ComexStat/PTAX; não representam cotações diárias reais por praça.',
        },
        unidades: { precos: 'BRL/kg', variacoes: '%', proporcoes: '0–1' },
        dados: analyticsJson(data),
      };
    } catch {
      // No fallback, cache, writes, external calls or raw driver details.
      throw new ServiceUnavailableException(
        'Dados analíticos de mercado indisponíveis no momento',
      );
    }
  }

  serie(query: MercadoAnalyticsSerieDto) {
    const clauses = this.filters(query, Prisma.sql`data`);
    const periodo =
      query.periodo ??
      (query.data_inicio === undefined && query.data_fim === undefined
        ? '90d'
        : undefined);
    if (periodo !== undefined) {
      const days = { '30d': 30, '90d': 90, '12m': 365 }[periodo];
      clauses.push(
        Prisma.sql`data > (CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date - ${days}::int`,
      );
    }
    return this.read(
      'mercado_serie',
      Prisma.sql`
      SELECT cultura, praca, data, preco_brl_kg, origem_preco
      FROM analytics.mercado_serie ${this.where(clauses)}
      ORDER BY cultura, praca, data`,
    );
  }

  referencias(query: MercadoAnalyticsFiltersDto) {
    return this.read(
      'mercado_referencias',
      Prisma.sql`
      SELECT cultura, praca, data, preco_atual, variacao_30d_pct, variacao_90d_pct,
             minima_90d, maxima_90d, preco_previsto_30d, origem_preco
      FROM analytics.mercado_referencias ${this.where(this.filters(query, Prisma.sql`data`))}
      ORDER BY cultura, praca, data`,
    );
  }

  previsao(query: MercadoAnalyticsPrevisaoDto) {
    const clauses = this.filters(query, Prisma.sql`data_alvo`);
    clauses.push(Prisma.sql`horizonte_dias IN (7, 14, 30)`);
    if (query.horizonte_dias !== undefined)
      clauses.push(Prisma.sql`horizonte_dias = ${query.horizonte_dias}`);
    return this.read(
      'mercado_previsao',
      Prisma.sql`
      SELECT cultura, praca, horizonte_dias, data_base, data_alvo, preco_atual, preco_previsto,
             preco_p05, preco_p95, variacao_prevista_pct, modelo_run_id, gerado_em
      FROM analytics.mercado_previsao ${this.where(clauses)}
      ORDER BY cultura, praca, horizonte_dias, data_alvo`,
    );
  }

  modelo(query: MercadoAnalyticsModeloDto) {
    const clauses = [Prisma.sql`horizonte_dias IN (7, 14, 30)`];
    if (query.horizonte_dias !== undefined)
      clauses.push(Prisma.sql`horizonte_dias = ${query.horizonte_dias}`);
    return this.read(
      'mercado_modelo_metadados',
      Prisma.sql`
      SELECT modelo, horizonte_dias, mape, mape_ingenuo, mape_sazonal, mae_brl, mae_brl_ingenuo,
             acerto_direcao, cobertura_90, n_treino, n_teste, mlflow_run_id, treinado_em
      FROM analytics.mercado_modelo_metadados ${this.where(clauses)}
      ORDER BY horizonte_dias, modelo`,
    );
  }
}
