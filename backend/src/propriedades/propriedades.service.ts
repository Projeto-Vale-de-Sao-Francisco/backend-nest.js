import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '../auth/authorization.service.js';
import type { AuthenticatedUser } from '../auth/auth.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreatePropriedadeDto } from './dto/create-propriedade.dto.js';
import { ListPropriedadesDto } from './dto/list-propriedades.dto.js';
import { UpdatePropriedadeDto } from './dto/update-propriedade.dto.js';

const propriedadeSelect = {
  id: true, empresa_id: true, nome: true, municipio: true, estado: true,
  latitude: true, longitude: true, area_total: true, status: true,
  empresa: { select: { id: true, razao_social: true, nome_fantasia: true } },
} satisfies Prisma.PropriedadeSelect;

@Injectable()
export class PropriedadesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
  ) {}

  async findAll(user: AuthenticatedUser, filters: ListPropriedadesDto = {}) {
    if (filters.empresa_id !== undefined) this.validateId(filters.empresa_id);
    return this.prisma.propriedade.findMany({
      where: { AND: [await this.scope(user), filters.empresa_id === undefined ? {} : { empresa_id: filters.empresa_id }] },
      select: propriedadeSelect,
      orderBy: [{ nome: 'asc' }, { id: 'asc' }],
    });
  }

  async findOne(user: AuthenticatedUser, id: number) {
    this.validateId(id);
    const propriedade = await this.prisma.propriedade.findFirst({
      where: { AND: [{ id }, await this.scope(user)] },
      select: propriedadeSelect,
    });
    if (!propriedade) throw new NotFoundException('Propriedade não encontrada');
    return propriedade;
  }

  async create(user: AuthenticatedUser, dto: CreatePropriedadeDto) {
    if (user.tipo !== 'ADMIN') throw new ForbiddenException('Somente administradores podem cadastrar propriedades');
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.validateEmpresa(tx, dto.empresa_id);
        return tx.propriedade.create({
          data: {
            ...this.data(dto), empresa_id: dto.empresa_id, nome: dto.nome,
            municipio: dto.municipio, estado: dto.estado, area_total: dto.area_total, status: dto.status,
          },
          select: propriedadeSelect,
        });
      });
    } catch (error) {
      this.handleError(error);
    }
  }

  async update(user: AuthenticatedUser, id: number, dto: UpdatePropriedadeDto) {
    this.validateId(id);
    const scope = await this.scope(user, true);
    // Even a valid owner may not reassign the company's relationship.
    if (user.tipo !== 'ADMIN' && dto.empresa_id !== undefined) {
      throw new ForbiddenException('Somente administradores podem alterar empresa_id');
    }
    const data = this.data(dto);
    if (!Object.keys(data).length) throw new BadRequestException('Informe ao menos um campo para edição');
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (dto.empresa_id !== undefined) await this.validateEmpresa(tx, dto.empresa_id);
        // Ownership remains part of the write predicate, not only a preliminary check.
        return tx.propriedade.update({ where: { id, AND: [scope] }, data, select: propriedadeSelect });
      });
    } catch (error) {
      this.handleError(error);
    }
  }

  private async scope(user: AuthenticatedUser, write = false): Promise<Prisma.PropriedadeWhereInput> {
    if (user.tipo === 'ADMIN') return {};
    const links = await this.authorization.memberships(user);
    const ids = links.filter((link) => write
      ? link.papel_vinculo === 'PROPRIETARIO'
      : (user.visitante === true && link.papel_vinculo === 'VISITANTE') || this.authorization.permissions(link.papel_vinculo).length > 0,
    ).map((link) => link.propriedade_id);
    if (write && !ids.length) throw new ForbiddenException('Sem vínculo ativo de proprietário');
    return {
      id: { in: [...new Set(ids)] },
      ...(write ? {
        usuarios: { some: {
          usuario_id: user.id, papel_vinculo: 'PROPRIETARIO',
          status: { equals: 'ativo', mode: 'insensitive' },
        } },
      } : {}),
    };
  }

  private async validateEmpresa(tx: Prisma.TransactionClient, id: number) {
    this.validateId(id);
    const empresa = await tx.empresa.findUnique({ where: { id }, select: { id: true } });
    if (!empresa) throw new NotFoundException('Empresa não encontrada');
  }

  private validateId(id: number) {
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) throw new BadRequestException('Identificador deve ser inteiro positivo válido');
  }

  private data(dto: UpdatePropriedadeDto) {
    return {
      ...(dto.empresa_id !== undefined ? { empresa_id: dto.empresa_id } : {}),
      ...(dto.nome !== undefined ? { nome: dto.nome } : {}),
      ...(dto.municipio !== undefined ? { municipio: dto.municipio } : {}),
      ...(dto.estado !== undefined ? { estado: dto.estado } : {}),
      ...(dto.latitude !== undefined ? { latitude: dto.latitude } : {}),
      ...(dto.longitude !== undefined ? { longitude: dto.longitude } : {}),
      ...(dto.area_total !== undefined ? { area_total: dto.area_total } : {}),
      ...(dto.status !== undefined ? { status: dto.status } : {}),
    };
  }

  private handleError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2025') throw new NotFoundException('Propriedade não encontrada');
      if (error.code === 'P2003') throw new BadRequestException('Referência de empresa inválida');
    }
    throw error;
  }
}
