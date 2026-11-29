import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ClassifiedGuard } from '../auth/guards/classified.guard.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.service.js';
import { AuthorizationService } from '../auth/authorization.service.js';
import { QualidadeUvaDto } from './dto/qualidade-uva.dto.js';
import { IaService } from './ia.service.js';

@Controller('ia')
@UseGuards(JwtAuthGuard, ClassifiedGuard)
export class IaController {
  constructor(private readonly service: IaService, private readonly authorization: AuthorizationService) {}

  @Post('qualidade-uva')
  @HttpCode(200)
  qualidadeUva(@CurrentUser() user: AuthenticatedUser, @Body() dto: QualidadeUvaDto) {
    this.authorization.assertGlobalOperation(user, 'ia:qualidade-uva');
    return this.service.qualidadeUva(dto);
  }
}
