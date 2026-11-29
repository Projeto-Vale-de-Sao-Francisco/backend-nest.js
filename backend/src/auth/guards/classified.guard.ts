import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';

@Injectable()
export class ClassifiedGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const tipo = context.switchToHttp().getRequest().user?.tipo;
    if (!['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO'].includes(tipo)) {
      throw new ForbiddenException('Usuário aguardando classificação');
    }
    return true;
  }
}
