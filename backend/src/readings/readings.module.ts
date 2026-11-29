import { Module } from '@nestjs/common';
import { ReadingsController } from './readings.controller.js';
import { ReadingsService } from './readings.service.js';
import { AlertsModule } from '../alerts/alerts.module.js';
import { ReadingsReadGuard } from './guards/readings-read.guard.js';

@Module({
  imports: [AlertsModule],
  controllers: [ReadingsController],
  providers: [ReadingsService, ReadingsReadGuard],
  exports: [ReadingsService],
})
export class ReadingsModule {}
