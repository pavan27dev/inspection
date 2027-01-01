import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { DASHBOARD_RANGES, dashboardQuerySchema, type DashboardQuery, type SuperAdminDashboard } from '@hi/contracts';
import { Roles } from '../../common/decorators/auth.decorators.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { DashboardService } from './dashboard.service.js';

@ApiTags('Super Admin')
@ApiBearerAuth()
@Roles('SUPER_ADMIN')
@Controller('super-admin')
export class SuperAdminDashboardController {
  constructor(@Inject(DashboardService) private readonly dashboard: DashboardService) {}

  @Get('dashboard')
  @ApiOperation({ summary: 'Platform-wide statistics, lists and chart data for the Super Admin home screen' })
  @ApiQuery({ name: 'range', required: false, enum: DASHBOARD_RANGES, description: 'Defaults to "all"' })
  @ApiQuery({ name: 'from', required: false, example: '2026-12-01', description: 'Required when range=custom' })
  @ApiQuery({ name: 'to', required: false, example: '2026-12-31', description: 'Required when range=custom. Inclusive.' })
  getDashboard(
    @Query(new ZodValidationPipe(dashboardQuerySchema)) query: DashboardQuery,
  ): Promise<SuperAdminDashboard> {
    return this.dashboard.getSuperAdminDashboard(query);
  }
}
