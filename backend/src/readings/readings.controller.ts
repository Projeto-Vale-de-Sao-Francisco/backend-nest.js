import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PropertyAccess, PropertyGuard, AuthorizedScope } from '../auth/guards/property.guard.js';
import type { PropertyScope } from '../auth/authorization.service.js';
import {
  BadRequestException,
  ValidationPipe,
  Body,
  Controller,
  Get,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  optionalPositiveInt,
  optionalDate,
  optionalText,
} from '../common/query-validation.js';
import { ReadingsService } from './readings.service.js';
import { CreateReadingDto } from './dto/create-reading.dto.js';
import { ApiKeyGuard } from './guards/api-key.guard.js';
import { HistoricoReadingsDto } from './dto/historico-readings.dto.js';
import { ReadingsReadGuard } from './guards/readings-read.guard.js';

@Controller('readings')
export class ReadingsController {
  constructor(private readonly readingsService: ReadingsService) {}

  /**
   * Requisito 6.1, 6.2, 6.6, 6.7: Registra leitura enviada pelo simulador ou sensor IoT.
   * Autenticado com x-api-key ou x-device-token (6.6).
   */
  @Post()
  @UseGuards(ApiKeyGuard)
  create(
    @Body(
      new ValidationPipe({
        expectedType: CreateReadingDto,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    )
    dto: CreateReadingDto,
  ) {
    return this.readingsService.create(dto);
  }

  /**
   * Requisito 6.5: Consultar sensores com a última leitura registrada.
   */
  @Get('latest')
  @UseGuards(JwtAuthGuard, PropertyGuard)
  @PropertyAccess('readings:consultar', 'readings')
  findLatest(
    @AuthorizedScope() scope: PropertyScope,
    @Query('talhaoId') talhaoId?: string,
    @Query('propriedadeId') propriedadeId?: string,
  ) {
    return this.readingsService.findLatestReadings(scope, {
      talhaoId: optionalPositiveInt(talhaoId, 'talhaoId'),
      propriedadeId: optionalPositiveInt(propriedadeId, 'propriedadeId'),
    });
  }

  @Get('historico')
  @UseGuards(JwtAuthGuard, PropertyGuard)
  @PropertyAccess('readings:consultar', 'readings')
  historico(@AuthorizedScope() scope: PropertyScope, @Query() dto: HistoricoReadingsDto) {
    return this.readingsService.historico(dto, scope);
  }

  /**
   * Requisito 6.3: Endpoint para consulta e histórico de leituras.
   */
  @Get()
  @UseGuards(ReadingsReadGuard)
  @PropertyAccess('readings:consultar', 'readings')
  findAll(@AuthorizedScope() scope: PropertyScope, 
    @Query('sensorId') sensorId?: string,
    @Query('talhaoId') talhaoId?: string,
    @Query('codigoDispositivo') codigoDispositivo?: string,
    @Query('dataInicio') dataInicio?: string,
    @Query('dataFim') dataFim?: string,
    @Query('limit') limit?: string,
  ) {
    const inicio = optionalDate(dataInicio, 'dataInicio');
    const fim = optionalDate(dataFim, 'dataFim');
    if (inicio && fim && Date.parse(inicio) > Date.parse(fim)) {
      throw new BadRequestException(
        'dataInicio deve ser anterior ou igual a dataFim.',
      );
    }
    return this.readingsService.findAll({
      sensorId: optionalPositiveInt(sensorId, 'sensorId'),
      talhaoId: optionalPositiveInt(talhaoId, 'talhaoId'),
      codigoDispositivo: optionalText(codigoDispositivo, 'codigoDispositivo'),
      dataInicio: inicio,
      dataFim: fim,
      limit: optionalPositiveInt(limit, 'limit'),
    }, scope);
  }
}
