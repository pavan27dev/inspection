import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  InspectionSource,
  InspectionStatus,
  ListReportsQuery,
  Paginated,
  ReportList,
  ReportRow,
  ReportStatus,
  ReportView,
} from '@hi/contracts';
import { inspectionScopeSql } from '../../common/access/scope-sql.js';
import { inspectionScope } from '../../common/access/scope.js';
import { AppException } from '../../common/app.exception.js';
import type { RequestUser } from '../../common/request.types.js';
import { AppConfig } from '../../config/app-config.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { StorageService } from '../../infra/storage/storage.service.js';
import { ActivityLogService } from '../audit/activity-log.service.js';
import { inspectionRowSelect, toInspectionRow } from '../dashboard/dashboard.service.js';
import { InspectionWorkService } from '../inspection-work/inspection-work.service.js';
import { ReportRenderer } from './report-renderer.js';
import { buildSnapshot } from './report-snapshot.js';
import { ReportWorker } from './report-worker.js';

/** An inspection can be reported from the moment the engineer submits it. */
const REPORTABLE: readonly string[] = ['SUBMITTED', 'UNDER_REVIEW', 'COMPLETED', 'REINSPECTION_REQUIRED'];
const NOT_YET = 'A report can be created once the engineer has submitted the inspection.';
const IN_PROGRESS: ReportStatus[] = ['QUEUED', 'PROCESSING'];
/** The most a single ZIP of reports may hold. Past this, people are asked to choose fewer. */
const BULK_MAX_BYTES = 1024 * 1024 * 1024;

export const reportFilename = (code: string, versionNo: number) => `${code}-inspection-report-v${versionNo}.pdf`;

export interface BulkReportFile {
  inspectionCode: string;
  filename: string;
  pdfKey: string;
  generatedAt: Date | null;
}

const reportSelect = {
  id: true,
  inspectionId: true,
  versionNo: true,
  status: true,
  createdAt: true,
  generatedAt: true,
  pageCount: true,
  pdfSizeBytes: true,
  generatedBy: { select: { name: true } },
} satisfies Prisma.InspectionReportSelect;

type ReportRecord = Prisma.InspectionReportGetPayload<{ select: typeof reportSelect }>;

function toView(record: ReportRecord): ReportView {
  return {
    id: record.id,
    inspectionId: record.inspectionId,
    versionNo: record.versionNo,
    status: record.status as ReportStatus,
    requestedBy: record.generatedBy?.name ?? null,
    requestedAt: record.createdAt.toISOString(),
    generatedAt: record.generatedAt?.toISOString() ?? null,
    pageCount: record.pageCount,
    sizeBytes: record.pdfSizeBytes,
    // The technical reason stays in the server log and the database, for the administrator.
    error: record.status === 'FAILED' ? 'The report could not be created. Try again; if it keeps failing, tell your administrator.' : null,
  };
}

/**
 * PDF reports of approved inspections. Asking for a report freezes what it will print and
 * queues it; the worker prints it. Every request makes a new version and earlier versions
 * stay available, so a report that was sent to someone can always be produced again.
 */
@Injectable()
export class ReportsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(InspectionWorkService) private readonly work: InspectionWorkService,
    @Inject(ReportRenderer) private readonly renderer: ReportRenderer,
    @Inject(ReportWorker) private readonly worker: ReportWorker,
    @Inject(ActivityLogService) private readonly activity: ActivityLogService,
    @Inject(AppConfig) config: AppConfig,
  ) {
    // The report is created by itself when the engineer submits, and again when the office
    // approves, so the newest version always shows the inspection as it stands.
    if (config.reports.autoCreate) {
      this.work.whenReportable((inspectionId, userId) => this.createAutomatically(inspectionId, userId));
    }
  }

  private readonly logger = new Logger('ReportsService');

  /** Never throws: a report that cannot be queued must not disturb the submission that triggered it. */
  private async createAutomatically(inspectionId: string, userId: string): Promise<void> {
    if (this.renderer.unavailableReason || !this.worker.enabled) return;
    try {
      // An automatic report always prints the inspection as it stands at this moment, even
      // when the previous one (from the submission, say) has not been printed yet.
      const { report, created } = await this.queue(inspectionId, userId, true);
      if (created) {
        await this.activity.record({
          actorId: userId,
          action: 'report.requested',
          entityType: 'inspection',
          entityId: inspectionId,
          metadata: { reportId: report.id, versionNo: report.versionNo, automatic: true },
          ip: null,
        });
        this.worker.kick();
      }
    } catch (error) {
      this.logger.warn(`The report for inspection ${inspectionId} was not queued automatically: ${(error as Error).message}`);
    }
  }

  async list(user: RequestUser, inspectionId: string): Promise<ReportList> {
    const inspection = await this.prisma.inspection.findFirst({
      where: { AND: [{ id: inspectionId }, inspectionScope(user)] },
      select: { id: true, code: true, status: true, reports: { orderBy: { versionNo: 'desc' }, select: reportSelect } },
    });
    if (!inspection) throw AppException.notFound('Inspection not found');
    const manages = user.role === 'SUPER_ADMIN' || user.role === 'ADMIN';
    const busy = inspection.reports.some((report) => IN_PROGRESS.includes(report.status as ReportStatus));
    let blockedReason: string | null = null;
    if (manages) {
      if (!REPORTABLE.includes(inspection.status)) blockedReason = NOT_YET;
      else if (this.renderer.unavailableReason) {
        // Only the Super Admin can act on the technical reason.
        blockedReason =
          user.role === 'SUPER_ADMIN' ? this.renderer.unavailableReason : 'Report creation is not set up on the server. Tell your administrator.';
      }
    }
    return {
      inspectionId: inspection.id,
      inspectionCode: inspection.code,
      canGenerate: manages && blockedReason === null && !busy,
      blockedReason,
      reports: inspection.reports.map(toView),
    };
  }

  /** Queues a new version of the report. While one is already being created, that one is returned. */
  async request(user: RequestUser, inspectionId: string, ip: string | null): Promise<ReportView> {
    if (this.renderer.unavailableReason) {
      throw AppException.unavailable(
        user.role === 'SUPER_ADMIN' ? this.renderer.unavailableReason : 'Report creation is not set up on the server. Tell your administrator.',
      );
    }
    const inspection = await this.prisma.inspection.findFirst({
      where: { AND: [{ id: inspectionId }, inspectionScope(user)] },
      select: { id: true, status: true },
    });
    if (!inspection) throw AppException.notFound('Inspection not found');
    if (!REPORTABLE.includes(inspection.status)) throw AppException.conflict(NOT_YET);
    const { report, created } = await this.queue(inspectionId, user.id);

    if (created) {
      await this.activity.record({
        actorId: user.id,
        action: 'report.requested',
        entityType: 'inspection',
        entityId: inspectionId,
        metadata: { reportId: report.id, versionNo: report.versionNo },
        ip,
      });
      this.worker.kick();
    }
    return toView(report);
  }

  /** Freezes what the report will print and adds it to the queue, unless one is already on its way. */
  /**
   * Adds a report to the queue. While one is already on its way, a person's request returns that
   * one. With `current`, the report must show the inspection as it is now: one still waiting to
   * be printed is given the new state, and one being printed is followed by a new version.
   */
  private async queue(inspectionId: string, userId: string, current = false): Promise<{ report: ReportRecord; created: boolean }> {
    // Read before the lock: a submitted inspection's answers no longer change.
    const snapshot = await buildSnapshot(this.prisma, this.work, inspectionId);

    return this.prisma.$transaction(async (tx) => {
      // One request at a time for an inspection, so two clicks cannot both take the same version number.
      await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${inspectionId}::uuid FOR UPDATE`;
      const existing = await tx.inspectionReport.findFirst({
        where: { inspectionId, status: { in: IN_PROGRESS } },
        orderBy: { versionNo: 'desc' },
        select: reportSelect,
      });
      if (existing && !current) return { report: existing, created: false };
      if (existing?.status === 'QUEUED') {
        // The condition on the status makes this safe against the worker picking the report up at the same moment.
        const refreshed = await tx.inspectionReport.updateMany({
          where: { id: existing.id, status: 'QUEUED' },
          data: { scoreSnapshot: snapshot as unknown as Prisma.InputJsonValue, generatedById: userId },
        });
        if (refreshed.count === 1) return { report: existing, created: false };
      }
      const latest = await tx.inspectionReport.aggregate({ where: { inspectionId }, _max: { versionNo: true } });
      const fresh = await tx.inspectionReport.create({
        data: {
          inspectionId,
          versionNo: (latest._max.versionNo ?? 0) + 1,
          generatedById: userId,
          scoreSnapshot: snapshot as unknown as Prisma.InputJsonValue,
        },
        select: reportSelect,
      });
      return { report: fresh, created: true };
    });
  }

  /** The PDF of one version, or of the newest finished one. */
  async download(user: RequestUser, inspectionId: string, versionNo?: number): Promise<{ body: Buffer; filename: string }> {
    const report = await this.prisma.inspectionReport.findFirst({
      where: { inspectionId, status: 'READY', ...(versionNo ? { versionNo } : {}), inspection: inspectionScope(user) },
      orderBy: { versionNo: 'desc' },
      select: { versionNo: true, pdfKey: true, inspection: { select: { code: true } } },
    });
    if (!report?.pdfKey) throw AppException.notFound('Report not found');
    try {
      return {
        body: await this.storage.get(report.pdfKey),
        filename: reportFilename(report.inspection.code, report.versionNo),
      };
    } catch {
      throw AppException.notFound('The report file is no longer available. Create the report again.');
    }
  }

  /**
   * The Reports screen: every inspection the caller may see that has a report, with its newest
   * version. The inspection whose report is newest comes first.
   */
  async browse(user: RequestUser, query: ListReportsQuery): Promise<Paginated<ReportRow>> {
    const pattern = query.q ? `%${query.q.replace(/[\\%_]/g, (character) => `\\${character}`)}%` : null;
    const conditions = Prisma.sql`
      ${inspectionScopeSql(user)}
      ${query.source ? Prisma.sql`AND i.source = ${query.source}::inspection_source` : Prisma.empty}
      ${query.projectId ? Prisma.sql`AND EXISTS (SELECT 1 FROM units fu WHERE fu.id = i.unit_id AND fu.project_id = ${query.projectId}::uuid)` : Prisma.empty}
      ${
        pattern
          ? Prisma.sql`AND (
              i.code ILIKE ${pattern}
              OR EXISTS (SELECT 1 FROM units qu JOIN projects qp ON qp.id = qu.project_id WHERE qu.id = i.unit_id AND (qp.name ILIKE ${pattern} OR qu.unit_number ILIKE ${pattern}))
              OR EXISTS (SELECT 1 FROM b2c_bookings qb JOIN b2c_customers qc ON qc.id = qb.customer_id WHERE qb.id = i.booking_id AND (qc.name ILIKE ${pattern} OR qb.booking_code ILIKE ${pattern}))
            )`
          : Prisma.empty
      }
    `;
    const [page, totals] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT i.id AS "id"
        FROM inspections i
        JOIN inspection_reports r ON r.inspection_id = i.id
        WHERE TRUE ${conditions}
        GROUP BY i.id
        ORDER BY MAX(r.created_at) DESC, i.id ASC
        LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit}
      `),
      this.prisma.$queryRaw<Array<{ total: number }>>(Prisma.sql`
        SELECT COUNT(*)::int AS "total"
        FROM inspections i
        WHERE EXISTS (SELECT 1 FROM inspection_reports r WHERE r.inspection_id = i.id) ${conditions}
      `),
    ]);
    const ids = page.map((row) => row.id);
    const records = await this.prisma.inspection.findMany({
      where: { id: { in: ids } },
      select: {
        ...inspectionRowSelect,
        reports: { orderBy: { versionNo: 'desc' }, take: 1, select: reportSelect },
        messages: {
          where: { kind: 'REPORT', status: 'SENT' },
          orderBy: { sentAt: 'desc' },
          take: 1,
          select: { toAddress: true, sentAt: true },
        },
      },
    });
    const byId = new Map(records.map((record) => [record.id, record]));
    const data: ReportRow[] = [];
    for (const id of ids) {
      const record = byId.get(id);
      const report = record?.reports[0];
      if (!record || !report) continue;
      const row = toInspectionRow(record);
      data.push({
        inspectionId: record.id,
        inspectionCode: record.code,
        source: record.source as InspectionSource,
        title: row.title,
        subtitle: row.subtitle,
        inspectionStatus: record.status as InspectionStatus,
        overallRating: row.overallRating,
        reportId: report.id,
        versionNo: report.versionNo,
        status: report.status as ReportStatus,
        generatedAt: report.generatedAt?.toISOString() ?? null,
        pageCount: report.pageCount,
        sizeBytes: report.pdfSizeBytes,
        lastSentAt: record.messages[0]?.sentAt?.toISOString() ?? null,
        lastSentTo: record.messages[0]?.toAddress ?? null,
      });
    }
    const total = totals[0]?.total ?? 0;
    return { data, meta: { page: query.page, limit: query.limit, total, totalPages: Math.max(1, Math.ceil(total / query.limit)) } };
  }

  /**
   * The newest finished report of each chosen inspection, for one ZIP download. Inspections the
   * caller may not see, and those without a finished report, are left out without a word: the
   * caller chose them from a list that only shows their own.
   */
  async bulk(user: RequestUser, inspectionIds: string[], ip: string | null): Promise<BulkReportFile[]> {
    const reports = await this.prisma.inspectionReport.findMany({
      where: { status: 'READY', pdfKey: { not: null }, inspection: { AND: [{ id: { in: inspectionIds } }, inspectionScope(user)] } },
      orderBy: [{ inspectionId: 'asc' }, { versionNo: 'desc' }],
      distinct: ['inspectionId'],
      select: { versionNo: true, pdfKey: true, pdfSizeBytes: true, generatedAt: true, inspection: { select: { code: true } } },
    });
    if (reports.length === 0) throw AppException.notFound('None of the chosen inspections has a finished report.');
    const bytes = reports.reduce((sum, report) => sum + (report.pdfSizeBytes ?? 0), 0);
    if (bytes > BULK_MAX_BYTES) {
      throw AppException.validation([
        { path: 'inspectionIds', message: `These reports add up to ${Math.ceil(bytes / 1_048_576)} MB. Choose fewer, up to 1,024 MB at a time.` },
      ]);
    }
    await this.activity.record({
      actorId: user.id,
      action: 'report.bulk_downloaded',
      entityType: 'report',
      metadata: { count: reports.length, codes: reports.map((report) => report.inspection.code).slice(0, 100) },
      ip,
    });
    return reports
      .map((report) => ({
        inspectionCode: report.inspection.code,
        filename: reportFilename(report.inspection.code, report.versionNo),
        pdfKey: report.pdfKey as string,
        generatedAt: report.generatedAt,
      }))
      .sort((a, b) => a.inspectionCode.localeCompare(b.inspectionCode, 'en', { numeric: true }));
  }

  /** One report file, for the ZIP. Null when the file has gone missing from storage. */
  async readFile(pdfKey: string): Promise<Buffer | null> {
    try {
      return await this.storage.get(pdfKey);
    } catch {
      return null;
    }
  }
}
