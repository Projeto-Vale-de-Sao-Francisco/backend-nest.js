import { PartialType } from '@nestjs/mapped-types';
import { CreatePropriedadeDto } from './create-propriedade.dto.js';

export class UpdatePropriedadeDto extends PartialType(CreatePropriedadeDto, {
  skipNullProperties: false,
}) {}
