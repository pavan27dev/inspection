import { Module } from '@nestjs/common';
import { ChecklistService } from '../checklist/checklist.service.js';
import { InspectionWorkController } from './inspection-work.controller.js';
import { SpaceDetailsController } from './space-details.controller.js';
import { SpaceDetailsService } from './space-details.service.js';
import { InspectionWorkService } from './inspection-work.service.js';

@Module({
  controllers: [InspectionWorkController, SpaceDetailsController],
  providers: [InspectionWorkService, SpaceDetailsService, ChecklistService],
  exports: [InspectionWorkService],
})
export class InspectionWorkModule {}
