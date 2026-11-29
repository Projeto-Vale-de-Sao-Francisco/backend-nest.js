import { Transform } from 'class-transformer';
import { IsInt, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, Max, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;

export class CreatePropriedadeDto {
  @IsInt()
  @Min(1)
  @Max(2147483647)
  empresa_id!: number;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  nome!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  municipio!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  estado!: string;

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number | null;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number | null;

  @IsNumber()
  @IsPositive()
  area_total!: number;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  status!: string;
}
