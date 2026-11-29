import { IntersectionType, PickType } from '@nestjs/mapped-types';
import { DashboardFiltrosDto } from './dashboard-filtros.dto.js';
import { PredicoesQueryDto } from '../../predicoes/dto/predicoes-query.dto.js';

// Published snapshot, not a history query: do not silently accept operational date/sensor filters.
export class IndicadoresFiltrosDto extends IntersectionType(
  PickType(DashboardFiltrosDto, ['propriedade_id', 'talhao_id', 'cultura_id'] as const),
  PredicoesQueryDto,
) {}
