import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  bulkReportsSchema,
  listReportsQuerySchema,
  sendReportSchema,
  type BulkReportsRequest,
  type ListReportsQuery,
  type Paginated,
  type ReportDeliveryList,
  type ReportList,
  type ReportRow,
  type ReportView,
  type SendReportRequest,
} from '@hi/contracts';
import type { Response } from 'express';
import { AppException } from '../../common/app.exception.js';
import { CurrentUser, Roles } from '../../common/decorators/auth.decorators.js';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AppRequest, RequestUser } from '../../common/request.types.js';
import { calendarDateIn } from '../../common/utils/date-range.js';
import { ZipWriter } from '../../common/utils/zip-writer.js';
import { AppConfig } from '../../config/app-config.js';
import { MessageWorker } from '../messaging/message-worker.js';
import { MessagingService } from '../messaging/messaging.service.js';
import { ReportsService } from './reports.service.js';

const id = () => new UuidParamPipe();

/**
 * PDF reports. The Super Admin and the Admin who manages the inspection create them.
 * They, and the engineer the inspection is assigned to, can open the finished ones.
 */
@ApiTags('Reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(MessagingService) private readonly messaging: MessagingService,
    @Inject(MessageWorker) private readonly messages: MessageWorker,
    @Inject(AppConfig) private readonly config: AppConfig,
  ) {}

  @Get()
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Inspections that have a report, with the newest version of each. Search and filter.' })
  browse(@Query(new ZodValidationPipe(listReportsQuerySchema)) query: ListReportsQuery, @CurrentUser() user: RequestUser): Promise<Paginated<ReportRow>> {
    return this.reports.browse(user, query);
  }

  @Post('bulk-download')
  @HttpCode(200)
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'One ZIP file with the newest finished report of each chosen inspection' })
  async bulkDownload(
    @Body(new ZodValidationPipe(bulkReportsSchema)) body: BulkReportsRequest,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
    @Res() response: Response,
  ): Promise<void> {
    // Everything that can be refused is checked before the first byte goes out.
    const files = await this.reports.bulk(user, body.inspectionIds, request.ip ?? null);
    const today = calendarDateIn(new Date(), this.config.timezone);
    const stamp = `${today.year}-${String(today.month).padStart(2, '0')}-${String(today.day).padStart(2, '0')}`;
    response.status(200);
    response.setHeader('Content-Type', 'application/zip');
    response.setHeader('Content-Disposition', `attachment; filename="inspection-reports-${stamp}.zip"`);
    const zip = new ZipWriter(
      (chunk) =>
        new Promise<void>((resolve, reject) => {
          if (response.destroyed) return reject(new Error('The download was cancelled'));
          if (response.write(chunk)) return resolve();
          response.once('drain', resolve);
        }),
    );
    const missing: string[] = [];
    try {
      for (const file of files) {
        const body = await this.reports.readFile(file.pdfKey);
        if (body) await zip.add(file.filename, body, file.generatedAt ?? new Date());
        else missing.push(file.inspectionCode);
      }
      if (missing.length > 0) {
        const note = `These reports could not be included because their files are no longer available. Create them again from the inspection's page.\r\n\r\n${missing.join('\r\n')}\r\n`;
        await zip.add('NOT-INCLUDED.txt', Buffer.from(note, 'utf8'));
      }
      await zip.end();
      response.end();
    } catch {
      response.destroy();
    }
  }

  @Post('generate/:inspectionId')
  @HttpCode(202)
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Queue a new version of the report. Returns at once; the PDF is created in the background.' })
  generate(@Param('inspectionId', id()) inspectionId: string, @CurrentUser() user: RequestUser, @Req() request: AppRequest): Promise<ReportView> {
    return this.reports.request(user, inspectionId, request.ip ?? null);
  }

  @Get(':inspectionId')
  @ApiOperation({ summary: 'Every version of an inspection\'s report with its state, newest first' })
  list(@Param('inspectionId', id()) inspectionId: string, @CurrentUser() user: RequestUser): Promise<ReportList> {
    return this.reports.list(user, inspectionId);
  }

  @Get(':inspectionId/status')
  @ApiOperation({ summary: 'The newest version only, for checking whether it is ready' })
  async status(@Param('inspectionId', id()) inspectionId: string, @CurrentUser() user: RequestUser): Promise<ReportView | null> {
    return (await this.reports.list(user, inspectionId)).reports[0] ?? null;
  }

  @Get(':inspectionId/download')
  @ApiOperation({ summary: 'The PDF: the newest finished version, or the one named by ?version=' })
  async download(
    @Param('inspectionId', id()) inspectionId: string,
    @Query('version') version: string | undefined,
    @CurrentUser() user: RequestUser,
  ): Promise<StreamableFile> {
    const versionNo = version === undefined ? undefined : Number(version);
    if (versionNo !== undefined && (!Number.isInteger(versionNo) || versionNo < 1)) throw AppException.notFound('Report not found');
    const file = await this.reports.download(user, inspectionId, versionNo);
    return new StreamableFile(file.body, {
      type: 'application/pdf',
      length: file.body.length,
      disposition: `attachment; filename="${file.filename}"`,
    });
  }

  @Post(':inspectionId/send')
  @HttpCode(202)
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Email the newest report of an approved inspection, as an attachment' })
  async send(
    @Param('inspectionId', id()) inspectionId: string,
    @Body(new ZodValidationPipe(sendReportSchema)) body: SendReportRequest,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<ReportDeliveryList> {
    const result = await this.messaging.sendReport(user, inspectionId, body, request.ip ?? null);
    // Sent in the background; the screen shows "Sending" until the worker is done.
    void this.messages.drain();
    return result;
  }

  @Get(':inspectionId/deliveries')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Who the report was emailed to, newest first' })
  deliveries(@Param('inspectionId', id()) inspectionId: string, @CurrentUser() user: RequestUser): Promise<ReportDeliveryList> {
    return this.messaging.deliveries(user, inspectionId);
  }
}
