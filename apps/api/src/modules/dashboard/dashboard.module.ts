import { Module } from '@nestjs/common';
import { DashboardService } from './dashboard.service.js';
import { SuperAdminDashboardController } from './super-admin-dashboard.controller.js';

@Module({
  controllers: [SuperAdminDashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
