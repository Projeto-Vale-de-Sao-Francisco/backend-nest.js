import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ClassifiedGuard } from '../auth/guards/classified.guard.js';
import {
  MercadoAnalyticsFiltersDto,
  MercadoAnalyticsModeloDto,
  MercadoAnalyticsPrevisaoDto,
  MercadoAnalyticsSerieDto,
} from './dto/analytics-mercado.dto.js';
import { MercadoAnalyticsService } from './mercado-analytics.service.js';

@Controller('mercado')
@UseGuards(JwtAuthGuard, ClassifiedGuard)
export class MercadoAnalyticsController {
  constructor(private readonly analytics: MercadoAnalyticsService) {}

  @Get('analytics/serie')
  serie(@Query() query: MercadoAnalyticsSerieDto) {
    return this.analytics.serie(query);
  }

  @Get('referencias')
  referencias(@Query() query: MercadoAnalyticsFiltersDto) {
    return this.analytics.referencias(query);
  }

  @Get('previsao')
  previsao(@Query() query: MercadoAnalyticsPrevisaoDto) {
    return this.analytics.previsao(query);
  }

  @Get('modelo')
  modelo(@Query() query: MercadoAnalyticsModeloDto) {
    return this.analytics.modelo(query);
  }
}
