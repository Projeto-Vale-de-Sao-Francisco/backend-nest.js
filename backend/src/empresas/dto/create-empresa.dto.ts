import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const optionalText = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

export class CreateEmpresaDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  razao_social!: string;

  @IsOptional()
  @Transform(optionalText)
  @IsString()
  nome_fantasia?: string | null;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/[.\/\-\s]/g, '') : value,
  )
  @IsString()
  @Matches(/^(?:\d{11}|\d{14})$/, {
    message: 'cpf_cnpj deve conter 11 ou 14 dígitos, com ou sem pontuação',
  })
  cpf_cnpj!: string;

  @IsOptional()
  @Transform(optionalText)
  @IsString()
  telefone?: string | null;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() || null : value,
  )
  @IsEmail()
  email?: string | null;

  // The existing schema defines tipo/status as strings, not enums.
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  tipo!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  status!: string;
}
