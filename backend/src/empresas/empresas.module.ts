import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { EmpresasController } from './empresas.controller.js';
import { EmpresasService } from './empresas.service.js';

@Module({
  imports: [AuthModule],
  controllers: [EmpresasController],
  providers: [EmpresasService],
})
export class EmpresasModule {}
