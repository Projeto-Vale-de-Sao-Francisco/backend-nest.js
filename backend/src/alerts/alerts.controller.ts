import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PropertyAccess, PropertyGuard, AuthorizedScope } from '../auth/guards/property.guard.js';
import type { PropertyScope } from '../auth/authorization.service.js';
import {
  Controller,
  UseGuards,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Query,
} from '@nestjs/common';
import {
  optionalPositiveInt,
  optionalBoolean,
  optionalStatus,
} from '../common/query-validation.js';
import { AlertsService } from './alerts.service.js';

@Controller('alerts')
@UseGuards(JwtAuthGuard, PropertyGuard)
export class AlertsController {
  constructor(private readonly alertsService: AlertsService) {}

  /**
   * Requisito 9.2: Listar alertas com mensagem legível e filtros opcionais.
   */
  @Get()
  @PropertyAccess('alerts:consultar', 'alerts')
  findAll(@AuthorizedScope() scope: PropertyScope, 
    @Query('status') status?: string,
    @Query('visualizado') visualizado?: string,
    @Query('talhaoId') talhaoId?: string,
  ) {
    return this.alertsService.findAll({
      status: optionalStatus(status, ['ativo', 'resolvido']),
      visualizado: optionalBoolean(visualizado, 'visualizado'),
      talhaoId: optionalPositiveInt(talhaoId, 'talhaoId'),
    }, scope);
  }

  /**
   * Requisito 9.3: Destacar alertas ativos no dashboard.
   */
  @Get('active')
  @PropertyAccess('alerts:consultar', 'alerts')
  findActive(@AuthorizedScope() scope: PropertyScope) {
    return this.alertsService.findActive(scope);
  }

  /**
   * Requisito 9.4: Marcar alerta como visto/visualizado.
   */
  @Patch(':id/view')
  @PropertyAccess('alerts:visualizar', 'alerts')
  markAsViewed(@AuthorizedScope() scope: PropertyScope, @Param('id', ParseIntPipe) id: number) {
    return this.alertsService.markAsViewed(id, scope);
  }

  /**
   * Requisito 9.4: Marcar alerta como resolvido.
   */
  @Patch(':id/resolve')
  @PropertyAccess('alerts:resolver', 'alerts')
  resolve(@AuthorizedScope() scope: PropertyScope, @Param('id', ParseIntPipe) id: number) {
    return this.alertsService.resolve(id, scope);
  }
}
