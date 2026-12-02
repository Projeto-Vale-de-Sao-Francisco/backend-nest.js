import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import type { JwtPayload } from './auth.service.js';
import { VisitorService } from './visitor.service.js';
import { VISITOR_AUDIENCE, visitorRouteAllowed } from './visitor-policy.js';

@Injectable()
export class VisitorBoundaryGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly visitor: VisitorService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const token = /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (!token) return true;
    const decoded = this.jwt.decode<JwtPayload & { aud?: unknown }>(token);
    if (!decoded || (decoded.visitante !== true && decoded.aud !== VISITOR_AUDIENCE)) return true;
    let verified: JwtPayload;
    try { verified = await this.jwt.verifyAsync<JwtPayload>(token, { audience: VISITOR_AUDIENCE, algorithms: ['HS256'] }); }
    catch { throw new UnauthorizedException('Token visitante inválido ou expirado'); }
    this.visitor.validateClaims(verified);
    if (!visitorRouteAllowed(request.method, request.path)) throw new ForbiddenException('Visitante possui acesso somente às consultas demonstrativas');
    return true;
  }
}
