import { Inject, Injectable } from '@nestjs/common';
import {
  INSPECTION_STATUSES,
  STATUS_BUCKETS,
  STATUS_TO_BUCKET,
  type AdminDashboard,
  type AdminProjectProgress,
  type AnalyticsQuery,
  type AnalyticsView,
  type DashboardReportRow,
  type DefectCategoryRow,
  type EngineerPerformanceRow,
  type InspectionCounts,
  type InspectionSource,
  type InspectionStatus,
  type MonthlyTrendPoint,
  type ProjectPerformanceRow,
  type RatingBand,
  type ReportStatus,
} from '@hi/contracts';
import { inspectionScopeSql, projectScopeSql } from '../../common/access/scope-sql.js';
import { inspectionScope, projectScope } from '../../common/access/scope.js';
import { AppException } from '../../common/app.exception.js';
import type { RequestUser } from '../../common/request.types.js';
import { addDays, calendarDateIn, monthStartIso, resolveRange, startOfDayIn, type ResolvedRange } from '../../common/utils/date-range.js';
import { AppConfig } from '../../config/app-config.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { inspectionRowSelect, statusList, toInspectionRow } from '../dashboard/dashboard.service.js';

const PERFORMANCE_ROWS = 15;
const TREND_MONTHS = 12;
const DEFECT_ROWS = 8;
const LIST_SIZE = 6;
/** Findings and ratings count once the office has approved the inspection. */
const APPROVED = ['COMPLETED', 'REINSPECTION_REQUIRED'] as const satisfies readonly InspectionStatus[];
const AWAITING_REVIEW = ['SUBMITTED', 'UNDER_REVIEW'] as const satisfies readonly InspectionStatus[];
const BANDS = ['0-1', '1-2', '2-3', '3-4', '4-5'] as const;

const emptyCounts = (): InspectionCounts => ({ total: 0, pending: 0, inProgress: 0, completed: 0, reinspection: 0, cancelled: 0 });

/** Numbers for the Analytics screen and the Admin's home screen. Every query is limited to what the caller may see. */
@Injectable()
export class AnalyticsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AppConfig) private readonly config: AppConfig,
  ) {}

  async analytics(user: RequestUser, query: AnalyticsQuery, now = new Date()): Promise<AnalyticsView> {
    const timezone = this.config.timezone;
    let range: ResolvedRange;
    try {
      range = resolveRange(query, now, timezone);
    } catch (error) {
      if (error instanceof RangeError) throw AppException.validation([{ path: 'from', message: error.message }]);
      throw error;
    }
    const source = query.source ?? null;
    const projectId = query.projectId ?? null;

    // The same three conditions, once for Prisma and once for SQL.
    const window = range.from && range.to ? { gte: range.from, lt: range.to } : null;
    const where: Prisma.InspectionWhereInput = {
      AND: [
        inspectionScope(user),
        window ? { OR: [{ scheduledAt: window }, { scheduledAt: null, createdAt: window }] } : {},
        source ? { source } : {},
        projectId ? { unit: { projectId } } : {},
      ],
    };
    const filterSql = Prisma.sql`
      ${source ? Prisma.sql`AND i.source = ${source}::inspection_source` : Prisma.empty}
      ${projectId ? Prisma.sql`AND EXISTS (SELECT 1 FROM units fu WHERE fu.id = i.unit_id AND fu.project_id = ${projectId}::uuid)` : Prisma.empty}
    `;
    const rangeSql =
      range.from && range.to
        ? Prisma.sql`AND COALESCE(i.scheduled_at, i.created_at) >= ${range.from} AND COALESCE(i.scheduled_at, i.created_at) < ${range.to}`
        : Prisma.empty;
    const visible = Prisma.sql`${inspectionScopeSql(user)} ${filterSql}`;
    const inView = Prisma.sql`${visible} ${rangeSql}`;
    const narrowed = user.role !== 'SUPER_ADMIN' || source !== null || projectId !== null;

    const [counts, quality, bands, defectRows, defectTotals, reportsCreated, monthlyTrend, engineerPerformance, projectPerformance, projects] =
      await Promise.all([
        this.prisma.inspection.groupBy({ by: ['source', 'status'], where, _count: { _all: true } }),
        this.prisma.$queryRaw<Array<{ averageRating: number | null; averageDays: number | null }>>(Prisma.sql`
          SELECT
            (AVG(i.overall_rating))::float8 AS "averageRating",
            (AVG(EXTRACT(EPOCH FROM (i.completed_at - i.started_at)) / 86400.0)
              FILTER (WHERE i.completed_at IS NOT NULL AND i.started_at IS NOT NULL))::float8 AS "averageDays"
          FROM inspections i
          WHERE i.status IN (${statusList(APPROVED)}) ${inView}
        `),
        this.prisma.$queryRaw<Array<{ band: number; count: number }>>(Prisma.sql`
          SELECT LEAST(FLOOR(i.overall_rating)::int, 4) AS "band", COUNT(*)::int AS "count"
          FROM inspections i
          WHERE i.status IN (${statusList(APPROVED)}) AND i.overall_rating IS NOT NULL ${inView}
          GROUP BY 1
        `),
        this.prisma.$queryRaw<DefectCategoryRow[]>(Prisma.sql`
          SELECT
            q.parameter AS "parameter",
            COUNT(*) FILTER (WHERE q.severity = 'SIGNIFICANT'::question_severity)::int AS "significant",
            COUNT(*) FILTER (WHERE q.severity = 'MODERATE'::question_severity)::int AS "moderate",
            COUNT(*) FILTER (WHERE q.severity = 'AESTHETIC'::question_severity)::int AS "aesthetic",
            COUNT(*)::int AS "total"
          FROM inspection_answers a
          JOIN inspection_spaces s ON s.id = a.space_id
          JOIN inspections i ON i.id = s.inspection_id
          JOIN checklist_questions q ON q.id = a.question_id
          WHERE a.choice = 'DEFECT'::answer_choice AND i.status IN (${statusList(APPROVED)}) ${inView}
          GROUP BY q.parameter
          ORDER BY "total" DESC, q.parameter ASC
          LIMIT ${DEFECT_ROWS}
        `),
        this.prisma.$queryRaw<Array<{ severity: string; count: number }>>(Prisma.sql`
          SELECT q.severity::text AS "severity", COUNT(*)::int AS "count"
          FROM inspection_answers a
          JOIN inspection_spaces s ON s.id = a.space_id
          JOIN inspections i ON i.id = s.inspection_id
          JOIN checklist_questions q ON q.id = a.question_id
          WHERE a.choice = 'DEFECT'::answer_choice AND i.status IN (${statusList(APPROVED)}) ${inView}
          GROUP BY q.severity
        `),
        this.prisma.inspectionReport.count({
          where: {
            status: 'READY',
            ...(window ? { generatedAt: window } : {}),
            inspection: { AND: [inspectionScope(user), source ? { source } : {}, projectId ? { unit: { projectId } } : {}] },
          },
        }),
        this.monthlyTrend(now, timezone, visible),
        this.engineerPerformance(inView, narrowed),
        source === 'B2C' ? Promise.resolve([]) : this.projectPerformance(user, projectId, rangeSql),
        this.prisma.project.findMany({ where: projectScope(user), orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      ]);

    const bySource: Record<InspectionSource, InspectionCounts> = { B2B: emptyCounts(), B2C: emptyCounts() };
    const statusTotals = new Map<InspectionStatus, number>(INSPECTION_STATUSES.map((status) => [status, 0]));
    for (const row of counts) {
      const count = row._count._all;
      bySource[row.source].total += count;
      bySource[row.source][STATUS_TO_BUCKET[row.status]] += count;
      statusTotals.set(row.status, (statusTotals.get(row.status) ?? 0) + count);
    }
    const sum = (key: keyof InspectionCounts) => bySource.B2B[key] + bySource.B2C[key];
    const live = sum('total') - sum('cancelled');
    const defects = { significant: 0, moderate: 0, aesthetic: 0 };
    for (const row of defectTotals) defects[row.severity.toLowerCase() as keyof typeof defects] = row.count;
    const bandCounts = new Map(bands.map((row) => [row.band, row.count]));
    const round = (value: number | null | undefined, digits: number) =>
      value === null || value === undefined ? null : Math.round(value * 10 ** digits) / 10 ** digits;

    return {
      generatedAt: now.toISOString(),
      range: { key: range.key, from: range.from?.toISOString() ?? null, to: range.to?.toISOString() ?? null, timezone },
      filter: { source, projectId },
      totals: {
        inspections: sum('total'),
        completed: sum('completed'),
        pending: sum('pending'),
        inProgress: sum('inProgress'),
        reinspection: sum('reinspection'),
        cancelled: sum('cancelled'),
        completionPercent: live === 0 ? 0 : Math.round(((sum('completed') + sum('reinspection')) / live) * 100),
        averageRating: round(quality[0]?.averageRating, 2),
        averageDaysToComplete: round(quality[0]?.averageDays, 1),
        reportsCreated,
        defects,
      },
      bySource,
      statusSummary: INSPECTION_STATUSES.map((status) => ({ status, count: statusTotals.get(status) ?? 0 })),
      monthlyTrend,
      engineerPerformance,
      projectPerformance,
      ratingBands: BANDS.map((band, index): RatingBand => ({ band, count: bandCounts.get(index) ?? 0 })),
      defectCategories: defectRows,
      projects,
    };
  }

  /** Inspections per month for the 12 months ending with the current one. The date filter does not apply. */
  private monthlyTrend(now: Date, timezone: string, visible: Prisma.Sql): Promise<MonthlyTrendPoint[]> {
    const firstMonth = monthStartIso(now, timezone, TREND_MONTHS - 1);
    return this.prisma.$queryRaw<MonthlyTrendPoint[]>(Prisma.sql`
      WITH months AS (
        SELECT generate_series(
          ${firstMonth}::timestamp,
          ${firstMonth}::timestamp + make_interval(months => ${TREND_MONTHS - 1}),
          interval '1 month'
        )::date AS month_start
      ),
      placed AS (
        SELECT
          date_trunc('month', COALESCE(i.scheduled_at, i.created_at) AT TIME ZONE ${timezone})::date AS month_start,
          i.source,
          i.status
        FROM inspections i
        WHERE COALESCE(i.scheduled_at, i.created_at) >= (${firstMonth}::timestamp AT TIME ZONE ${timezone}) ${visible}
      )
      SELECT
        to_char(m.month_start, 'YYYY-MM') AS "month",
        COUNT(p.source) FILTER (WHERE p.source = 'B2B'::inspection_source)::int AS "b2b",
        COUNT(p.source) FILTER (WHERE p.source = 'B2C'::inspection_source)::int AS "b2c",
        COUNT(p.source) FILTER (WHERE p.status IN (${statusList(STATUS_BUCKETS.completed)}))::int AS "completed"
      FROM months m
      LEFT JOIN placed p ON p.month_start = m.month_start
      GROUP BY m.month_start
      ORDER BY m.month_start
    `);
  }

  /**
   * Workload and results per engineer. With no filter a Super Admin sees every engineer, idle
   * ones included; otherwise only the engineers who have work inside what is being looked at.
   */
  private engineerPerformance(inView: Prisma.Sql, onlyWithWork: boolean): Promise<EngineerPerformanceRow[]> {
    return this.prisma.$queryRaw<EngineerPerformanceRow[]>(Prisma.sql`
      SELECT
        u.id AS "engineerId",
        u.name AS "name",
        COUNT(i.id) FILTER (WHERE i.status NOT IN (${statusList(STATUS_BUCKETS.cancelled)}))::int AS "assigned",
        COUNT(i.id) FILTER (WHERE i.status IN (${statusList(STATUS_BUCKETS.inProgress)}))::int AS "inProgress",
        COUNT(i.id) FILTER (WHERE i.status IN (${statusList(STATUS_BUCKETS.completed)}))::int AS "completed",
        (AVG(i.overall_rating) FILTER (WHERE i.status IN (${statusList(STATUS_BUCKETS.completed)})))::float8 AS "averageRating"
      FROM users u
      JOIN roles r ON r.id = u.role_id AND r.key = 'ENGINEER'::role_key
      LEFT JOIN inspection_assignments a ON a.engineer_id = u.id AND a.unassigned_at IS NULL
      LEFT JOIN inspections i ON i.id = a.inspection_id ${inView}
      WHERE u.status <> 'DEACTIVATED'::user_status
      GROUP BY u.id, u.name
      ${onlyWithWork ? Prisma.sql`HAVING COUNT(i.id) > 0` : Prisma.empty}
      ORDER BY "completed" DESC, "assigned" DESC, u.name ASC
      LIMIT ${PERFORMANCE_ROWS}
    `);
  }

  private async projectPerformance(user: RequestUser, projectId: string | null, rangeSql: Prisma.Sql): Promise<ProjectPerformanceRow[]> {
    const rows = await this.prisma.$queryRaw<Array<Omit<ProjectPerformanceRow, 'completionPercent'>>>(Prisma.sql`
      SELECT
        p.id AS "projectId",
        p.name AS "name",
        p.city AS "city",
        (SELECT COUNT(*) FROM units pu WHERE pu.project_id = p.id)::int AS "totalUnits",
        COUNT(i.id) FILTER (WHERE i.status NOT IN (${statusList(STATUS_BUCKETS.cancelled)}))::int AS "inspections",
        COUNT(i.id) FILTER (WHERE i.status IN (${statusList(STATUS_BUCKETS.completed)}))::int AS "completed",
        (AVG(i.overall_rating) FILTER (WHERE i.status IN (${statusList(STATUS_BUCKETS.completed)})))::float8 AS "averageRating"
      FROM projects p
      LEFT JOIN units un ON un.project_id = p.id
      LEFT JOIN inspections i ON i.unit_id = un.id ${rangeSql}
      WHERE TRUE ${projectScopeSql(user)} ${projectId ? Prisma.sql`AND p.id = ${projectId}::uuid` : Prisma.empty}
      GROUP BY p.id, p.name, p.city
      ORDER BY "inspections" DESC, p.name ASC
      LIMIT ${PERFORMANCE_ROWS}
    `);
    return rows.map((row) => ({
      ...row,
      completionPercent: row.inspections === 0 ? 0 : Math.round((row.completed / row.inspections) * 100),
    }));
  }

  /** The Admin's home screen. Everything is counted now, not for a period: it is a to-do list first. */
  async adminDashboard(user: RequestUser, now = new Date()): Promise<AdminDashboard> {
    const timezone = this.config.timezone;
    const scope = inspectionScope(user);
    const today = calendarDateIn(now, timezone);
    const dayStart = startOfDayIn(today, timezone);
    const dayEnd = startOfDayIn(addDays(today, 1), timezone);
    const within = (extra: Prisma.InspectionWhereInput): Prisma.InspectionWhereInput => ({ AND: [scope, extra] });

    const [counts, projects, bookings, openReinspections, toReview, unassigned, todayRows, recentReports, upcomingBookings, towerRows] =
      await Promise.all([
        this.prisma.inspection.groupBy({ by: ['source', 'status'], where: scope, _count: { _all: true } }),
        this.prisma.project.count({ where: projectScope(user) }),
        this.prisma.b2cBooking.count({ where: { assignedAdminId: user.id } }),
        this.prisma.inspection.count({
          where: within({ kind: 'REINSPECTION', status: { notIn: ['COMPLETED', 'CANCELLED', 'REINSPECTION_REQUIRED'] } }),
        }),
        this.prisma.inspection.findMany({
          where: within({ status: { in: [...AWAITING_REVIEW] } }),
          orderBy: [{ submittedAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
          take: LIST_SIZE,
          select: inspectionRowSelect,
        }),
        this.prisma.inspection.findMany({
          where: within({ status: 'NOT_ASSIGNED' }),
          orderBy: [{ scheduledAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
          take: LIST_SIZE,
          select: inspectionRowSelect,
        }),
        this.prisma.inspection.findMany({
          where: within({ scheduledAt: { gte: dayStart, lt: dayEnd }, status: { not: 'CANCELLED' } }),
          orderBy: [{ scheduledAt: 'asc' }, { code: 'asc' }],
          take: 12,
          select: inspectionRowSelect,
        }),
        this.prisma.inspectionReport.findMany({
          where: { inspection: scope },
          orderBy: { createdAt: 'desc' },
          take: LIST_SIZE,
          select: { id: true, versionNo: true, status: true, generatedAt: true, createdAt: true, inspection: { select: inspectionRowSelect } },
        }),
        this.prisma.inspection.findMany({
          where: within({ source: 'B2C', scheduledAt: { gte: dayStart }, status: { in: ['NOT_ASSIGNED', 'ASSIGNED', 'IN_PROGRESS'] } }),
          orderBy: [{ scheduledAt: 'asc' }, { code: 'asc' }],
          take: LIST_SIZE,
          select: inspectionRowSelect,
        }),
        // A unit stands where its newest inspection stands, so a re-inspection moves the unit back to "in progress".
        this.prisma.$queryRaw<
          Array<{ projectId: string; name: string; city: string; towerId: string; towerName: string; units: number; inspected: number; inProgress: number; completed: number }>
        >(Prisma.sql`
          SELECT
            p.id AS "projectId", p.name AS "name", p.city AS "city", t.id AS "towerId", t.name AS "towerName",
            COUNT(u.id)::int AS "units",
            COUNT(u.id) FILTER (WHERE li.status IS NOT NULL)::int AS "inspected",
            COUNT(u.id) FILTER (WHERE li.status IN (${statusList(STATUS_BUCKETS.inProgress)}))::int AS "inProgress",
            COUNT(u.id) FILTER (WHERE li.status IN (${statusList(STATUS_BUCKETS.completed)}))::int AS "completed"
          FROM projects p
          JOIN towers t ON t.project_id = p.id
          LEFT JOIN floors f ON f.tower_id = t.id
          LEFT JOIN units u ON u.floor_id = f.id
          LEFT JOIN LATERAL (
            SELECT i.status FROM inspections i
            WHERE i.unit_id = u.id AND i.status <> 'CANCELLED'::inspection_status
            ORDER BY i.sequence_no DESC LIMIT 1
          ) li ON TRUE
          WHERE TRUE ${projectScopeSql(user)}
          GROUP BY p.id, p.name, p.city, t.id, t.name, t.sort_order
          ORDER BY p.name ASC, t.sort_order ASC, t.name ASC
        `),
      ]);

    const bySource: Record<InspectionSource, InspectionCounts> = { B2B: emptyCounts(), B2C: emptyCounts() };
    const byStatus = new Map<InspectionStatus, number>();
    for (const row of counts) {
      const count = row._count._all;
      bySource[row.source].total += count;
      bySource[row.source][STATUS_TO_BUCKET[row.status]] += count;
      byStatus.set(row.status, (byStatus.get(row.status) ?? 0) + count);
    }
    const status = (key: InspectionStatus) => byStatus.get(key) ?? 0;

    const progress = new Map<string, AdminProjectProgress>();
    for (const row of towerRows) {
      let project = progress.get(row.projectId);
      if (!project) {
        project = { projectId: row.projectId, name: row.name, city: row.city, totalUnits: 0, inspections: 0, completed: 0, completionPercent: 0, towers: [] };
        progress.set(row.projectId, project);
      }
      project.totalUnits += row.units;
      project.inspections += row.inspected;
      project.completed += row.completed;
      project.towers.push({ towerId: row.towerId, name: row.towerName, units: row.units, inspected: row.inspected, inProgress: row.inProgress, completed: row.completed });
    }
    for (const project of progress.values()) {
      project.completionPercent = project.totalUnits === 0 ? 0 : Math.round((project.completed / project.totalUnits) * 100);
    }

    return {
      generatedAt: now.toISOString(),
      timezone,
      totals: {
        projects,
        bookings,
        inspections: bySource.B2B.total + bySource.B2C.total,
        unassigned: status('NOT_ASSIGNED'),
        assigned: status('ASSIGNED'),
        inProgress: status('IN_PROGRESS'),
        awaitingReview: status('SUBMITTED') + status('UNDER_REVIEW'),
        completed: status('COMPLETED'),
        openReinspections,
      },
      bySource,
      toReview: toReview.map(toInspectionRow),
      unassigned: unassigned.map(toInspectionRow),
      today: todayRows.map(toInspectionRow),
      recentReports: recentReports.map(
        (report): DashboardReportRow => ({
          id: report.id,
          inspectionId: report.inspection.id,
          inspectionCode: report.inspection.code,
          title: toInspectionRow(report.inspection).title,
          versionNo: report.versionNo,
          status: report.status as ReportStatus,
          generatedAt: report.generatedAt?.toISOString() ?? null,
          createdAt: report.createdAt.toISOString(),
        }),
      ),
      projects: [...progress.values()],
      upcomingBookings: upcomingBookings.map(toInspectionRow),
    };
  }
}
