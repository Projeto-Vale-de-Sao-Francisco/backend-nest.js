import { PickType } from '@nestjs/mapped-types';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { ListValorMercadoDto } from './list-valor-mercado.dto.js';

export class SerieMercadoDto extends PickType(ListValorMercadoDto, [
  'cultura_id', 'variedade', 'pais_destino', 'moeda', 'unidade_medida',
] as const) {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  cultura?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  destino?: string;

  @IsOptional()
  @IsIn(['30d', '90d', '12m'])
  periodo: '30d' | '90d' | '12m' = '90d';
}
