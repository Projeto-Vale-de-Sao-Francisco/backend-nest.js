import { PropertyAccess, PropertyGuard, AuthorizedScope } from '../auth/guards/property.guard.js';
import type { PropertyScope } from '../auth/authorization.service.js';
import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { DashboardService } from './dashboard.service.js';
import { IndicadoresFiltrosDto } from './dto/indicadores-filtros.dto.js';
import {
  DashboardFiltrosDto,
  HistoricoFiltrosDto,
} from './dto/dashboard-filtros.dto.js';

@Controller('dashboard')
@UseGuards(JwtAuthGuard, PropertyGuard)
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('indicadores')
  @PropertyAccess('dashboard:consultar', 'dashboard')
  indicadores(@AuthorizedScope() scope: PropertyScope, @Query() dto: IndicadoresFiltrosDto) {
    return this.dashboard.indicadores(dto, scope);
  }

  @Get('resumo')
  @PropertyAccess('dashboard:consultar', 'dashboard')
  resumo(@AuthorizedScope() scope: PropertyScope, @Query() dto: DashboardFiltrosDto) {
    return this.dashboard.resumo(dto, scope);
  }

  @Get('historico')
  @PropertyAccess('dashboard:consultar', 'dashboard')
  historico(@AuthorizedScope() scope: PropertyScope, @Query() dto: HistoricoFiltrosDto) {
    return this.dashboard.historico(dto, scope);
  }
}
