import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateBy,
  ValidateIf,
} from 'class-validator';

const optional = (_: unknown, value: unknown) => value !== undefined;
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
function calendarDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

export class MercadoAnalyticsFiltersDto {
  @ValidateIf(optional)
  @Transform(trim)
  @IsIn(['Manga', 'Uva', 'Goiaba', 'Melão'])
  cultura?: string;

  @ValidateIf(optional)
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  praca?: string;

  // Compatibility with the data-platform contract's destination query parameter.
  @ValidateIf(optional)
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  @ValidateBy({
    name: 'mesmaPraca',
    validator: {
      validate: (value, args) => {
        const query = args?.object as MercadoAnalyticsFiltersDto;
        return query.praca === undefined || query.praca === value;
      },
      defaultMessage: () =>
        'praca e destino devem coincidir quando informados juntos',
    },
  })
  destino?: string;

  @ValidateIf(optional)
  @ValidateBy({
    name: 'inicioCalendario',
    validator: {
      validate: calendarDate,
      defaultMessage: () => 'data_inicio deve ser uma data válida YYYY-MM-DD',
    },
  })
  data_inicio?: string;

  @ValidateIf(optional)
  @ValidateBy({
    name: 'fimCalendario',
    validator: {
      validate: (value, args) => {
        const query = args?.object as MercadoAnalyticsFiltersDto;
        return (
          calendarDate(value) &&
          (query.data_inicio === undefined ||
            (calendarDate(query.data_inicio) && query.data_inicio <= value))
        );
      },
      defaultMessage: () =>
        'data_fim deve ser YYYY-MM-DD e não pode anteceder data_inicio',
    },
  })
  data_fim?: string;
}

export class MercadoAnalyticsSerieDto extends MercadoAnalyticsFiltersDto {
  @ValidateIf(optional)
  @IsIn(['30d', '90d', '12m'])
  periodo?: '30d' | '90d' | '12m';
}

const horizon = ({ value }: { value: unknown }) =>
  typeof value === 'string' && /^(7|14|30)$/.test(value)
    ? Number(value)
    : value;
export class MercadoAnalyticsPrevisaoDto extends MercadoAnalyticsFiltersDto {
  @ValidateIf(optional)
  @Transform(horizon)
  @IsInt()
  @IsIn([7, 14, 30])
  horizonte_dias?: number;
}

export class MercadoAnalyticsModeloDto {
  @ValidateIf(optional)
  @Transform(horizon)
  @IsInt()
  @IsIn([7, 14, 30])
  horizonte_dias?: number;
}
