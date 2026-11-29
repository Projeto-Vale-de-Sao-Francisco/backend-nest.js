import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { CreatePropriedadeDto } from './dto/create-propriedade.dto.js';
import { ListPropriedadesDto } from './dto/list-propriedades.dto.js';
import { UpdatePropriedadeDto } from './dto/update-propriedade.dto.js';
import { PropriedadesService } from './propriedades.service.js';

@Controller('propriedades')
@UseGuards(JwtAuthGuard)
export class PropriedadesController {
  constructor(private readonly propriedades: PropriedadesService) {}

  @Get()
  findAll(@CurrentUser() user: AuthenticatedUser, @Query() filters: ListPropriedadesDto) {
    return this.propriedades.findAll(user, filters);
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseIntPipe) id: number) {
    return this.propriedades.findOne(user, id);
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreatePropriedadeDto) {
    return this.propriedades.create(user, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePropriedadeDto) {
    return this.propriedades.update(user, id, dto);
  }
}
