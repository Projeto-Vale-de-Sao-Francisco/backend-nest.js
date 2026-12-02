import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service.js';
import type { JwtPayload } from './auth.service.js';
import { VISITOR_AUDIENCE, VISITOR_EMAIL, VISITOR_ID, VISITOR_PROPERTIES, VISITOR_TTL_SECONDS } from './visitor-policy.js';

@Injectable()
export class VisitorService {
  constructor(private readonly config: ConfigService, private readonly prisma: PrismaService, private readonly jwt: JwtService) {}

  assertEnabled(): void {
    if (this.config.get<string>('VISITOR_ACCESS_ENABLED') !== 'true') {
      throw new ServiceUnavailableException('Acesso visitante indisponível');
    }
  }

  async issue() {
    this.assertEnabled();
    const user = await this.prisma.usuario.findUnique({
      where: { id: VISITOR_ID },
      select: { id: true, nome: true, email: true, tipo: true, status: true, tokenVersion: true },
    });
    if (!user || user.email !== VISITOR_EMAIL || user.tipo !== 'COMUM' || user.status !== 'ATIVO') {
      throw new ServiceUnavailableException('Conta visitante indisponível');
    }
    const payload: JwtPayload = { sub: user.id, email: user.email, tipo: user.tipo, tokenVersion: user.tokenVersion, visitante: true };
    const accessToken = await this.jwt.signAsync(payload, { audience: VISITOR_AUDIENCE, expiresIn: VISITOR_TTL_SECONDS });
    return {
      accessToken, tokenType: 'Bearer', expiresIn: VISITOR_TTL_SECONDS,
      user: { id: user.id, nome: 'Visitante SIVALE', email: user.email, tipo: user.tipo, visitante: true },
      somenteLeitura: true, propriedadesPermitidas: [...VISITOR_PROPERTIES],
    };
  }

  validateClaims(payload: JwtPayload & { aud?: unknown; exp?: number; iat?: number }): void {
    this.assertEnabled();
    if (payload.sub !== VISITOR_ID || payload.tipo !== 'COMUM' || payload.email !== VISITOR_EMAIL ||
      payload.visitante !== true || payload.aud !== VISITOR_AUDIENCE ||
      !Number.isInteger(payload.exp) || !Number.isInteger(payload.iat) ||
      payload.exp! - payload.iat! > VISITOR_TTL_SECONDS || payload.exp! <= payload.iat!) {
      throw new UnauthorizedException('Token visitante inválido');
    }
  }
}
