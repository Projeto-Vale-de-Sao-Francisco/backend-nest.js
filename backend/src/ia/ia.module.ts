import { Module } from '@nestjs/common';
import { IaController } from './ia.controller.js';
import { IaService } from './ia.service.js';

@Module({ controllers: [IaController], providers: [IaService] })
export class IaModule {}
