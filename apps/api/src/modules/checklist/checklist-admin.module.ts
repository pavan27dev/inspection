import { Module } from '@nestjs/common';
import { ChecklistAdminController } from './checklist-admin.controller.js';
import { ChecklistAdminService } from './checklist-admin.service.js';

@Module({
  controllers: [ChecklistAdminController],
  providers: [ChecklistAdminService],
})
export class ChecklistAdminModule {}
