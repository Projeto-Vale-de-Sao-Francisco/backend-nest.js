import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsNotEmpty, ValidateIf, Min } from 'class-validator';

export class ListLotesDto {
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toUpperCase() : value)
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  codigo?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'propriedade_id deve ser inteiro' })
  @Min(1, { message: 'propriedade_id deve ser positivo' })
  propriedade_id?: number;
}
