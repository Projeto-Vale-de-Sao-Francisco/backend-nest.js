import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ClassifiedGuard } from '../auth/guards/classified.guard.js';
import { AuthorizedScope, PropertyAccess, PropertyGuard } from '../auth/guards/property.guard.js';
import type { PropertyScope } from '../auth/authorization.service.js';
import { PredicoesQueryDto, TalhaoCodigoDto } from './dto/predicoes-query.dto.js';
import { PredicoesService } from './predicoes.service.js';

@Controller('predicoes')
@UseGuards(JwtAuthGuard, ClassifiedGuard)
export class PredicoesController {
  constructor(private readonly service: PredicoesService) {}

  @Get('janelas')
  @UseGuards(PropertyGuard)
  @PropertyAccess('predicoes:consultar', 'lotes')
  janelas(@AuthorizedScope() scope: PropertyScope, @Query() query: PredicoesQueryDto) {
    return this.service.janelas(scope, query.talhoes);
  }

  @Get('talhoes')
  @UseGuards(PropertyGuard)
  @PropertyAccess('predicoes:consultar', 'lotes')
  talhoes(@AuthorizedScope() scope: PropertyScope, @Query() query: PredicoesQueryDto) {
    return this.service.talhoes(scope, query.talhoes);
  }

  @Get('vigor/:talhaoCodigo')
  @UseGuards(PropertyGuard)
  @PropertyAccess('predicoes:consultar', 'lotes')
  vigor(@AuthorizedScope() scope: PropertyScope, @Param() param: TalhaoCodigoDto, @Query() query: PredicoesQueryDto) {
    return this.service.vigor(param.talhaoCodigo, scope, query.talhoes);
  }

  @Get('fatores')
  fatores(@Query() _query: PredicoesQueryDto) { return this.service.fatores(); }

  @Get('modelo')
  modelo(@Query() _query: PredicoesQueryDto) { return this.service.modelo(); }

  @Get('risco')
  @UseGuards(PropertyGuard)
  @PropertyAccess('predicoes:consultar', 'lotes')
  risco(@AuthorizedScope() scope: PropertyScope, @Query() query: PredicoesQueryDto) {
    return this.service.risco(scope, query.talhoes);
  }
}
