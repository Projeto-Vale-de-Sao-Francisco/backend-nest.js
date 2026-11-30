import { propertyWhere, type PropertyScope } from '../auth/authorization.service.js';
import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { analyticsJson } from '../predicoes/predicoes.service.js';
import { parseCodes } from '../predicoes/dto/predicoes-query.dto.js';
import { IndicadoresFiltrosDto } from './dto/indicadores-filtros.dto.js';
import {
  DashboardFiltrosDto,
  HistoricoFiltrosDto,
} from './dto/dashboard-filtros.dto.js';

const leituraSelect = {
  id: true,
  sensor_id: true,
  data_hora: true,
  temperatura: true,
  umidade: true,
  umidade_solo: true,
  luminosidade: true,
  precipitacao: true,
  pressao: true,
  sensor: {
    select: {
      id: true,
      tipo: true,
      unidade_medida: true,
      status: true,
      dispositivo: {
        select: {
          id: true,
          codigo: true,
          status: true,
          talhao: {
            select: {
              id: true,
              nome: true,
              codigo: true,
              propriedade_id: true,
              propriedade: { select: { id: true, nome: true } },
              culturas: {
                where: { status: 'ativo' },
                orderBy: { id: 'desc' as const },
                include: { cultura: true },
              },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.MedicaoSelect;

type Leitura = Prisma.MedicaoGetPayload<{ select: typeof leituraSelect }>;
type Cultura =
  Leitura['sensor']['dispositivo']['talhao']['culturas'][number]['cultura'];

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async resumo(dto: DashboardFiltrosDto, scope: PropertyScope = []) {
    this.validarPeriodo(dto);
    const where = { AND: [this.filtroMedicoes(dto), propertyWhere(scope, 'readings')] };
    const talhaoWhere: Prisma.TalhaoWhereInput = { AND: [this.filtroTalhoes(dto), propertyWhere(scope, 'lotes')] };
    const dispositivoWhere: Prisma.DispositivoWhereInput = {
      talhao: talhaoWhere,
      ...(dto.sensor_id ? { sensores: { some: { id: dto.sensor_id } } } : {}),
    };
    const sensorWhere: Prisma.SensorWhereInput = { dispositivo: dispositivoWhere, ...(dto.sensor_id ? { id: dto.sensor_id } : {}) };
    const propriedadeWhere: Prisma.PropriedadeWhereInput = {
      AND: [scope === null ? {} : { id: { in: scope } }, ...(dto.propriedade_id ? [{ id: dto.propriedade_id }] : [])],
      ...(dto.talhao_id || dto.cultura_id || dto.sensor_id ? { talhoes: { some: talhaoWhere } } : {}),
    };
    const relacoesMedicao = this.filtroMedicoes({ ...dto, data_inicio: undefined, data_fim: undefined });
    const alertasWhere: Prisma.AlertaWhereInput = {
      AND: [propertyWhere(scope, 'alerts'), { status: 'ativo', medicao: relacoesMedicao,
        ...(dto.data_inicio || dto.data_fim ? { data_hora: {
          ...(dto.data_inicio ? { gte: new Date(dto.data_inicio) } : {}),
          ...(dto.data_fim ? { lte: this.fimInclusivo(dto.data_fim) } : {}),
        } } : {}),
      }],
    };
    const [atual, medias, totalLeituras, sensoresAtivos, propriedades, talhoes, talhoesAtivos, dispositivos, dispositivosAtivos, sensores, criticidades] = await this.prisma.$transaction(async (tx) => Promise.all([
      tx.medicao.findFirst({
        where,
        select: leituraSelect,
        orderBy: [{ data_hora: 'desc' }, { id: 'desc' }],
      }),
      tx.medicao.aggregate({
        where,
        _avg: { temperatura: true, umidade: true, umidade_solo: true },
      }),
      tx.medicao.count({ where }),
      tx.sensor.count({ where: { AND: [sensorWhere, { status: 'ativo', dispositivo: { status: 'ativo' } }] } }),
      tx.propriedade.count({ where: propriedadeWhere }),
      tx.talhao.count({ where: talhaoWhere }),
      tx.talhao.count({ where: { AND: [talhaoWhere, { status: 'ativo' }] } }),
      tx.dispositivo.count({ where: dispositivoWhere }),
      tx.dispositivo.count({ where: { AND: [dispositivoWhere, { status: 'ativo' }] } }),
      tx.sensor.count({ where: sensorWhere }),
      tx.alerta.groupBy({ by: ['nivel'], where: alertasWhere, _count: { _all: true }, orderBy: { nivel: 'asc' } }),
    ]), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

    return {
      filtros: this.filtrosAplicados(dto),
      atual: atual
        ? {
            medicao_id: atual.id,
            sensor_id: atual.sensor_id,
            temperatura: atual.temperatura,
            umidade: atual.umidade,
            umidade_solo: atual.umidade_solo,
            luminosidade: atual.luminosidade,
            precipitacao: atual.precipitacao,
            pressao: atual.pressao,
            sensor: this.contextoSensor(atual),
            data_hora: atual.data_hora,
            talhao: this.contextoTalhao(atual),
            comparacao: this.comparar(atual, this.culturaAtiva(atual, dto)),
          }
        : null,
      medias: {
        temperatura: medias._avg.temperatura,
        umidade: medias._avg.umidade,
        umidade_solo: medias._avg.umidade_solo,
      },
      sensores_ativos: sensoresAtivos,
      total_propriedades: propriedades,
      total_talhoes: talhoes,
      talhoes_ativos: talhoesAtivos,
      total_dispositivos: dispositivos,
      dispositivos_ativos: dispositivosAtivos,
      total_sensores: sensores,
      alertas_ativos: criticidades.reduce((sum, item) => sum + item._count._all, 0),
      alertas_por_criticidade: criticidades.map((item) => ({ criticidade: item.nivel, total: item._count._all })),
      total_leituras: totalLeituras,
      ultima_comunicacao: atual?.data_hora ?? null,
      mensagem:
        totalLeituras === 0
          ? 'Nenhuma medição encontrada para os filtros informados'
          : null,
    };
  }

  async historico(dto: HistoricoFiltrosDto, scope: PropertyScope = []) {
    this.validarPeriodo(dto);
    if (!Number.isInteger(dto.page) || dto.page < 1 || !Number.isInteger(dto.limit) || dto.limit < 1 || dto.limit > 500 || (dto.page - 1) * dto.limit > 2147483647) throw new BadRequestException('Paginação inválida ou fora do limite suportado');
    const where = { AND: [this.filtroMedicoes(dto), propertyWhere(scope, 'readings')] };
    const [leituras, total] = await this.prisma.$transaction(async (tx) => Promise.all([
      tx.medicao.findMany({
        where,
        select: leituraSelect,
        orderBy: [{ data_hora: 'asc' }, { id: 'asc' }],
        skip: (dto.page - 1) * dto.limit,
        take: dto.limit,
      }),
      tx.medicao.count({ where }),
    ]), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return {
      data: leituras.map((leitura) => ({
        id: leitura.id,
        sensor_id: leitura.sensor_id,
        data_hora: leitura.data_hora,
        temperatura: leitura.temperatura,
        umidade: leitura.umidade,
        umidade_solo: leitura.umidade_solo,
        luminosidade: leitura.luminosidade,
        precipitacao: leitura.precipitacao,
        pressao: leitura.pressao,
        sensor: this.contextoSensor(leitura),
        talhao: this.contextoTalhao(leitura),
        comparacao: this.comparar(leitura, this.culturaAtiva(leitura, dto)),
      })),
      meta: {
        page: dto.page,
        limit: dto.limit,
        total,
        totalPages: Math.ceil(total / dto.limit),
      },
      mensagem:
        total === 0
          ? 'Nenhuma medição encontrada para os filtros informados'
          : null,
    };
  }

  async indicadores(dto: IndicadoresFiltrosDto, scope: PropertyScope = []) {
    const requested = parseCodes(dto.talhoes);
    let codes: string[] | null = requested ?? null;
    // Same property/code correspondence as predictions. ADMIN may read all analytics only without local ID filters.
    if (scope !== null || dto.propriedade_id || dto.talhao_id || dto.cultura_id) {
      if (scope?.length === 0) return [];
      const lots = await this.prisma.talhao.findMany({
        where: { AND: [propertyWhere(scope, 'lotes'), this.filtroTalhoes(dto), { codigo: { not: null } }, ...(requested ? [{ codigo: { in: requested } }] : [])] },
        select: { codigo: true },
      });
      codes = lots.flatMap((lot) => lot.codigo ? [lot.codigo] : []);
    }
    if (codes?.length === 0) return [];
    try {
      const rows = await this.prisma.$queryRaw(Prisma.sql`
        SELECT talhao_codigo, fazenda_id, nome, cultura, variedade,
               previsao_colheita_cadastro::text AS previsao_colheita_cadastro,
               indice_condicoes_adequadas_7d, horas_temp_fora_faixa_7d, horas_umid_fora_faixa_7d,
               temp_media_7d, umidade_solo_7d, data_plantio::text AS data_plantio,
               evolucao_condicoes_pp, tendencia, dias_desde_plantio, dias_ate_colheita_cadastro, atualizado_em
        FROM analytics.indicadores_talhao
        ${codes === null ? Prisma.empty : Prisma.sql`WHERE talhao_codigo IN (${Prisma.join(codes)})`}
        ORDER BY talhao_codigo`);
      return analyticsJson(rows);
    } catch {
      throw new ServiceUnavailableException('Dados analíticos indisponíveis no momento');
    }
  }

  private filtroTalhoes(dto: DashboardFiltrosDto): Prisma.TalhaoWhereInput {
    return {
      ...(dto.propriedade_id ? { propriedade_id: dto.propriedade_id } : {}),
      ...(dto.talhao_id ? { id: dto.talhao_id } : {}),
      ...(dto.cultura_id ? { culturas: { some: { cultura_id: dto.cultura_id, status: 'ativo' } } } : {}),
      ...(dto.sensor_id ? { dispositivos: { some: { sensores: { some: { id: dto.sensor_id } } } } } : {}),
    };
  }

  private filtroMedicoes(dto: DashboardFiltrosDto): Prisma.MedicaoWhereInput {
    const talhao: Prisma.TalhaoWhereInput = {
      ...(dto.propriedade_id ? { propriedade_id: dto.propriedade_id } : {}),
      ...(dto.talhao_id ? { id: dto.talhao_id } : {}),
      ...(dto.cultura_id
        ? {
            culturas: {
              some: { cultura_id: dto.cultura_id, status: 'ativo' },
            },
          }
        : {}),
    };
    return {
      ...(dto.sensor_id ? { sensor_id: dto.sensor_id } : {}),
      ...(dto.propriedade_id || dto.talhao_id || dto.cultura_id
        ? { sensor: { dispositivo: { talhao } } }
        : {}),
      ...(dto.data_inicio || dto.data_fim
        ? {
            data_hora: {
              ...(dto.data_inicio ? { gte: new Date(dto.data_inicio) } : {}),
              ...(dto.data_fim ? { lte: this.fimInclusivo(dto.data_fim) } : {}),
            },
          }
        : {}),
    };
  }

  private culturaAtiva(
    leitura: Leitura,
    dto: DashboardFiltrosDto,
  ): Cultura | null {
    const vinculos = leitura.sensor.dispositivo.talhao.culturas;
    return (
      vinculos.find((item) => item.cultura_id === dto.cultura_id)?.cultura ??
      vinculos[0]?.cultura ??
      null
    );
  }

  private comparar(leitura: Leitura, cultura: Cultura | null) {
    if (!cultura)
      return {
        disponivel: false,
        status: 'indisponivel',
        motivo: 'Nenhuma cultura ativa vinculada ao lote',
        cultura: null,
      };
    const temperatura = this.compararValor(
      leitura.temperatura,
      cultura.temperatura_min,
      cultura.temperatura_max,
    );
    const umidade = this.compararValor(
      leitura.umidade,
      cultura.umidade_min,
      cultura.umidade_max,
    );
    const disponivel = [temperatura, umidade].some((item) =>
      ['dentro', 'abaixo', 'acima'].includes(item.status),
    );
    return {
      disponivel,
      status: !disponivel
        ? 'indisponivel'
        : temperatura.status === 'abaixo' ||
            temperatura.status === 'acima' ||
            umidade.status === 'abaixo' ||
            umidade.status === 'acima'
          ? 'fora_da_faixa'
          : 'dentro_da_faixa',
      motivo: disponivel
        ? null
        : leitura.temperatura === null && leitura.umidade === null
          ? 'A medição não possui leitura de temperatura ou umidade do ar'
          : 'Não há leitura climática com parâmetros cadastrados para comparação',
      cultura: { id: cultura.id, nome: cultura.nome },
      temperatura,
      umidade,
    };
  }

  private compararValor(
    valor: number | null,
    minimo: number | null,
    maximo: number | null,
  ) {
    let status = 'dentro';
    if (valor === null) status = 'sem_leitura';
    else if (minimo === null && maximo === null) status = 'sem_parametros';
    else if (minimo !== null && valor < minimo) status = 'abaixo';
    else if (maximo !== null && valor > maximo) status = 'acima';
    return { valor, minimo, maximo, status };
  }

  private contextoTalhao(leitura: Leitura) {
    const talhao = leitura.sensor.dispositivo.talhao;
    return {
      id: talhao.id,
      nome: talhao.nome,
      codigo: talhao.codigo,
      propriedade: talhao.propriedade,
      dispositivo: {
        id: leitura.sensor.dispositivo.id,
        codigo: leitura.sensor.dispositivo.codigo,
      },
    };
  }

  private contextoSensor(leitura: Leitura) {
    return { id: leitura.sensor.id, tipo: leitura.sensor.tipo, unidade_medida: leitura.sensor.unidade_medida };
  }

  private validarPeriodo(dto: DashboardFiltrosDto) {
    if (
      dto.data_inicio &&
      dto.data_fim &&
      new Date(dto.data_inicio) > this.fimInclusivo(dto.data_fim)
    )
      throw new BadRequestException(
        'data_inicio deve ser anterior ou igual a data_fim',
      );
  }

  private fimInclusivo(valor: string) {
    const data = new Date(valor);
    if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) data.setUTCHours(23, 59, 59, 999);
    return data;
  }

  private filtrosAplicados(dto: DashboardFiltrosDto) {
    return {
      propriedade_id: dto.propriedade_id ?? null,
      talhao_id: dto.talhao_id ?? null,
      cultura_id: dto.cultura_id ?? null,
      sensor_id: dto.sensor_id ?? null,
      data_inicio: dto.data_inicio ?? null,
      data_fim: dto.data_fim ?? null,
    };
  }
}
