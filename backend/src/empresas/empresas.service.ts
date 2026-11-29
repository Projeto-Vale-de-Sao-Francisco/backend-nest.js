import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '../auth/authorization.service.js';
import type { AuthenticatedUser } from '../auth/auth.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateEmpresaDto } from './dto/create-empresa.dto.js';
import { UpdateEmpresaDto } from './dto/update-empresa.dto.js';

const empresaSelect = {
  id: true,
  razao_social: true,
  nome_fantasia: true,
  cpf_cnpj: true,
  telefone: true,
  email: true,
  tipo: true,
  status: true,
} satisfies Prisma.EmpresaSelect;

@Injectable()
export class EmpresasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
  ) {}

  async findAll(user: AuthenticatedUser) {
    return this.prisma.empresa.findMany({
      where: await this.readScope(user),
      select: empresaSelect,
      orderBy: [{ razao_social: 'asc' }, { id: 'asc' }],
    });
  }

  async findOne(user: AuthenticatedUser, id: number) {
    this.validateId(id);
    const empresa = await this.prisma.empresa.findFirst({
      where: { AND: [{ id }, await this.readScope(user)] },
      select: empresaSelect,
    });
    // Same result for missing and out-of-scope records; do not reveal existence.
    if (!empresa) throw new NotFoundException('Empresa não encontrada');
    return empresa;
  }

  async create(user: AuthenticatedUser, dto: CreateEmpresaDto) {
    this.assertAdmin(user);
    try {
      return await this.prisma.empresa.create({
        data: {
          ...this.data(dto),
          razao_social: dto.razao_social,
          cpf_cnpj: dto.cpf_cnpj,
          tipo: dto.tipo,
          status: dto.status,
        },
        select: empresaSelect,
      });
    } catch (error) {
      this.handleError(error);
    }
  }

  async update(user: AuthenticatedUser, id: number, dto: UpdateEmpresaDto) {
    this.assertAdmin(user);
    this.validateId(id);
    const data = this.data(dto);
    if (!Object.keys(data).length) throw new BadRequestException('Informe ao menos um campo para edição');
    try {
      return await this.prisma.empresa.update({ where: { id }, data, select: empresaSelect });
    } catch (error) {
      this.handleError(error);
    }
  }

  private async readScope(user: AuthenticatedUser): Promise<Prisma.EmpresaWhereInput> {
    if (user.tipo === 'ADMIN') return {};
    // Reuse the central active-membership query and recognized contextual roles.
    // Empty membership sets (including COMUM) produce an empty result, never global access.
    const links = await this.authorization.memberships(user);
    const propertyIds = links
      .filter((link) => this.authorization.permissions(link.papel_vinculo).length > 0)
      .map((link) => link.propriedade_id);
    return { propriedades: { some: { id: { in: [...new Set(propertyIds)] } } } };
  }

  private assertAdmin(user: AuthenticatedUser) {
    if (user.tipo !== 'ADMIN') throw new ForbiddenException('Somente administradores podem cadastrar ou editar empresas');
  }

  private validateId(id: number) {
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) throw new BadRequestException('id deve ser inteiro positivo válido');
  }

  private data(dto: UpdateEmpresaDto) {
    // Never pass nested writes, IDs or client supplied relationships to Prisma.
    return {
      ...(dto.razao_social !== undefined ? { razao_social: dto.razao_social } : {}),
      ...(dto.nome_fantasia !== undefined ? { nome_fantasia: dto.nome_fantasia } : {}),
      ...(dto.cpf_cnpj !== undefined ? { cpf_cnpj: dto.cpf_cnpj } : {}),
      ...(dto.telefone !== undefined ? { telefone: dto.telefone } : {}),
      ...(dto.email !== undefined ? { email: dto.email } : {}),
      ...(dto.tipo !== undefined ? { tipo: dto.tipo } : {}),
      ...(dto.status !== undefined ? { status: dto.status } : {}),
    };
  }

  private handleError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') throw new ConflictException('CPF/CNPJ já cadastrado');
      if (error.code === 'P2025') throw new NotFoundException('Empresa não encontrada');
    }
    throw error;
  }
}
