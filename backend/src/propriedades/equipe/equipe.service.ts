import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '../../auth/authorization.service.js';
import type { AuthenticatedUser } from '../../auth/auth.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CreateEquipeDto, PAPEIS_EQUIPE } from './dto/create-equipe.dto.js';
import { UpdateEquipeDto } from './dto/update-equipe.dto.js';
import { assertOtherActiveOwner, lockOwnershipUsers } from './owner-protection.js';

const equipeSelect = {
  id: true, usuario_id: true, propriedade_id: true, papel_vinculo: true,
  data_vinculo: true, status: true,
  usuario: { select: { id: true, nome: true } },
} satisfies Prisma.Usuario_PropriedadeSelect;
const targetSelect = { id: true, nome: true, tipo: true, status: true } satisfies Prisma.UsuarioSelect;
type Link = Prisma.Usuario_PropriedadeGetPayload<{ select: typeof equipeSelect }>;

@Injectable()
export class EquipeService {
  constructor(private readonly prisma: PrismaService, private readonly authorization: AuthorizationService) {}

  async findAll(actor: AuthenticatedUser, propertyId: number) {
    this.validateId(propertyId);
    await this.authorization.assertTeamManager(actor, propertyId);
    const property = await this.prisma.propriedade.findUnique({ where: { id: propertyId }, select: { id: true } });
    if (!property) throw new NotFoundException('Propriedade não encontrada');
    return this.prisma.usuario_Propriedade.findMany({
      where: { propriedade_id: propertyId }, select: equipeSelect,
      orderBy: [{ usuario_id: 'asc' }],
    });
  }

  create(actor: AuthenticatedUser, propertyId: number, dto: CreateEquipeDto) {
    this.validateId(propertyId);
    this.validateId(dto.usuario_id);
    this.validateRole(dto.papel_vinculo);
    return this.mutate(actor, propertyId, dto.usuario_id, async (tx, currentActor) => {
      this.assertAssignable(currentActor, dto.papel_vinculo);
      const target = await this.target(tx, dto.usuario_id);
      this.assertTarget(currentActor, target.tipo);
      this.assertOperational(target);
      const existing = await tx.usuario_Propriedade.findUnique({
        where: { usuario_id_propriedade_id: { usuario_id: dto.usuario_id, propriedade_id: propertyId } },
        select: { id: true },
      });
      if (existing) throw new ConflictException('Vínculo já cadastrado; use PATCH para alterar ou reativar');
      const result = await tx.usuario_Propriedade.create({
        data: { usuario_id: target.id, propriedade_id: propertyId, papel_vinculo: dto.papel_vinculo, status: 'ativo', data_vinculo: new Date() },
        select: equipeSelect,
      });
      await this.audit(tx, currentActor.id, 'VINCULO_CRIADO', null, result);
      return result;
    });
  }

  update(actor: AuthenticatedUser, propertyId: number, userId: number, dto: UpdateEquipeDto) {
    this.validateId(propertyId);
    this.validateId(userId);
    if (dto.papel_vinculo !== undefined) this.validateRole(dto.papel_vinculo);
    if (dto.status !== undefined && !['ativo', 'inativo'].includes(dto.status)) throw new BadRequestException('Status de vínculo inválido');
    if (dto.papel_vinculo === undefined && dto.status === undefined) throw new BadRequestException('Informe papel_vinculo ou status');
    return this.mutate(actor, propertyId, userId, (tx, currentActor) => this.change(tx, currentActor, propertyId, userId, dto));
  }

  remove(actor: AuthenticatedUser, propertyId: number, userId: number) {
    this.validateId(propertyId);
    this.validateId(userId);
    return this.mutate(actor, propertyId, userId, (tx, currentActor) => this.change(tx, currentActor, propertyId, userId, { status: 'inativo' }));
  }

  private async mutate<T>(actor: AuthenticatedUser, propertyId: number, userId: number, work: (tx: Prisma.TransactionClient, actor: AuthenticatedUser) => Promise<T>) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockOwnershipUsers(tx, [actor.id, userId]);
        // Serialize membership changes for this property; prevent concurrent last-owner removal.
        // Parameterized SQL, using the existing row: no schema changes or migrations.
        const properties = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM "Propriedade" WHERE id = ${propertyId} FOR UPDATE`;
        const currentActor = await tx.usuario.findUnique({ where: { id: actor.id }, select: targetSelect });
        if (!currentActor || currentActor.status !== 'ATIVO') throw new ForbiddenException('Conta sem acesso ativo');
        const authenticatedActor: AuthenticatedUser = { ...actor, tipo: currentActor.tipo };
        await this.authorization.assertTeamManager(authenticatedActor, propertyId, tx);
        if (!properties.length) throw new NotFoundException('Propriedade não encontrada');
        return work(tx, authenticatedActor);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') throw new ConflictException('Vínculo já cadastrado');
        if (error.code === 'P2025') throw new NotFoundException('Vínculo não encontrado nesta propriedade');
        if (error.code === 'P2003') throw new BadRequestException('Referência de usuário ou propriedade inválida');
      }
      throw error;
    }
  }

  private async change(tx: Prisma.TransactionClient, actor: AuthenticatedUser, propertyId: number, userId: number, dto: UpdateEquipeDto) {
    const target = await this.target(tx, userId);
    const before = await tx.usuario_Propriedade.findUnique({
      where: { usuario_id_propriedade_id: { usuario_id: userId, propriedade_id: propertyId } }, select: equipeSelect,
    });
    if (!before) throw new NotFoundException('Vínculo não encontrado nesta propriedade');
    this.assertTarget(actor, target.tipo);
    if (actor.tipo !== 'ADMIN' && before.papel_vinculo === 'PROPRIETARIO') {
      throw new ForbiddenException('Somente ADMIN pode alterar vínculo de proprietário');
    }
    const role = dto.papel_vinculo ?? before.papel_vinculo;
    const status = dto.status ?? before.status.toLowerCase();
    this.validateRole(role);
    this.assertAssignable(actor, role);
    if (status === 'ativo') this.assertOperational(target);
    if (before.papel_vinculo === 'PROPRIETARIO' && before.status.toLowerCase() === 'ativo' && (role !== 'PROPRIETARIO' || status !== 'ativo')) {
      await assertOtherActiveOwner(tx, propertyId, userId);
    }
    if (role === before.papel_vinculo && status === before.status.toLowerCase()) return before;
    const after = await tx.usuario_Propriedade.update({
      where: { usuario_id_propriedade_id: { usuario_id: userId, propriedade_id: propertyId } },
      data: { papel_vinculo: role, status }, select: equipeSelect,
    });
    const action = status === 'inativo' ? 'VINCULO_INATIVADO' : before.status.toLowerCase() === 'inativo' ? 'VINCULO_REATIVADO' : 'VINCULO_ALTERADO';
    await this.audit(tx, actor.id, action, before, after);
    return after;
  }

  private async target(tx: Prisma.TransactionClient, userId: number) {
    const user = await tx.usuario.findUnique({ where: { id: userId }, select: targetSelect });
    if (!user) throw new NotFoundException('Usuário não encontrado');
    return user;
  }

  private assertTarget(actor: AuthenticatedUser, targetRole: string) {
    if (actor.tipo !== 'ADMIN' && targetRole === 'ADMIN') throw new ForbiddenException('Somente ADMIN pode gerenciar vínculo de administrador');
  }

  private assertOperational(target: { tipo: string; status: string }) {
    if (target.tipo === 'COMUM') throw new ConflictException('ADMIN deve classificar o usuário COMUM antes de ativar seu vínculo');
    if (target.status !== 'ATIVO') throw new ConflictException('Usuário deve estar ativo para receber acesso');
  }

  private assertAssignable(actor: AuthenticatedUser, role: string) {
    if (actor.tipo !== 'ADMIN' && !['PRODUTOR', 'AGRONOMO'].includes(role)) throw new ForbiddenException('Proprietário pode atribuir somente PRODUTOR ou AGRONOMO');
  }

  private validateRole(role: string) {
    if (!(PAPEIS_EQUIPE as readonly string[]).includes(role)) throw new BadRequestException('Papel de vínculo inválido');
  }

  private validateId(id: number) {
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) throw new BadRequestException('Identificador deve ser inteiro positivo válido');
  }

  private snapshot(link: Link): Prisma.InputJsonObject {
    return { id: link.id, usuario_id: link.usuario_id, propriedade_id: link.propriedade_id, papel_vinculo: link.papel_vinculo, status: link.status, data_vinculo: link.data_vinculo.toISOString() };
  }

  private audit(tx: Prisma.TransactionClient, actorId: number, action: string, before: Link | null, after: Link) {
    return tx.audit_Log.create({
      data: {
        usuario_id: actorId, acao: action, recurso: 'Usuario_Propriedade', recurso_id: String(after.id),
        dados_antes: before ? this.snapshot(before) : Prisma.JsonNull, dados_depois: this.snapshot(after),
      },
      select: { id: true },
    });
  }
}
