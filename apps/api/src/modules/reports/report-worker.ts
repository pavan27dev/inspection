import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { StorageService } from '../../infra/storage/storage.service.js';
import { FilesService } from '../files/files.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { REPORT_FILE_PREFIX, ReportRenderer } from './report-renderer.js';
import type { ReportSnapshot } from './report-snapshot.js';
import { buildReportHtml } from './report-template.js';

/** A report is tried this many times before it is marked as failed. */
export const MAX_ATTEMPTS = 3;
/** How often the queue is looked at for reports requested through another copy of the API. */
const POLL_MS = 5_000;
/** A report "being created" for longer than this was interrupted (a restart, a crash) and is picked up again. */
const STALE_AFTER_MS = 10 * 60_000;

export const reportKey = (inspectionId: string, reportId: string) => `reports/${inspectionId}/${reportId}.pdf`;

/**
 * Creates the PDFs. The inspection_reports table is the queue: a request adds a QUEUED row and
 * returns at once; this worker claims rows one at a time, prints them and marks them READY.
 * Rows are claimed with SKIP LOCKED, so several copies of the worker never take the same report,
 * and a report interrupted by a restart is picked up again. Set REPORT_WORKER=off on API copies
 * that should not print, and leave it on where Chrome is installed.
 */
@Injectable()
export class ReportWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('ReportWorker');
  private timer: NodeJS.Timeout | null = null;
  private draining: Promise<void> | null = null;
  private again = false;
  private stopped = false;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AppConfig) private readonly config: AppConfig,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(ReportRenderer) private readonly renderer: ReportRenderer,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  get enabled(): boolean {
    return this.config.reports.worker && this.renderer.unavailableReason === null;
  }

  onApplicationBootstrap(): void {
    if (!this.enabled) return;
    this.timer = setInterval(() => this.kick(), POLL_MS);
    this.timer.unref();
    this.kick();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.draining?.catch(() => undefined);
    await this.renderer.close();
  }

  /** Starts working through the queue, unless that is already happening. */
  kick(): void {
    if (!this.enabled || this.stopped) return;
    if (this.draining) {
      this.again = true;
      return;
    }
    this.draining = this.drain()
      .catch((error: unknown) => this.logger.error(`Report queue stopped: ${(error as Error).message}`))
      .finally(() => {
        this.draining = null;
        if (this.again) {
          this.again = false;
          this.kick();
        }
      });
  }

  private async drain(): Promise<void> {
    await this.requeueInterrupted();
    while (!this.stopped) {
      const reportId = await this.claim();
      if (!reportId) return;
      await this.create(reportId);
    }
  }

  private async requeueInterrupted(): Promise<void> {
    const before = new Date(Date.now() - STALE_AFTER_MS);
    await this.prisma.inspectionReport.updateMany({
      where: { status: 'PROCESSING', updatedAt: { lt: before }, attempts: { lt: MAX_ATTEMPTS } },
      data: { status: 'QUEUED' },
    });
    await this.prisma.inspectionReport.updateMany({
      where: { status: 'PROCESSING', updatedAt: { lt: before }, attempts: { gte: MAX_ATTEMPTS } },
      data: { status: 'FAILED', error: 'Interrupted while being created' },
    });
  }

  /** Takes the oldest waiting report, if there is one. */
  private async claim(): Promise<string | null> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE inspection_reports SET status = 'PROCESSING', attempts = attempts + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = (
        SELECT id FROM inspection_reports WHERE status = 'QUEUED' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1
      )
      RETURNING id
    `;
    return rows[0]?.id ?? null;
  }

  private async create(reportId: string): Promise<void> {
    const report = await this.prisma.inspectionReport.findUnique({
      where: { id: reportId },
      select: { id: true, inspectionId: true, versionNo: true, attempts: true, scoreSnapshot: true, generatedById: true, inspection: { select: { code: true } } },
    });
    if (!report) return;
    const { code } = report.inspection;
    try {
      const snapshot = report.scoreSnapshot as unknown as ReportSnapshot;
      const generatedAt = new Date();
      const settings = await this.settings.get();
      const html = buildReportHtml(snapshot, {
        versionNo: report.versionNo,
        generatedAt,
        timezone: this.config.timezone,
        companyName: settings.companyName,
        contact: [settings.contactPhone, settings.contactEmail, settings.website].filter((line): line is string => Boolean(line)),
        fullChecklist: this.config.reports.fullChecklist,
        fileUrl: (fileId) => `${REPORT_FILE_PREFIX}${encodeURIComponent(fileId)}`,
      });
      // Only the pictures this report names can be loaded into its page.
      const allowed = new Set<string>([
        ...snapshot.spaces.flatMap((space) => space.answers.flatMap((answer) => answer.photoFileIds)),
        ...snapshot.spaces.flatMap((space) => space.about?.pictureFileIds ?? []),
        ...snapshot.water.flatMap((reading) => (reading.imageFileId ? [reading.imageFileId] : [])),
        ...(snapshot.property.logoFileId ? [snapshot.property.logoFileId] : []),
      ]);
      const { pdf, pageCount } = await this.renderer.render({
        html,
        file: async (fileId) => (allowed.has(fileId) ? this.files.read(fileId) : null),
      });
      const key = reportKey(report.inspectionId, report.id);
      await this.storage.put(key, pdf, 'application/pdf');
      await this.prisma.$transaction(async (tx) => {
        await tx.inspectionReport.update({
          where: { id: report.id },
          data: { status: 'READY', pdfKey: key, pdfSizeBytes: pdf.length, pageCount, generatedAt, error: null },
        });
        if (report.generatedById) {
          await this.notifications.create(tx, [
            {
              userId: report.generatedById,
              type: 'REPORT_READY',
              title: 'Report ready',
              body: `The report for ${code} (version ${report.versionNo}) is ready to download.`,
              entityType: 'inspection',
              entityId: report.inspectionId,
            },
          ]);
        }
      });
      this.logger.log(`Report ${code} v${report.versionNo}: ${pageCount} pages, ${Math.round(pdf.length / 1024)} KB`);
    } catch (error) {
      const message = (error as Error).message.slice(0, 500);
      const final = report.attempts >= MAX_ATTEMPTS;
      this.logger.warn(`Report ${code} v${report.versionNo} failed (attempt ${report.attempts} of ${MAX_ATTEMPTS}): ${message}`);
      await this.prisma.$transaction(async (tx) => {
        // Back in the queue for another try, or given up on after the last one.
        await tx.inspectionReport.update({ where: { id: report.id }, data: { status: final ? 'FAILED' : 'QUEUED', error: message } });
        if (final && report.generatedById) {
          await this.notifications.create(tx, [
            {
              userId: report.generatedById,
              type: 'REPORT_FAILED',
              title: 'Report could not be created',
              body: `The report for ${code} could not be created. Try again from the inspection's page.`,
              entityType: 'inspection',
              entityId: report.inspectionId,
            },
          ]);
        }
      });
    }
  }
}
