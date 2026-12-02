import { ClassifiedGuard } from '../auth/guards/classified.guard.js';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { CulturasService } from './culturas.service.js';
import { CreateCulturaDto } from './dto/create-cultura.dto.js';
import { UpdateCulturaDto } from './dto/update-cultura.dto.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.service.js';
import { VISITOR_PROPERTIES } from '../auth/visitor-policy.js';

@Controller('culturas')
@UseGuards(JwtAuthGuard, ClassifiedGuard)
export class CulturasController {
  constructor(private readonly culturas: CulturasService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  create(@Body() dto: CreateCulturaDto) {
    return this.culturas.create(dto);
  }

  @Get()
  findAll(@CurrentUser() user?: AuthenticatedUser) {
    return this.culturas.findAll(user?.visitante ? VISITOR_PROPERTIES : undefined);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number, @CurrentUser() user?: AuthenticatedUser) {
    return this.culturas.findOne(id, user?.visitante ? VISITOR_PROPERTIES : undefined);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCulturaDto) {
    return this.culturas.update(id, dto);
  }
}
