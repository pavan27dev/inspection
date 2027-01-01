import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { listActivityQuerySchema, type ActivityItem, type ListActivityQuery, type Paginated } from '@hi/contracts';
import { Roles } from '../../common/decorators/auth.decorators.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AppConfig } from '../../config/app-config.js';
import { ActivityLogService } from './activity-log.service.js';

@ApiTags('Activity log')
@ApiBearerAuth()
@Roles('SUPER_ADMIN')
@Controller('activity-logs')
export class ActivityLogController {
  constructor(
    @Inject(ActivityLogService) private readonly activity: ActivityLogService,
    @Inject(AppConfig) private readonly config: AppConfig,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Who did what and when, newest first. Filter by kind of activity, person and dates.' })
  list(@Query(new ZodValidationPipe(listActivityQuerySchema)) query: ListActivityQuery): Promise<Paginated<ActivityItem>> {
    return this.activity.list(query, this.config.timezone);
  }
}
