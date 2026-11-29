import { Module } from '@nestjs/common';
import { PredicoesController } from './predicoes.controller.js';
import { PredicoesService } from './predicoes.service.js';

@Module({ controllers: [PredicoesController], providers: [PredicoesService] })
export class PredicoesModule {}
