import { IsIn, IsInt, Max, Min } from 'class-validator';

export const PAPEIS_EQUIPE = ['PROPRIETARIO', 'PRODUTOR', 'AGRONOMO'] as const;
export type PapelEquipe = (typeof PAPEIS_EQUIPE)[number];

export class CreateEquipeDto {
  @IsInt()
  @Min(1)
  @Max(2147483647)
  usuario_id!: number;

  @IsIn(PAPEIS_EQUIPE)
  papel_vinculo!: PapelEquipe;
}
