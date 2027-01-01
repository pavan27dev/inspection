import { Module } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.js';
import { InspectionWorkModule } from '../inspection-work/inspection-work.module.js';
import { ChromeReportRenderer, ReportRenderer } from './report-renderer.js';
import { ReportWorker } from './report-worker.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

@Module({
  imports: [InspectionWorkModule],
  controllers: [ReportsController],
  providers: [
    ReportsService,
    ReportWorker,
    { provide: ReportRenderer, inject: [AppConfig], useFactory: (config: AppConfig) => new ChromeReportRenderer(config.reports.browserPath, config.reports.taggedPdf) },
  ],
})
export class ReportsModule {}
