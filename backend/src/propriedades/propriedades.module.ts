import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PropriedadesController } from './propriedades.controller.js';
import { PropriedadesService } from './propriedades.service.js';
import { EquipeController } from './equipe/equipe.controller.js';
import { EquipeService } from './equipe/equipe.service.js';

@Module({
  imports: [AuthModule],
  controllers: [PropriedadesController, EquipeController],
  providers: [PropriedadesService, EquipeService],
})
export class PropriedadesModule {}
