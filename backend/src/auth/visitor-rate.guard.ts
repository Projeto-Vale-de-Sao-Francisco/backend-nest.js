import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';

@Injectable()
export class VisitorRateGuard implements CanActivate {
  private readonly clients = new Map<string, { count: number; reset: number }>();
  private global = { count: 0, reset: 0 };

  canActivate(context: ExecutionContext): boolean {
    const now = Date.now();
    for (const [key, window] of this.clients) if (window.reset <= now) this.clients.delete(key);
    if (this.global.reset <= now) this.global = { count: 0, reset: now + 60000 };
    const request = context.switchToHttp().getRequest<Request>();
    // Transport peer only: never trust a client-supplied X-Forwarded-For header.
    const key = request.socket.remoteAddress ?? 'unknown';
    const window = this.clients.get(key) ?? { count: 0, reset: now + 60000 };
    if (window.count >= 10 || this.global.count >= 30 || (!this.clients.has(key) && this.clients.size >= 1024)) {
      context.switchToHttp().getResponse<Response>().setHeader('Retry-After', '60');
      throw new HttpException('Muitas solicitações de acesso visitante', HttpStatus.TOO_MANY_REQUESTS);
    }
    window.count++; this.global.count++; this.clients.set(key, window);
    return true;
  }
}
