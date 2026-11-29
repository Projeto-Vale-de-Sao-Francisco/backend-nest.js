import { PropertyAccess, PropertyGuard, AuthorizedScope } from '../auth/guards/property.guard.js';
import type { PropertyScope } from '../auth/authorization.service.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CreateLoteDto } from './dto/create-lote.dto.js';
import { ListLotesDto } from './dto/list-lotes.dto.js';
import { UpdateLoteDto } from './dto/update-lote.dto.js';
import { LotesService } from './lotes.service.js';

@Controller('lotes')
@UseGuards(JwtAuthGuard, PropertyGuard)
export class LotesController {
  constructor(private readonly lotes: LotesService) {}

  @Post()
  @PropertyAccess('lotes:editar', 'lotes')
  create(@AuthorizedScope() scope: PropertyScope, @Body() dto: CreateLoteDto) {
    return this.lotes.create(dto, scope);
  }

  @Get()
  @PropertyAccess('lotes:consultar', 'lotes')
  findAll(@AuthorizedScope() scope: PropertyScope, @Query() dto: ListLotesDto) {
    return this.lotes.findAll(dto, scope);
  }

  @Get(':id')
  @PropertyAccess('lotes:consultar', 'lotes')
  findOne(@AuthorizedScope() scope: PropertyScope, @Param('id', ParseIntPipe) id: number) {
    return this.lotes.findOne(id, scope);
  }

  @Patch(':id')
  @PropertyAccess('lotes:editar', 'lotes')
  update(@AuthorizedScope() scope: PropertyScope, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdateLoteDto) {
    return this.lotes.update(id, dto, scope);
  }

  @Delete(':id')
  @PropertyAccess('lotes:editar', 'lotes')
  remove(@AuthorizedScope() scope: PropertyScope, @Param('id', ParseIntPipe) id: number) {
    return this.lotes.remove(id, scope);
  }
}
