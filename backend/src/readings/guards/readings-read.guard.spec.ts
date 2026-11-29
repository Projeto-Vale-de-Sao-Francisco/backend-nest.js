import { ForbiddenException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { of } from 'rxjs';
import type { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import type { PropertyGuard } from '../../auth/guards/property.guard.js';
import { ReadingsReadGuard } from './readings-read.guard.js';

describe('ReadingsReadGuard', () => {
  let secret: string;
  let configured: string | undefined;
  let req: any;
  let context: ExecutionContext;
  let guard: ReadingsReadGuard;
  const config = { get: vi.fn() };
  const jwt = { canActivate: vi.fn() };
  const property = { canActivate: vi.fn() };

  beforeEach(() => {
    vi.resetAllMocks();
    secret = randomBytes(32).toString('hex');
    configured = secret;
    req = { method: 'GET', route: { path: '/readings' }, headers: {} };
    context = { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
    config.get.mockImplementation((key) => key === 'PIPELINE_API_KEY' ? configured : undefined);
    jwt.canActivate.mockImplementation(async () => { req.user = { id: 2, tipo: 'PROPRIETARIO' }; return true; });
    property.canActivate.mockImplementation(async () => { req.propertyScope = [10]; return true; });
    guard = new ReadingsReadGuard(config as unknown as ConfigService, jwt as unknown as JwtAuthGuard, property as unknown as PropertyGuard);
  });

  it('chave válida cria identidade técnica sem usuário ADMIN', async () => {
    req.headers['x-pipeline-key'] = secret;
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.pipelineIdentity).toEqual({ kind: 'pipeline', operation: 'readings:extract' });
    expect(req.user).toBeUndefined();
    expect(req.propertyScope).toBeNull();
    expect(config.get).toHaveBeenCalledWith('PIPELINE_API_KEY');
    expect(jwt.canActivate).not.toHaveBeenCalled();
    expect(property.canActivate).not.toHaveBeenCalled();
  });
  it.each([undefined, '', [], ['duplicate'], 'x', 'x'.repeat(200), 'ç'.repeat(20)])('credencial inválida/ausente %j retorna 401 sem erro de tamanho', async (value) => {
    req.headers['x-pipeline-key'] = value;
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    expect(req.pipelineIdentity).toBeUndefined();
    expect(req.propertyScope).toBeUndefined();
  });
  it.each([undefined, '', '   '])('configuração ausente/vazia desabilita chave, preservando JWT', async (value) => {
    configured = value;
    req.headers['x-pipeline-key'] = secret;
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    req.headers.authorization = 'Bearer token-de-teste';
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.propertyScope).toEqual([10]);
    expect(req.pipelineIdentity).toBeUndefined();
  });
  it('JWT mais chave válida mantém autorização contextual do usuário', async () => {
    req.headers = { authorization: 'Bearer token-de-teste', 'x-pipeline-key': secret };
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.propertyScope).toEqual([10]);
    expect(req.pipelineIdentity).toBeUndefined();
    expect(config.get).not.toHaveBeenCalled();
  });
  it('JWT válido não depende de uma chave de pipeline correta', async () => {
    req.headers = { authorization: 'Bearer token-de-teste', 'x-pipeline-key': randomBytes(8).toString('hex') };
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.propertyScope).toEqual([10]);
  });
  it('JWT inválido não é resgatado pela chave válida', async () => {
    req.headers = { authorization: 'Bearer invalido', 'x-pipeline-key': secret };
    jwt.canActivate.mockRejectedValue(new UnauthorizedException());
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    expect(property.canActivate).not.toHaveBeenCalled();
    expect(config.get).not.toHaveBeenCalled();
    expect(req.pipelineIdentity).toBeUndefined();
  });
  it('JWT sem permissão não é elevado pela chave', async () => {
    req.headers = { authorization: 'Bearer token-de-teste', 'x-pipeline-key': secret };
    property.canActivate.mockRejectedValue(new ForbiddenException());
    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
    expect(req.pipelineIdentity).toBeUndefined();
  });
  it('suporta resultado Observable do guard Passport sem ignorar sua execução', async () => {
    req.headers.authorization = 'Bearer token-de-teste';
    jwt.canActivate.mockReturnValue(of(true));
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(property.canActivate).toHaveBeenCalledOnce();
  });
  it('retorno false do JWT não concede autenticação', async () => {
    req.headers.authorization = 'Bearer token-de-teste';
    jwt.canActivate.mockResolvedValue(false);
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    expect(property.canActivate).not.toHaveBeenCalled();
  });
  it('não aceita segredo em query nem credenciais de dispositivo', async () => {
    req.query = { apiKey: secret, 'x-pipeline-key': secret, pipelineKey: secret };
    req.headers['x-api-key'] = secret;
    req.headers['x-device-token'] = secret;
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });
  it.each([
    ['POST', '/readings'], ['GET', '/readings/latest'], ['GET', '/readings/historico'],
    ['GET', '/devices'], ['GET', '/auth/me'], ['PATCH', '/readings'],
  ])('mesmo se reutilizado, não autentica %s %s', async (method, path) => {
    req.method = method;
    req.route.path = path;
    req.headers['x-pipeline-key'] = secret;
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });
  it('erros e logs não expõem credenciais', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const invalid = randomBytes(32).toString('hex');
    req.headers['x-pipeline-key'] = invalid;
    try {
      await guard.canActivate(context);
      expect.fail('Deveria rejeitar');
    } catch (error) {
      expect(error).toBeInstanceOf(UnauthorizedException);
      expect(String(error)).not.toContain(secret);
      expect(String(error)).not.toContain(invalid);
    } finally {
      expect(log).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
      expect(errorLog).not.toHaveBeenCalled();
      log.mockRestore(); warn.mockRestore(); errorLog.mockRestore();
    }
  });
});
