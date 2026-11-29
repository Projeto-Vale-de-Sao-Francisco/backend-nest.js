import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, UseGuards } from '@nestjs/common';
import type { AuthenticatedUser } from '../../auth/auth.service.js';
import { CurrentUser } from '../../auth/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { CreateEquipeDto } from './dto/create-equipe.dto.js';
import { UpdateEquipeDto } from './dto/update-equipe.dto.js';
import { EquipeService } from './equipe.service.js';

@Controller('propriedades/:id/equipe')
@UseGuards(JwtAuthGuard)
export class EquipeController {
  constructor(private readonly equipe: EquipeService) {}

  @Get()
  findAll(@CurrentUser() actor: AuthenticatedUser, @Param('id', ParseIntPipe) id: number) {
    return this.equipe.findAll(actor, id);
  }

  @Post()
  create(@CurrentUser() actor: AuthenticatedUser, @Param('id', ParseIntPipe) id: number, @Body() dto: CreateEquipeDto) {
    return this.equipe.create(actor, id, dto);
  }

  @Patch(':usuarioId')
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('usuarioId', ParseIntPipe) usuarioId: number,
    @Body() dto: UpdateEquipeDto,
  ) {
    return this.equipe.update(actor, id, usuarioId, dto);
  }

  @Delete(':usuarioId')
  remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('usuarioId', ParseIntPipe) usuarioId: number,
  ) {
    return this.equipe.remove(actor, id, usuarioId);
  }
}
