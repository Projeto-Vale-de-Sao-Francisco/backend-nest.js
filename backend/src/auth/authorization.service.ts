import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from './auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { VISITOR_PROPERTIES } from './visitor-policy.js';

export const OPERATIONS = [
  'lotes:consultar', 'lotes:editar', 'devices:consultar', 'devices:editar',
  'readings:consultar', 'alerts:consultar', 'alerts:visualizar', 'alerts:resolver',
  'dashboard:consultar', 'predicoes:consultar',
] as const;
export type Operation = (typeof OPERATIONS)[number];
// Global form-based inference, with no property or persisted-resource access.
export const GLOBAL_OPERATIONS = ['ia:qualidade-uva'] as const;
export type PropertyRole = 'PROPRIETARIO' | 'PRODUTOR' | 'AGRONOMO';
// null is an explicitly authorized global scope (ADMIN, or route-limited technical extraction).
// Empty/missing scopes never grant global access; they must never be replaced with null by default.
export type PropertyScope = number[] | null;
export type Resource = 'lotes' | 'devices' | 'readings' | 'alerts' | 'dashboard';
const READ = OPERATIONS.filter((op) => op.endsWith(':consultar'));
const VISITOR_READ: readonly Operation[] = READ.filter((op) => op !== 'alerts:consultar');
const POLICY: Record<PropertyRole, readonly Operation[]> = {
  PROPRIETARIO: OPERATIONS,
  PRODUTOR: [...READ, 'lotes:editar', 'alerts:visualizar'],
  AGRONOMO: [...READ, 'alerts:visualizar', 'alerts:resolver'],
};

@Injectable()
export class AuthorizationService {
  constructor(private readonly prisma: PrismaService) {}

  assertGlobalOperation(user: AuthenticatedUser, operation: string): void {
    if (user.visitante) throw new ForbiddenException('Visitante possui acesso somente de leitura');
    if (!(GLOBAL_OPERATIONS as readonly string[]).includes(operation) || !['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO'].includes(user.tipo)) {
      throw new ForbiddenException('Operação global não autorizada');
    }
  }

  permissions(role: string): readonly Operation[] {
    return Object.hasOwn(POLICY, role) ? POLICY[role as PropertyRole] : [];
  }

  async assertTeamManager(
    user: AuthenticatedUser,
    propertyId: number,
    client: Pick<Prisma.TransactionClient, 'usuario_Propriedade'> = this.prisma,
  ): Promise<void> {
    if (user.visitante) throw new ForbiddenException('Visitante não pode gerenciar equipe');
    if (user.tipo === 'ADMIN') return;
    if (!['PROPRIETARIO', 'PRODUTOR', 'AGRONOMO'].includes(user.tipo)) {
      throw new ForbiddenException('Sem permissão para gerenciar equipe');
    }
    // Resolve the current contextual role, including inside the mutation transaction.
    const owner = await client.usuario_Propriedade.findFirst({
      where: {
        usuario_id: user.id, propriedade_id: propertyId, papel_vinculo: 'PROPRIETARIO',
        status: { equals: 'ativo', mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (!owner) throw new ForbiddenException('Sem vínculo ativo de proprietário para gerenciar equipe');
  }

  async memberships(user: AuthenticatedUser) {
    if (user.visitante) {
      const properties = await this.prisma.propriedade.findMany({
        where: { id: { in: [...VISITOR_PROPERTIES] } }, select: { id: true, nome: true },
      });
      return properties.map((propriedade) => ({ propriedade_id: propriedade.id, papel_vinculo: 'VISITANTE', propriedade }));
    }
    if (user.tipo === 'COMUM') return [];
    return this.prisma.usuario_Propriedade.findMany({
      where: { usuario_id: user.id, status: { equals: 'ativo', mode: 'insensitive' } },
      select: { propriedade_id: true, papel_vinculo: true, propriedade: { select: { id: true, nome: true } } },
    });
  }

  async scope(user: AuthenticatedUser, operation: string): Promise<PropertyScope> {
    if (!(OPERATIONS as readonly string[]).includes(operation)) throw new ForbiddenException('Operação não implementada');
    if (user.visitante) {
      if (!VISITOR_READ.includes(operation as Operation)) throw new ForbiddenException('Visitante possui acesso somente de leitura');
      return [...VISITOR_PROPERTIES];
    }
    if (user.tipo === 'ADMIN') return null;
    if (user.tipo === 'COMUM') throw new ForbiddenException('Usuário aguardando classificação');
    const ids = (await this.memberships(user))
      .filter((link) => this.permissions(link.papel_vinculo).includes(operation as Operation))
      .map((link) => link.propriedade_id);
    if (!ids.length) throw new ForbiddenException('Sem vínculo ativo com permissão para esta operação');
    return [...new Set(ids)];
  }

  async profile(user: AuthenticatedUser) {
    const links = await this.memberships(user);
    if (user.visitante) return {
      ...user, nome: 'Visitante SIVALE', acessoGlobal: false, somenteLeitura: true,
      propriedades: links.map((link) => ({ ...link.propriedade, papel: 'VISITANTE', permissoes: VISITOR_READ })),
      permissoesGlobais: ['culturas:consultar', 'mercado:consultar', 'predicoes:consultar'],
    };
    return {
      ...user,
      acessoGlobal: user.tipo === 'ADMIN',
      propriedades: links.filter((link) => this.permissions(link.papel_vinculo).length).map((link) => ({
        ...link.propriedade, papel: link.papel_vinculo,
        permissoes: this.permissions(link.papel_vinculo),
      })),
      permissoesGlobais: user.tipo === 'ADMIN'
        ? [...OPERATIONS, ...GLOBAL_OPERATIONS, 'users:administrar', 'culturas:editar', 'mercado:editar', 'mercado:forcar', 'thingspeak:administrar']
        : user.tipo === 'COMUM' ? [] : ['culturas:consultar', 'mercado:consultar', 'mercado:atualizar', 'predicoes:consultar', ...GLOBAL_OPERATIONS],
    };
  }

  assertProperty(scope: PropertyScope, id: number) {
    if (scope !== null && !scope.includes(id)) throw new ForbiddenException('Acesso à propriedade negado');
  }

  async assertResource(scope: PropertyScope, resource: Resource | 'sensor' | 'colheita', rawId: unknown) {
    const id = Number(rawId);
    if (!Number.isSafeInteger(id) || id < 1) throw new BadRequestException('Identificador deve ser inteiro positivo');
    if (scope === null) return;
    // Resolve ownership from persisted relations, never from a client supplied property id.
    let propertyId: number | undefined;
    if (resource === 'lotes') propertyId = (await this.prisma.talhao.findUnique({ where: { id }, select: { propriedade_id: true } }))?.propriedade_id;
    if (resource === 'devices') propertyId = (await this.prisma.dispositivo.findUnique({ where: { id }, select: { talhao: { select: { propriedade_id: true } } } }))?.talhao.propriedade_id;
    if (resource === 'sensor') propertyId = (await this.prisma.sensor.findUnique({ where: { id }, select: { dispositivo: { select: { talhao: { select: { propriedade_id: true } } } } } }))?.dispositivo.talhao.propriedade_id;
    if (resource === 'alerts') propertyId = (await this.prisma.alerta.findUnique({ where: { id }, select: { medicao: { select: { sensor: { select: { dispositivo: { select: { talhao: { select: { propriedade_id: true } } } } } } } } } }))?.medicao.sensor.dispositivo.talhao.propriedade_id;
    if (resource === 'colheita') propertyId = (await this.prisma.colheita.findUnique({ where: { id }, select: { talhao_cultura: { select: { talhao: { select: { propriedade_id: true } } } } } }))?.talhao_cultura.talhao.propriedade_id;
    if (propertyId === undefined) throw new NotFoundException('Recurso não encontrado');
    this.assertProperty(scope, propertyId);
  }
}

// Used inside database queries, before pagination, aggregates and includes.
export function propertyWhere(scope: PropertyScope | undefined, resource: 'lotes'): Prisma.TalhaoWhereInput;
export function propertyWhere(scope: PropertyScope | undefined, resource: 'devices'): Prisma.DispositivoWhereInput;
export function propertyWhere(scope: PropertyScope | undefined, resource: 'readings'): Prisma.MedicaoWhereInput;
export function propertyWhere(scope: PropertyScope | undefined, resource: 'alerts'): Prisma.AlertaWhereInput;
export function propertyWhere(scope: PropertyScope | undefined, resource: 'dashboard'): Prisma.SensorWhereInput;
export function propertyWhere(scope: PropertyScope = [], resource: Resource): object {
  if (scope === null) return {};
  const talhao = { propriedade_id: { in: scope } };
  switch (resource) {
    case 'lotes': return talhao;
    case 'devices': return { talhao };
    case 'readings': return { sensor: { dispositivo: { talhao } } };
    case 'alerts': return { medicao: { sensor: { dispositivo: { talhao } } } };
    case 'dashboard': return { dispositivo: { talhao } }; // Sensor queries
  }
}
