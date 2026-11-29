import { IsIn, ValidateIf } from 'class-validator';
import { PAPEIS_EQUIPE, type PapelEquipe } from './create-equipe.dto.js';

export class UpdateEquipeDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(PAPEIS_EQUIPE)
  papel_vinculo?: PapelEquipe;

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['ativo', 'inativo'])
  status?: 'ativo' | 'inativo';
}
