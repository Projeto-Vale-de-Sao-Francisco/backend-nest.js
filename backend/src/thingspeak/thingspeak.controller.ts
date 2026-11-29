import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { ThingspeakService } from './thingspeak.service.js';

@Controller('thingspeak')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class ThingspeakController {
  constructor(private readonly thingspeakService: ThingspeakService) {}

  @Get('enviar')
  enviarDados(
    @Query('temperatura') temperatura: string,
    @Query('umidade') umidade: string,
    @Query('umidadeSolo') umidadeSolo?: string,
    @Query('luminosidade') luminosidade?: string,
    @Query('precipitacao') precipitacao?: string,
  ) {
    const numero = (valor: unknown): number => {
      if (typeof valor !== 'string' || !valor.trim()) {
        throw new BadRequestException('Informe um valor numérico válido');
      }
      return Number(valor);
    };
    return this.thingspeakService.enviarDados(
      numero(temperatura),
      numero(umidade),
      umidadeSolo === undefined ? undefined : numero(umidadeSolo),
      luminosidade === undefined ? undefined : numero(luminosidade),
      precipitacao === undefined ? undefined : numero(precipitacao),
    );
  }

  @Get('dados')
  buscarDados() {
    return this.thingspeakService.buscarDados();
  }

  @Get('dispositivos')
  listarDispositivos() {
    return this.thingspeakService.listarDispositivos();
  }

  @Get('salvar')
  salvarUltimaMedicao() {
    return this.thingspeakService.salvarUltimaMedicao();
  }
}
