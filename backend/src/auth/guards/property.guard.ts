import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthorizationService, type Operation, type PropertyScope, type Resource } from '../authorization.service.js';
import type { AuthenticatedUser } from '../auth.service.js';

export const PropertyAccess = (operation: Operation, resource: Resource) => SetMetadata('propertyAccess', { operation, resource });
export const AuthorizedScope = createParamDecorator((_data: unknown, context: ExecutionContext): PropertyScope => {
  const scope = context.switchToHttp().getRequest().propertyScope;
  if (scope === undefined) throw new ForbiddenException('Escopo não autorizado');
  return scope;
});

@Injectable()
export class PropertyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly authorization: AuthorizationService) {}

  async canActivate(context: ExecutionContext) {
    const access = this.reflector.getAllAndOverride<{ operation: Operation; resource: Resource }>('propertyAccess', [context.getHandler(), context.getClass()]);
    if (!access) throw new ForbiddenException('Operação não implementada');
    const request = context.switchToHttp().getRequest<{
      user: AuthenticatedUser; propertyScope?: PropertyScope;
      params: Record<string, string>; body?: Record<string, unknown>;
    }>();
    const scope = await this.authorization.scope(request.user, access.operation);
    request.propertyScope = scope;
    if (request.params.id !== undefined) await this.authorization.assertResource(scope, access.resource, request.params.id);
    const body = request.body ?? {};
    if (access.operation.endsWith(':editar')) {
      if (body.propriedade_id !== undefined || body.propriedadeId !== undefined) {
        const id = Number(body.propriedade_id ?? body.propriedadeId);
        if (!Number.isSafeInteger(id) || id < 1) throw new ForbiddenException('Propriedade inválida');
        this.authorization.assertProperty(scope, id);
      }
      if (body.talhaoId !== undefined) await this.authorization.assertResource(scope, 'lotes', body.talhaoId);
    }
    return true;
  }
}
