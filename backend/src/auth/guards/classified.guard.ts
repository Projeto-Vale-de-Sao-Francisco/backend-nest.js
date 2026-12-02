import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';

@Injectable()
export class ClassifiedGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const user = context.switchToHttp().getRequest().user;
    if (user?.visitante === true) return true;
    const tipo = user?.tipo;
    if (!['ADMIN', 'PROPRIETARIO', 'PRODUTOR', 'AGRONOMO'].includes(tipo)) {
      throw new ForbiddenException('Usuário aguardando classificação');
    }
    return true;
  }
}
