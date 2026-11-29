import { PropertyGuard, AuthorizedScope } from '../auth/guards/property.guard.js';
import type { PropertyScope } from '../auth/authorization.service.js';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
  SetMetadata,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CreateLogisticaDto } from './dto/create-logistica.dto.js';
import { UpdateLogisticaDto } from './dto/update-logistica.dto.js';
import {
  ListLogisticaDto,
  ResumoLogisticaDto,
} from './dto/list-logistica.dto.js';
import { LogisticaService } from './logistica.service.js';

// Historical metadata only: these operations are absent from the active allowlist.
// AppModule does not register this controller.
const LegacyAccess = (operation: string) => SetMetadata('propertyAccess', { operation, resource: 'logistica' });

@Controller('logistica')
@UseGuards(JwtAuthGuard, PropertyGuard)
export class LogisticaController {
  constructor(private readonly logistica: LogisticaService) {}

  @Post()
  @LegacyAccess('logistica:editar')
  create(@AuthorizedScope() scope: PropertyScope, @Body() dto: CreateLogisticaDto) {
    return this.logistica.create(dto, scope);
  }

  @Get()
  @LegacyAccess('logistica:consultar')
  findAll(@AuthorizedScope() scope: PropertyScope, @Query() dto: ListLogisticaDto) {
    return this.logistica.findAll(dto, scope);
  }

  @Get('resumo')
  @LegacyAccess('logistica:consultar')
  resumo(@AuthorizedScope() scope: PropertyScope, @Query() dto: ResumoLogisticaDto) {
    return this.logistica.resumo(dto, scope);
  }

  @Get(':id')
  @LegacyAccess('logistica:consultar')
  findOne(@AuthorizedScope() scope: PropertyScope, @Param('id', ParseIntPipe) id: number) {
    return this.logistica.findOne(id, scope);
  }

  @Patch(':id')
  @LegacyAccess('logistica:editar')
  update(@AuthorizedScope() scope: PropertyScope, 
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateLogisticaDto,
  ) {
    return this.logistica.update(id, dto, scope);
  }
}
