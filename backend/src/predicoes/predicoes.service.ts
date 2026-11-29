import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { propertyWhere, type PropertyScope } from '../auth/authorization.service.js';
import { parseCodes } from './dto/predicoes-query.dto.js';

type Row = Record<string, unknown>;
const dateFields = new Set(['data', 'colheita_inicio', 'colheita_fim', 'exportacao_inicio', 'exportacao_fim']);

// Raw query values do not pass through Prisma's model serialization.
export function analyticsJson(value: unknown, field = ''): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return dateFields.has(field) ? value.toISOString().slice(0, 10) : value.toISOString();
  if (typeof value === 'bigint') return value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(value) : value.toString();
  if (Prisma.Decimal.isDecimal(value)) {
    const number = value.toNumber();
    if (!Number.isFinite(number)) throw new ServiceUnavailableException('Valor analítico fora do intervalo suportado');
    return number;
  }
  if (Array.isArray(value)) return value.map((item) => analyticsJson(item));
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, analyticsJson(item, key)]));
  return value;
}

@Injectable()
export class PredicoesService {
  constructor(private readonly prisma: PrismaService) {}

  private async query(sql: Prisma.Sql): Promise<Row[]> {
    try { return await this.prisma.$queryRaw<Row[]>(sql); }
    catch {
      // Missing schema/table, incompatible publication, grants or connectivity: no fake fallback.
      // Do not expose raw SQL, credentials or driver error details to the client/logs.
      throw new ServiceUnavailableException('Dados analíticos indisponíveis no momento');
    }
  }

  private async codes(scope: PropertyScope, filter?: string): Promise<string[] | null> {
    const requested = parseCodes(filter);
    if (scope === null) return requested ?? null;
    if (!scope.length) return [];
    const lots = await this.prisma.talhao.findMany({
      where: { AND: [propertyWhere(scope, 'lotes'), { codigo: { not: null } }, ...(requested ? [{ codigo: { in: requested } }] : [])] },
      select: { codigo: true },
    });
    return lots.flatMap((lot) => lot.codigo ? [lot.codigo] : []);
  }

  private where(codes: string[] | null): Prisma.Sql {
    return codes === null ? Prisma.empty : Prisma.sql`WHERE talhao_codigo IN (${Prisma.join(codes)})`;
  }

  async janelas(scope: PropertyScope = [], filter?: string) {
    const codes = await this.codes(scope, filter);
    if (codes?.length === 0) return [];
    return analyticsJson(await this.query(Prisma.sql`
      SELECT talhao_codigo, colheita_inicio, colheita_fim, exportacao_inicio, exportacao_fim,
             destino_exportacao AS destino, motivo, confianca_colheita_pct AS confianca
      FROM analytics.predicoes_talhao ${this.where(codes)} ORDER BY talhao_codigo`));
  }

  async talhoes(scope: PropertyScope = [], filter?: string) {
    const codes = await this.codes(scope, filter);
    if (codes?.length === 0) return [];
    return analyticsJson(await this.query(Prisma.sql`
      SELECT talhao_codigo, cultura, variedade, produtividade_prevista, produtividade_p05, produtividade_p95,
             variacao_safra_anterior_pct, colheita_inicio, colheita_fim, confianca_colheita_pct, gerado_em
      FROM analytics.predicoes_talhao ${this.where(codes)} ORDER BY talhao_codigo`));
  }

  async vigor(code: string, scope: PropertyScope = [], filter?: string) {
    const requested = parseCodes(filter);
    // Resolve the path against ownership before consulting either analytic table.
    const authorized = await this.codes(scope, code);
    if (authorized?.length === 0) throw new NotFoundException('Talhão não encontrado ou não autorizado');
    if (requested && !requested.includes(code)) return { medido: [], previsto: [] };
    const [medido, previsto] = await Promise.all([
      this.query(Prisma.sql`SELECT data, vigor, observado FROM analytics.vigor_medido WHERE talhao_codigo = ${code} ORDER BY data`),
      this.query(Prisma.sql`SELECT data, vigor_previsto, vigor_p05, vigor_p95 FROM analytics.predicoes_vigor_curva WHERE talhao_codigo = ${code} ORDER BY data`),
    ]);
    return analyticsJson({ medido, previsto });
  }

  async fatores() {
    return analyticsJson(await this.query(Prisma.sql`SELECT fator, peso_pct FROM analytics.modelo_fatores ORDER BY peso_pct DESC LIMIT 5`));
  }

  async modelo() {
    const rows = await this.query(Prisma.sql`SELECT max(n_safras_treino) AS n_safras, max(n_sensores) AS n_sensores, max(treinado_em) AS treinado_em FROM analytics.modelo_metadados`);
    return analyticsJson(rows[0] ?? { n_safras: null, n_sensores: null, treinado_em: null });
  }

  async risco(scope: PropertyScope = [], filter?: string) {
    const codes = await this.codes(scope, filter);
    if (codes?.length === 0) return { fazendas: [], talhoes: [] };
    const rows = await this.query(Prisma.sql`
      SELECT talhao_codigo, fazenda_id, cultura, temp_max_prevista, tmax_p90_historico, chuva_7d_mm,
             dias_calor, dias_frio, pontos, nivel, motivo, gerado_em
      FROM analytics.risco_climatico_talhao ${this.where(codes)} ORDER BY talhao_codigo`);
    // Never read the farm-level table: its resumo/list may contain unauthorized plots.
    // fazenda_id is an ANALYTIC grouping key only, not a Prisma property identifier.
    const groups = new Map<string, Row[]>();
    for (const row of rows) {
      if (row.fazenda_id === null || row.fazenda_id === undefined) continue;
      const key = String(row.fazenda_id);
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    const severity: Record<string, number> = { Baixo: 0, Moderado: 1, Alto: 2 };
    const fazendas = [...groups.values()].map((group) => {
      const levels = group.map((row) => row.nivel).filter((level): level is string => typeof level === 'string' && Object.hasOwn(severity, level));
      const nivel = levels.length ? levels.reduce((a, b) => severity[a] >= severity[b] ? a : b) : null;
      const timestamps = group.map((row) => row.gerado_em).filter((value) => value !== null && value !== undefined);
      const epoch = (value: unknown) => value instanceof Date ? value.getTime() : Date.parse(String(value));
      const gerado = timestamps.reduce<unknown>((latest, current) => latest === null || epoch(current) > epoch(latest) ? current : latest, null);
      return {
        fazenda_id: group[0].fazenda_id, nivel,
        talhoes_em_risco: group.filter((row) => row.nivel === 'Moderado' || row.nivel === 'Alto').map((row) => row.talhao_codigo).join(', '),
        resumo: null, gerado_em: gerado,
      };
    });
    return analyticsJson({ fazendas, talhoes: rows.filter((row) => row.nivel !== null && row.nivel !== 'Baixo') });
  }
}
