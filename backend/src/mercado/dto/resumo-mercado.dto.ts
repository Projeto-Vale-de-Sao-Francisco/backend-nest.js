import { PickType } from '@nestjs/mapped-types';
import { ListValorMercadoDto } from './list-valor-mercado.dto.js';

export class ResumoMercadoDto extends PickType(ListValorMercadoDto, [
  'cultura_id',
  'mercado_destino',
  'pais_destino',
  'variedade',
  'moeda',
  'unidade_medida',
  'data_inicio',
  'data_fim',
] as const) {}
