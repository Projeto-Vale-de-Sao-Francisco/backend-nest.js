import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';
import { isObservable, lastValueFrom } from 'rxjs';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { PropertyGuard } from '../../auth/guards/property.guard.js';
import type { PropertyScope } from '../../auth/authorization.service.js';

interface ReadingsRequest {
  method: string;
  route?: { path: string };
  headers: Record<string, string | string[] | undefined>;
  propertyScope?: PropertyScope;
  pipelineIdentity?: { kind: 'pipeline'; operation: 'readings:extract' };
}

@Injectable()
export class ReadingsReadGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly jwt: JwtAuthGuard,
    private readonly property: PropertyGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ReadingsRequest>();
    // Server-resolved route, not a URL/header supplied as an authorization claim.
    // Even accidental reuse of this guard must not enable the key on another route.
    if (request.method !== 'GET' || request.route?.path !== '/readings') {
      throw new UnauthorizedException('Autenticação técnica indisponível nesta rota');
    }

    // Never let a pipeline key elevate a JWT user or rescue an invalid/revoked JWT.
    // A request with Authorization always follows the existing authentication + scope.
    if (request.headers.authorization !== undefined) {
      const result = this.jwt.canActivate(context);
      const authenticated = isObservable(result) ? await lastValueFrom(result) : await result;
      if (!authenticated) throw new UnauthorizedException();
      return this.property.canActivate(context);
    }

    const expected = this.config.get<string>('PIPELINE_API_KEY');
    const provided = request.headers['x-pipeline-key'];
    if (typeof expected !== 'string' || !expected.trim() || typeof provided !== 'string' || !provided) {
      throw new UnauthorizedException('Credencial de leitura inválida ou ausente');
    }
    // Fixed-length digests allow constant-time comparison even for different key lengths.
    // Do not trim/normalize keys, inspect query strings, use DEVICE_API_KEY or log values.
    const digest = (key: string) => createHash('sha256').update(key, 'utf8').digest();
    if (!timingSafeEqual(digest(provided), digest(expected))) {
      throw new UnauthorizedException('Credencial de leitura inválida ou ausente');
    }

    request.pipelineIdentity = { kind: 'pipeline', operation: 'readings:extract' };
    // This is an endpoint-limited technical extraction scope, never a user ADMIN identity.
    request.propertyScope = null;
    return true;
  }
}
