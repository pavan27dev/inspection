import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { analyticsQuerySchema, type AdminDashboard, type AnalyticsQuery, type AnalyticsView } from '@hi/contracts';
import { CurrentUser, Roles } from '../../common/decorators/auth.decorators.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { RequestUser } from '../../common/request.types.js';
import { AnalyticsService } from './analytics.service.js';

@ApiTags('Analytics')
@ApiBearerAuth()
@Controller()
export class AnalyticsController {
  constructor(@Inject(AnalyticsService) private readonly analytics: AnalyticsService) {}

  @Get('analytics')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Inspection numbers for a period. An Admin gets only their projects and bookings.' })
  get(@Query(new ZodValidationPipe(analyticsQuerySchema)) query: AnalyticsQuery, @CurrentUser() user: RequestUser): Promise<AnalyticsView> {
    return this.analytics.analytics(user, query);
  }

  @Get('admin/dashboard')
  @Roles('ADMIN')
  @ApiOperation({ summary: "The Admin's home screen: what needs attention on their projects and bookings" })
  adminDashboard(@CurrentUser() user: RequestUser): Promise<AdminDashboard> {
    return this.analytics.adminDashboard(user);
  }
}
