import { Inject, Injectable } from '@nestjs/common';
import {
  INSPECTION_STATUSES,
  STATUS_BUCKETS,
  STATUS_TO_BUCKET,
  type DashboardInspectionRow,
  type DashboardQuery,
  type DashboardReportRow,
  type EngineerPerformanceRow,
  type InspectionCounts,
  type InspectionSource,
  type InspectionStatus,
  type MonthlyTrendPoint,
  type ProjectPerformanceRow,
  type ProjectType,
  type ReportStatus,
  type SuperAdminDashboard,
} from '@hi/contracts';
import { AppException } from '../../common/app.exception.js';
import { monthStartIso, resolveRange, type ResolvedRange } from '../../common/utils/date-range.js';
import { AppConfig } from '../../config/app-config.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { publishedRating } from '../scoring/scoring.js';

const LIST_SIZE = 6;
const PERFORMANCE_ROWS = 10;
const TREND_MONTHS = 12;
const NEW_PROJECT_FALLBACK_DAYS = 30;

/** The relations needed to describe an inspection in a list row. */
export const inspectionRowSelect = {
  id: true,
  code: true,
  source: true,
  status: true,
  scheduledAt: true,
  completedAt: true,
  overallRating: true,
  unit: {
    select: {
      unitNumber: true,
      project: { select: { name: true } },
      floor: { select: { tower: { select: { name: true } } } },
    },
  },
  booking: {
    select: { locality: true, city: true, customer: { select: { name: true } } },
  },
  assignments: {
    where: { unassignedAt: null },
    take: 1,
    select: { engineer: { select: { name: true } } },
  },
} satisfies Prisma.InspectionSelect;

type InspectionRowRecord = Prisma.InspectionGetPayload<{ select: typeof inspectionRowSelect }>;

const emptyCounts = (): InspectionCounts => ({
  total: 0,
  pending: 0,
  inProgress: 0,
  completed: 0,
  reinspection: 0,
  cancelled: 0,
});

/** A status list as SQL enum literals, taken from the shared bucket map. */
export const statusList = (statuses: readonly InspectionStatus[]) =>
  Prisma.join(statuses.map((status) => Prisma.sql`${status}::inspection_status`));

@Injectable()
export class DashboardService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AppConfig) private readonly config: AppConfig,
  ) {}

  async getSuperAdminDashboard(query: DashboardQuery, now = new Date()): Promise<SuperAdminDashboard> {
    const timezone = this.config.timezone;
    let range: ResolvedRange;
    try {
      range = resolveRange(query, now, timezone);
    } catch (error) {
      if (error instanceof RangeError) {
        throw AppException.validation([{ path: 'from', message: error.message }]);
      }
      throw error;
    }

    const inRange = this.inspectionWhere(range);
    const newProjectsPeriod = range.from ? ('range' as const) : ('last30Days' as const);
    const newProjectsWhere: Prisma.ProjectWhereInput =
      range.from && range.to
        ? { createdAt: { gte: range.from, lt: range.to } }
        : { createdAt: { gte: new Date(now.getTime() - NEW_PROJECT_FALLBACK_DAYS * 86_400_000) } };

    const [
      countsBySourceAndStatus,
      projectTotal,
      adminUsers,
      engineers,
      newProjectsCount,
      newProjects,
      recentInspections,
      pendingInspections,
      completedInspections,
      recentReports,
      engineerPerformance,
      projectPerformance,
      monthlyTrend,
    ] = await Promise.all([
      this.prisma.inspection.groupBy({
        by: ['source', 'status'],
        where: inRange,
        _count: { _all: true },
      }),
      this.prisma.project.count(),
      this.prisma.user.count({ where: { status: { not: 'DEACTIVATED' }, role: { key: 'ADMIN' } } }),
      this.prisma.user.count({ where: { status: { not: 'DEACTIVATED' }, role: { key: 'ENGINEER' } } }),
      this.prisma.project.count({ where: newProjectsWhere }),
      this.prisma.project.findMany({
        where: newProjectsWhere,
        orderBy: { createdAt: 'desc' },
        take: LIST_SIZE,
        select: {
          id: true,
          name: true,
          city: true,
          type: true,
          createdAt: true,
          _count: { select: { towers: true, units: true } },
        },
      }),
      this.prisma.inspection.findMany({
        where: inRange,
        orderBy: { updatedAt: 'desc' },
        take: LIST_SIZE,
        select: inspectionRowSelect,
      }),
      this.prisma.inspection.findMany({
        where: { AND: [inRange, { status: { in: [...STATUS_BUCKETS.pending] } }] },
        // Soonest first; unscheduled inspections go last.
        orderBy: [{ scheduledAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
        take: LIST_SIZE,
        select: inspectionRowSelect,
      }),
      this.prisma.inspection.findMany({
        where: { AND: [inRange, { status: { in: [...STATUS_BUCKETS.completed] } }] },
        orderBy: [{ completedAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
        take: LIST_SIZE,
        select: inspectionRowSelect,
      }),
      this.prisma.inspectionReport.findMany({
        where: this.reportWhere(range),
        orderBy: { createdAt: 'desc' },
        take: LIST_SIZE,
        select: {
          id: true,
          versionNo: true,
          status: true,
          generatedAt: true,
          createdAt: true,
          inspection: { select: inspectionRowSelect },
        },
      }),
      this.engineerPerformance(range),
      this.projectPerformance(range),
      this.monthlyTrend(now, timezone),
    ]);

    const bySource: Record<InspectionSource, InspectionCounts> = { B2B: emptyCounts(), B2C: emptyCounts() };
    const statusTotals = new Map<InspectionStatus, number>(INSPECTION_STATUSES.map((status) => [status, 0]));
    for (const row of countsBySourceAndStatus) {
      const count = row._count._all;
      const source = bySource[row.source];
      source.total += count;
      source[STATUS_TO_BUCKET[row.status]] += count;
      statusTotals.set(row.status, (statusTotals.get(row.status) ?? 0) + count);
    }

    return {
      generatedAt: now.toISOString(),
      range: {
        key: range.key,
        from: range.from?.toISOString() ?? null,
        to: range.to?.toISOString() ?? null,
        timezone,
      },
      totals: {
        b2bProjects: projectTotal,
        adminUsers,
        engineers,
        b2cInspections: bySource.B2C.total,
        inspections: bySource.B2B.total + bySource.B2C.total,
        completedInspections: bySource.B2B.completed + bySource.B2C.completed,
        pendingInspections: bySource.B2B.pending + bySource.B2C.pending,
        inProgressInspections: bySource.B2B.inProgress + bySource.B2C.inProgress,
      },
      bySource,
      statusSummary: INSPECTION_STATUSES.map((status) => ({ status, count: statusTotals.get(status) ?? 0 })),
      newProjectsCount,
      newProjectsPeriod,
      newProjects: newProjects.map((project) => ({
        id: project.id,
        name: project.name,
        city: project.city,
        type: project.type as ProjectType,
        towers: project._count.towers,
        units: project._count.units,
        createdAt: project.createdAt.toISOString(),
      })),
      recentInspections: recentInspections.map(toInspectionRow),
      pendingInspections: pendingInspections.map(toInspectionRow),
      completedInspections: completedInspections.map(toInspectionRow),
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
      engineerPerformance,
      projectPerformance,
      monthlyTrend,
    };
  }

  /**
   * An inspection belongs to a period by its inspection date. One that is not
   * scheduled yet is placed by the date it was created.
   */
  private inspectionWhere(range: ResolvedRange): Prisma.InspectionWhereInput {
    if (!range.from || !range.to) return {};
    const window = { gte: range.from, lt: range.to };
    return { OR: [{ scheduledAt: window }, { scheduledAt: null, createdAt: window }] };
  }

  /** Same rule as inspectionWhere, for raw SQL joined on alias `i`. */
  private inspectionSqlCondition(range: ResolvedRange): Prisma.Sql {
    if (!range.from || !range.to) return Prisma.empty;
    return Prisma.sql`AND COALESCE(i.scheduled_at, i.created_at) >= ${range.from} AND COALESCE(i.scheduled_at, i.created_at) < ${range.to}`;
  }

  private reportWhere(range: ResolvedRange): Prisma.InspectionReportWhereInput {
    if (!range.from || !range.to) return {};
    const window = { gte: range.from, lt: range.to };
    return { OR: [{ generatedAt: window }, { generatedAt: null, createdAt: window }] };
  }

  /** Workload and results per engineer, from their active assignments. Cancelled inspections are not workload. */
  private engineerPerformance(range: ResolvedRange): Promise<EngineerPerformanceRow[]> {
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
      LEFT JOIN inspections i ON i.id = a.inspection_id ${this.inspectionSqlCondition(range)}
      WHERE u.status <> 'DEACTIVATED'::user_status
      GROUP BY u.id, u.name
      ORDER BY "completed" DESC, "assigned" DESC, u.name ASC
      LIMIT ${PERFORMANCE_ROWS}
    `);
  }

  private async projectPerformance(range: ResolvedRange): Promise<ProjectPerformanceRow[]> {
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
      LEFT JOIN inspections i ON i.unit_id = un.id ${this.inspectionSqlCondition(range)}
      GROUP BY p.id, p.name, p.city
      ORDER BY "inspections" DESC, p.name ASC
      LIMIT ${PERFORMANCE_ROWS}
    `);

    return rows.map((row) => ({
      ...row,
      completionPercent: row.inspections === 0 ? 0 : Math.round((row.completed / row.inspections) * 100),
    }));
  }

  /** Inspections per month for the 12 months ending with the current one, in the business timezone. */
  private monthlyTrend(now: Date, timezone: string): Promise<MonthlyTrendPoint[]> {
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
        WHERE COALESCE(i.scheduled_at, i.created_at) >= (${firstMonth}::timestamp AT TIME ZONE ${timezone})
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
}

export function toInspectionRow(record: InspectionRowRecord): DashboardInspectionRow {
  let title = record.code;
  let subtitle: string | null = null;

  if (record.unit) {
    title = record.unit.project.name;
    subtitle = `${record.unit.floor.tower.name}, unit ${record.unit.unitNumber}`;
  } else if (record.booking) {
    title = record.booking.customer.name;
    subtitle = [record.booking.locality, record.booking.city].filter(Boolean).join(', ') || null;
  }

  return {
    id: record.id,
    code: record.code,
    source: record.source as InspectionSource,
    title,
    subtitle,
    engineerName: record.assignments[0]?.engineer.name ?? null,
    status: record.status as InspectionStatus,
    scheduledAt: record.scheduledAt?.toISOString() ?? null,
    completedAt: record.completedAt?.toISOString() ?? null,
    overallRating: publishedRating(record.status, record.overallRating),
  };
}
