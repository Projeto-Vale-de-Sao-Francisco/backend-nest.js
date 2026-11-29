import { BadRequestException } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, Matches, MaxLength, ValidateBy, ValidateIf } from 'class-validator';

export const normalizeCode = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toUpperCase() : value;
const codePattern = /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/;

export function parseCodes(value?: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > 4096) throw new BadRequestException('talhoes deve ser uma lista de códigos separada por vírgulas');
  const codes = value.split(',').map((code) => code.trim().toUpperCase());
  if (codes.length > 200 || codes.some((code) => !codePattern.test(code))) throw new BadRequestException('talhoes contém código inválido ou mais de 200 códigos');
  return [...new Set(codes)];
}

export class PredicoesQueryDto {
  @Transform(normalizeCode)
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  @ValidateBy({ name: 'listaCodigosTalhao', validator: { validate: (value) => { try { parseCodes(value); return true; } catch { return false; } }, defaultMessage: () => 'talhoes deve conter até 200 códigos válidos separados por vírgulas' } })
  talhoes?: string;
}

export class TalhaoCodigoDto {
  @Transform(normalizeCode)
  @IsString()
  @MaxLength(128)
  @Matches(codePattern)
  talhaoCodigo!: string;
}
