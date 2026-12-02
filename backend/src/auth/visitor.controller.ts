import { BadRequestException, Body, Controller, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { VisitorService } from './visitor.service.js';
import { VisitorRateGuard } from './visitor-rate.guard.js';

@Controller('auth')
export class VisitorController {
  constructor(private readonly visitor: VisitorService) {}

  @Post('visitante')
  @HttpCode(200)
  @UseGuards(VisitorRateGuard)
  issue(@Body() body: unknown, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    if (body !== undefined && body !== null && (typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length)) {
      throw new BadRequestException('Não envie credenciais ou parâmetros de escopo');
    }
    return this.visitor.issue();
  }
}
