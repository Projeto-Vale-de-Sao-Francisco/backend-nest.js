import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Min,
  ValidateBy,
  ValidateIf,
} from 'class-validator';

const aparar = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const situacao = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class CreateLoteDto {
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toUpperCase() : value)
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  codigo?: string;

  @Transform(aparar)
  @IsString({ message: 'nome deve ser texto' })
  @IsNotEmpty({ message: 'nome é obrigatório' })
  nome!: string;

  @Type(() => Number)
  @IsInt({ message: 'propriedade_id deve ser inteiro' })
  @Min(1, { message: 'propriedade_id deve ser positivo' })
  propriedade_id!: number;

  @Type(() => Number)
  @IsInt({ message: 'cultura_id deve ser inteiro' })
  @Min(1, { message: 'cultura_id deve ser positivo' })
  cultura_id!: number;

  @Transform(({ value }: { value: unknown }) => typeof value === 'string' && value.trim() !== '' ? Number(value) : value)
  @IsNumber({}, { message: 'area deve ser número' })
  @IsPositive({ message: 'area deve ser positiva' })
  area!: number;

  @IsOptional()
  @ValidateBy({
    name: 'poligonoTalhao',
    validator: {
      validate: (value: unknown) =>
        Array.isArray(value) &&
        value.length >= 3 &&
        new Set(value.map((point) => JSON.stringify(point))).size >= 3 &&
        value.every(
          (ponto) =>
            Array.isArray(ponto) &&
            ponto.length === 2 &&
            typeof ponto[0] === 'number' &&
            Number.isFinite(ponto[0]) &&
            ponto[0] >= -90 &&
            ponto[0] <= 90 &&
            typeof ponto[1] === 'number' &&
            Number.isFinite(ponto[1]) &&
            ponto[1] >= -180 &&
            ponto[1] <= 180,
        ),
      defaultMessage: () =>
        'poligono deve conter ao menos três pares válidos de latitude e longitude',
    },
  })
  poligono?: number[][] | null;

  @IsDateString(
    { strict: true },
    { message: 'data_plantio deve ser uma data ISO válida' },
  )
  data_plantio!: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsDateString(
    { strict: true },
    { message: 'previsao_colheita deve ser uma data ISO válida' },
  )
  previsao_colheita?: string;

  @Transform(situacao)
  @IsIn(['ativo', 'inativo'], {
    message: 'situacao deve ser ativo ou inativo',
  })
  situacao!: 'ativo' | 'inativo';
}
