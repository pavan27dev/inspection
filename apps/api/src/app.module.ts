import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ApiExceptionFilter } from './common/filters/api-exception.filter.js';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard.js';
import { RolesGuard } from './common/guards/roles.guard.js';
import { AppConfig } from './config/app-config.js';
import { ConfigModule } from './config/config.module.js';
import { PrismaModule } from './infra/prisma/prisma.module.js';
import { StorageModule } from './infra/storage/storage.service.js';
import { AiModule } from './modules/ai/ai.module.js';
import { AnalyticsModule } from './modules/analytics/analytics.module.js';
import { ChecklistAdminModule } from './modules/checklist/checklist-admin.module.js';
import { MessagingModule } from './modules/messaging/messaging.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { BookingsModule } from './modules/bookings/bookings.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { InspectionWorkModule } from './modules/inspection-work/inspection-work.module.js';
import { InspectionsModule } from './modules/inspections/inspections.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { ProjectsModule } from './modules/projects/projects.module.js';
import { AppInfoController } from './modules/health/app-info.controller.js';
import { FilesModule } from './modules/files/files.module.js';
import { HealthController } from './modules/health/health.controller.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { UserManagementModule } from './modules/users/user-management.module.js';
import { WaterModule } from './modules/water/water.module.js';

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    // A general ceiling per client address, so one runaway script cannot starve everyone else.
    // People in one office share an address, which is why it is a setting. The login route sets
    // its own, much lower limit.
    ThrottlerModule.forRootAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => [{ ttl: 60_000, limit: config.rateLimitPerMinute }],
    }),
    AuditModule,
    SettingsModule,
    MessagingModule,
    AuthModule,
    DashboardModule,
    UserManagementModule,
    StorageModule,
    FilesModule,
    NotificationsModule,
    ProjectsModule,
    InspectionsModule,
    BookingsModule,
    InspectionWorkModule,
    WaterModule,
    AiModule,
    ReportsModule,
    AnalyticsModule,
    ChecklistAdminModule,
  ],
  controllers: [HealthController, AppInfoController],
  providers: [
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    // Order matters: rate limit, then authenticate, then check the role.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
