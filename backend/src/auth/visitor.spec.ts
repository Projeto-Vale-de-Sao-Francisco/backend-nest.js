import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { UnauthorizedException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VisitorService } from './visitor.service.js';
import { VISITOR_AUDIENCE, VISITOR_EMAIL, visitorRouteAllowed } from './visitor-policy.js';
import { VisitorRateGuard } from './visitor-rate.guard.js';
import type { ExecutionContext } from '@nestjs/common';

describe('VisitorService e política restritiva', () => {
  const db = { usuario: { findUnique: vi.fn() } };
  let enabled = 'true';
  let service: VisitorService;
  const user = { id: 4, nome: 'Teste COMUM E7-A', email: VISITOR_EMAIL, tipo: 'COMUM', status: 'ATIVO', tokenVersion: 2 };
  beforeEach(() => {
    vi.restoreAllMocks(); enabled = 'true'; db.usuario.findUnique.mockReset().mockResolvedValue(user);
    service = new VisitorService({ get: () => enabled } as unknown as ConfigService, db as unknown as PrismaService, new JwtService({ secret: 'visitor-unit-test-only' }));
  });
  it('emite token temporário sem senha e sem selecionar hash', async () => {
    const result = await service.issue();
    const p = new JwtService({ secret: 'visitor-unit-test-only' }).verify(result.accessToken, { audience: VISITOR_AUDIENCE });
    expect(p).toMatchObject({ sub: 4, tipo: 'COMUM', visitante: true, tokenVersion: 2 });
    expect(p.exp - p.iat).toBe(900);
    expect(result).toMatchObject({ expiresIn: 900, somenteLeitura: true, propriedadesPermitidas: [3, 4, 5] });
    expect(db.usuario.findUnique.mock.calls[0][0].select).not.toHaveProperty('senha');
  });
  it.each(['false', '', undefined])('desativa emissão para configuração %s', async (value) => {
    enabled = value as string; await expect(service.issue()).rejects.toThrow('indisponível');
    expect(db.usuario.findUnique).not.toHaveBeenCalled();
  });
  it.each([null, { ...user, email: 'outra@example.com' }, { ...user, tipo: 'ADMIN' }, { ...user, status: 'INATIVO' }])('bloqueia identidade divergente: %j', async (value) => {
    db.usuario.findUnique.mockResolvedValue(value); await expect(service.issue()).rejects.toThrow('Conta visitante indisponível');
  });
  it('rejeita duração excessiva, audiência divergente e escopo de outra conta', () => {
    const payload = { sub: 4, email: VISITOR_EMAIL, tipo: 'COMUM' as const, tokenVersion: 0, visitante: true as const, aud: VISITOR_AUDIENCE, iat: 100, exp: 1000 };
    expect(() => service.validateClaims(payload)).not.toThrow();
    for (const change of [{ sub: 7 }, { aud: 'normal' }, { exp: 1001 }, { iat: undefined }, { exp: 100 }, { visitante: undefined }]) {
      expect(() => service.validateClaims({ ...payload, ...change })).toThrow(UnauthorizedException);
    }
  });
  it.each(['/thingspeak/enviar', '/thingspeak/salvar', '/propriedades/3/equipe', '/users', '/alerts', '/mercado/cotacao', '/mercado/fontes', '/mercado/serie', '/ia/qualidade-uva', '/rota-futura'])('nega GET não autorizado %s', (path) => {
    expect(visitorRouteAllowed('GET', path)).toBe(false);
  });
  it.each(['POST', 'PATCH', 'DELETE', 'PUT', 'HEAD'])('nega método %s inclusive em consulta permitida', (method) => {
    expect(visitorRouteAllowed(method, '/lotes')).toBe(false);
  });
  it('limita por peer, ignora X-Forwarded-For e libera após a janela', () => {
    let now = 1000; vi.spyOn(Date, 'now').mockImplementation(() => now);
    const response = { setHeader: vi.fn() };
    const guard = new VisitorRateGuard();
    const ctx = (ip: string) => ({ switchToHttp: () => ({ getRequest: () => ({ socket: { remoteAddress: 'proxy' }, headers: { 'x-forwarded-for': ip } }), getResponse: () => response }) }) as unknown as ExecutionContext;
    for (let i = 0; i < 10; i++) expect(guard.canActivate(ctx(String(i)))).toBe(true);
    expect(() => guard.canActivate(ctx('new-spoofed-ip'))).toThrow('Muitas solicitações');
    expect(response.setHeader).toHaveBeenCalledWith('Retry-After', '60');
    now += 60001; expect(guard.canActivate(ctx('proxy'))).toBe(true);
  });
  it('limita a soma global de peers', () => {
    const guard = new VisitorRateGuard();
    const ctx = (ip: string) => ({ switchToHttp: () => ({ getRequest: () => ({ socket: { remoteAddress: ip } }), getResponse: () => ({ setHeader: vi.fn() }) }) }) as unknown as ExecutionContext;
    for (let i = 0; i < 30; i++) expect(guard.canActivate(ctx('peer-'+i))).toBe(true);
    expect(() => guard.canActivate(ctx('peer-extra'))).toThrow('Muitas solicitações');
  });
});
