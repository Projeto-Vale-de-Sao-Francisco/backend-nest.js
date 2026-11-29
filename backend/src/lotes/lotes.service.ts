import { propertyWhere, type PropertyScope } from '../auth/authorization.service.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateLoteDto } from './dto/create-lote.dto.js';
import { ListLotesDto } from './dto/list-lotes.dto.js';
import { UpdateLoteDto } from './dto/update-lote.dto.js';

const loteInclude = {
  propriedade: true,
  culturas: {
    orderBy: { id: 'desc' as const },
    include: {
      cultura: true,
      colheitas: { orderBy: { id: 'desc' as const } },
    },
  },
  dispositivos: true,
} satisfies Prisma.TalhaoInclude;

type Tx = Prisma.TransactionClient;

@Injectable()
export class LotesService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateLoteDto, scope: PropertyScope = []) {
    const codigo = this.normalizarCodigo(dto.codigo);
    this.validarDatas(dto.data_plantio, dto.previsao_colheita);
    return this.prisma.$transaction(async (tx) => {
      const propriedade = await this.validarReferencias(tx, dto.propriedade_id, dto.cultura_id, scope);
      this.validarArea(dto.area, propriedade.area_total);
      await this.garantirNomeDisponivel(tx, dto.propriedade_id, dto.nome);

      const lote = await tx.talhao.create({
        data: {
          propriedade_id: dto.propriedade_id,
          nome: dto.nome.trim(),
          ...(codigo !== undefined ? { codigo } : {}),
          area: dto.area,
          ...(dto.poligono !== undefined ? { poligono: dto.poligono === null ? Prisma.DbNull : dto.poligono } : {}),
          status: dto.situacao,
        },
      });
      const plantio = await tx.talhao_Cultura.create({
        data: {
          talhao_id: lote.id,
          cultura_id: dto.cultura_id,
          data_plantio: new Date(dto.data_plantio),
          status: dto.situacao,
        },
      });
      if (dto.previsao_colheita)
        await tx.colheita.create({
          data: {
            talhao_cultura_id: plantio.id,
            data_prevista: new Date(dto.previsao_colheita),
            status: 'PLANEJADA',
          },
        });
      return tx.talhao.findUnique({
        where: { id: lote.id },
        include: loteInclude,
      });
    }).catch((error: unknown) => this.tratarConflitoCodigo(error));
  }

  findAll(dto: ListLotesDto, scope: PropertyScope = []) {
    const codigo = this.normalizarCodigo(dto.codigo);
    return this.prisma.talhao.findMany({
      where: { AND: [propertyWhere(scope, 'lotes'), dto.propriedade_id ? { propriedade_id: dto.propriedade_id } : {}, codigo !== undefined ? { codigo } : {}] },
      include: loteInclude,
      orderBy: [{ nome: 'asc' }, { id: 'asc' }],
    });
  }

  async findOne(id: number, scope: PropertyScope = []) {
    const lote = await this.prisma.talhao.findUnique({
      where: { id, AND: [propertyWhere(scope, 'lotes')] },
      include: loteInclude,
    });
    if (!lote) throw new NotFoundException('Lote não encontrado');
    return lote;
  }

  update(id: number, dto: UpdateLoteDto, scope: PropertyScope = []) {
    const codigo = this.normalizarCodigo(dto.codigo);
    return this.prisma.$transaction(async (tx) => {
      const lote = await tx.talhao.findUnique({
        where: { id, AND: [propertyWhere(scope, 'lotes')] },
        include: loteInclude,
      });
      if (!lote) throw new NotFoundException('Lote não encontrado');
      if (codigo !== undefined && lote.codigo != null && codigo !== lote.codigo) {
        throw new ConflictException('Código de integração já atribuído não pode ser alterado');
      }
      const plantio =
        lote.culturas.find((item) => item.status.toLowerCase() === 'ativo') ??
        lote.culturas[0];
      if (!plantio)
        throw new ConflictException('Lote não possui plantio vinculado');

      if (dto.cultura_id !== undefined && dto.cultura_id !== plantio.cultura_id)
        throw new BadRequestException(
          'A cultura de um plantio existente não pode ser substituída; crie um novo ciclo de plantio',
        );
      if (
        dto.data_plantio !== undefined &&
        new Date(dto.data_plantio).getTime() !== plantio.data_plantio.getTime()
      )
        throw new BadRequestException(
          'A data de um plantio existente não pode ser substituída',
        );

      const propriedadeId = dto.propriedade_id ?? lote.propriedade_id;
      const nome = dto.nome?.trim() ?? lote.nome;
      const propriedade = await this.validarReferencias(tx, propriedadeId, plantio.cultura_id, scope);
      // Do not rewrite or block unrelated edits of legacy oversized records.
      if (dto.area !== undefined || dto.propriedade_id !== undefined) this.validarArea(dto.area ?? lote.area, propriedade.area_total);
      await this.garantirNomeDisponivel(tx, propriedadeId, nome, id);
      this.validarDatas(
        plantio.data_plantio.toISOString(),
        dto.previsao_colheita,
      );

      await tx.talhao.update({
        // Compare the previous identifier atomically: concurrent first assignments cannot overwrite one another.
        where: { id, AND: [propertyWhere(scope, 'lotes'), ...(codigo !== undefined ? [{ codigo: lote.codigo ?? null }] : [])] },
        data: {
          ...(codigo !== undefined ? { codigo } : {}),
          ...(dto.nome !== undefined ? { nome } : {}),
          ...(dto.propriedade_id !== undefined
            ? { propriedade_id: propriedadeId }
            : {}),
          ...(dto.area !== undefined ? { area: dto.area } : {}),
          ...(dto.poligono !== undefined ? { poligono: dto.poligono === null ? Prisma.DbNull : dto.poligono } : {}),
          ...(dto.situacao !== undefined ? { status: dto.situacao } : {}),
        },
      });
      if (dto.situacao !== undefined)
        await tx.talhao_Cultura.update({
          where: { id: plantio.id },
          data: { status: dto.situacao },
        });

      if (dto.previsao_colheita !== undefined) {
        const aberta = plantio.colheitas.find(
          (colheita) => colheita.data_realizada === null,
        );
        if (aberta)
          await tx.colheita.update({
            where: { id: aberta.id },
            data: { data_prevista: new Date(dto.previsao_colheita) },
          });
        else
          await tx.colheita.create({
            data: {
              talhao_cultura_id: plantio.id,
              data_prevista: new Date(dto.previsao_colheita),
              status: 'PLANEJADA',
            },
          });
      }
      return tx.talhao.findUnique({ where: { id, AND: [propertyWhere(scope, 'lotes')] }, include: loteInclude });
    }).catch((error: unknown) => this.tratarConflitoCodigo(error, codigo !== undefined));
  }

  private normalizarCodigo(value: string | undefined): string | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !value.trim()) throw new BadRequestException('codigo deve ser texto não vazio');
    return value.trim().toUpperCase();
  }

  private tratarConflitoCodigo(error: unknown, atribuicao = false): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      // P2002 includes PostgreSQL unique violations surfaced by Prisma, including concurrent inserts.
      if (error.code === 'P2002') throw new ConflictException('Código de integração já utilizado');
      if (atribuicao && error.code === 'P2025') throw new ConflictException('Talhão alterado concorrentemente; consulte o registro novamente');
    }
    throw error;
  }

  async remove(id: number, scope: PropertyScope = []) {
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) throw new BadRequestException('Identificador deve ser inteiro positivo válido');
    // UPDATE locks the talhao row, coordinating with the ingest policy's FOR SHARE.
    // No child is removed, inactivated or recreated; history remains intact.
    const lote = await this.prisma.talhao.findUnique({ where: { id, AND: [propertyWhere(scope, 'lotes')] }, include: loteInclude });
    if (!lote) throw new NotFoundException('Lote não encontrado');
    try {
      return await this.prisma.talhao.update({
        where: { id, AND: [propertyWhere(scope, 'lotes')] },
        data: { status: 'inativo' }, include: loteInclude,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') throw new NotFoundException('Lote não encontrado');
      throw error;
    }
  }

  private async validarReferencias(
    tx: Tx,
    propriedadeId: number,
    culturaId: number,
    scope: PropertyScope,
  ) {
    const [propriedade, cultura] = await Promise.all([
      tx.propriedade.findUnique({ where: { id: propriedadeId, ...(scope === null ? {} : { AND: [{ id: { in: scope } }] }) } }),
      tx.cultura.findUnique({ where: { id: culturaId }, select: { id: true } }),
    ]);
    if (!propriedade) throw new NotFoundException('Propriedade não encontrada');
    if (!cultura) throw new NotFoundException('Cultura não encontrada');
    return propriedade;
  }

  private validarArea(area: number, total: number) {
    if (!Number.isFinite(area) || area <= 0) throw new BadRequestException('area deve ser positiva e finita');
    if (!Number.isFinite(total) || total <= 0) throw new ConflictException('Área total da propriedade precisa ser revisada');
    if (area > total) throw new BadRequestException('area não pode exceder area_total da propriedade na mesma unidade');
  }

  private async garantirNomeDisponivel(
    tx: Tx,
    propriedadeId: number,
    nome: string,
    ignorarId?: number,
  ) {
    const existente = await tx.talhao.findFirst({
      where: {
        propriedade_id: propriedadeId,
        nome: { equals: nome.trim(), mode: 'insensitive' },
        ...(ignorarId ? { NOT: { id: ignorarId } } : {}),
      },
      select: { id: true },
    });
    if (existente)
      throw new ConflictException(
        'Já existe um lote com este nome na propriedade',
      );
  }

  private validarDatas(dataPlantio: string, previsao?: string) {
    if (previsao && new Date(previsao) < new Date(dataPlantio))
      throw new BadRequestException(
        'previsao_colheita deve ser posterior ou igual a data_plantio',
      );
  }
}
