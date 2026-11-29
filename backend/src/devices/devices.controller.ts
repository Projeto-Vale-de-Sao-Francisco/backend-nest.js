import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PropertyAccess, PropertyGuard, AuthorizedScope } from '../auth/guards/property.guard.js';
import type { PropertyScope } from '../auth/authorization.service.js';
import {
  ValidationPipe,
  Body,
  Controller,
  UseGuards,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CreateDeviceDto } from './dto/create-device.dto.js';
import { UpdateDeviceStatusDto } from './dto/update-device-status.dto.js';
import {
  optionalPositiveInt,
  optionalStatus,
} from '../common/query-validation.js';
import { DevicesService } from './devices.service.js';

@Controller('devices')
@UseGuards(JwtAuthGuard, PropertyGuard)
export class DevicesController {
  constructor(private readonly devicesService: DevicesService) {}

  /**
   * Cadastro de novo dispositivo/sensor.
   */
  @Post()
  @PropertyAccess('devices:editar', 'devices')
  create(@AuthorizedScope() scope: PropertyScope, 
    @Body(
      new ValidationPipe({
        expectedType: CreateDeviceDto,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    )
    dto: CreateDeviceDto,
  ) {
    return this.devicesService.create(dto, scope);
  }

  /**
   * Lista todos os dispositivos com filtros opcionais por propriedade, talhão/lote e status.
   */
  @Get()
  @PropertyAccess('devices:consultar', 'devices')
  findAll(@AuthorizedScope() scope: PropertyScope, 
    @Query('propriedadeId') propriedadeId?: string,
    @Query('talhaoId') talhaoId?: string,
    @Query('lote') lote?: string,
    @Query('status') status?: string,
  ) {
    const selectedTalhao = talhaoId ?? lote;
    return this.devicesService.findAll({
      propriedadeId: optionalPositiveInt(propriedadeId, 'propriedadeId'),
      talhaoId: optionalPositiveInt(selectedTalhao, 'talhaoId'),
      status: optionalStatus(status, ['ativo', 'inativo']),
    }, scope);
  }

  /**
   * Busca um dispositivo por ID.
   */
  @Get(':id')
  @PropertyAccess('devices:consultar', 'devices')
  findOne(@AuthorizedScope() scope: PropertyScope, @Param('id', ParseIntPipe) id: number) {
    return this.devicesService.findOne(id, scope);
  }

  /**
   * Ativa ou inativa um dispositivo.
   */
  @Patch(':id/status')
  @PropertyAccess('devices:editar', 'devices')
  updateStatus(@AuthorizedScope() scope: PropertyScope, 
    @Param('id', ParseIntPipe) id: number,
    @Body(
      new ValidationPipe({
        expectedType: UpdateDeviceStatusDto,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    )
    dto: UpdateDeviceStatusDto,
  ) {
    return this.devicesService.updateStatus(id, dto.status, scope);
  }
}
