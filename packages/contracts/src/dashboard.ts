import { z } from 'zod';
import type { InspectionSource, InspectionStatus, ProjectType, ReportStatus } from './enums.js';

export const DASHBOARD_RANGES = ['all', 'today', 'week', 'month', 'custom'] as const;
export type DashboardRangeKey = (typeof DASHBOARD_RANGES)[number];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD');

export const dashboardQuerySchema = z
  .object({
    range: z.enum(DASHBOARD_RANGES).default('all'),
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.range !== 'custom') return;
    if (!value.from) ctx.addIssue({ code: 'custom', path: ['from'], message: 'Choose a start date' });
    if (!value.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'Choose an end date' });
    if (value.from && value.to && value.from > value.to) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'End date must be on or after the start date' });
    }
  });
export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;

export interface DashboardRange {
  key: DashboardRangeKey;
  /** Inclusive start, ISO instant. Null when the range is "all". */
  from: string | null;
  /** Exclusive end, ISO instant. Null when the range is "all". */
  to: string | null;
  timezone: string;
}

export interface InspectionCounts {
  total: number;
  pending: number;
  inProgress: number;
  completed: number;
  reinspection: number;
  cancelled: number;
}

export interface DashboardTotals {
  /** Current totals: not affected by the date filter. */
  b2bProjects: number;
  adminUsers: number;
  engineers: number;
  /** Everything below is counted inside the selected range. */
  b2cInspections: number;
  inspections: number;
  completedInspections: number;
  pendingInspections: number;
  inProgressInspections: number;
}

export interface DashboardInspectionRow {
  id: string;
  code: string;
  source: InspectionSource;
  /** Project and unit for B2B, customer name for B2C. */
  title: string;
  subtitle: string | null;
  engineerName: string | null;
  status: InspectionStatus;
  scheduledAt: string | null;
  completedAt: string | null;
  overallRating: number | null;
}

export interface DashboardProjectRow {
  id: string;
  name: string;
  city: string;
  type: ProjectType;
  towers: number;
  units: number;
  createdAt: string;
}

export interface DashboardReportRow {
  id: string;
  inspectionId: string;
  inspectionCode: string;
  title: string;
  versionNo: number;
  status: ReportStatus;
  generatedAt: string | null;
  createdAt: string;
}

export interface EngineerPerformanceRow {
  engineerId: string;
  name: string;
  assigned: number;
  inProgress: number;
  completed: number;
  /** Mean overall rating of completed inspections, or null when none are rated. */
  averageRating: number | null;
}

export interface ProjectPerformanceRow {
  projectId: string;
  name: string;
  city: string;
  totalUnits: number;
  inspections: number;
  completed: number;
  /** Completed inspections as a share of inspections, 0 to 100. */
  completionPercent: number;
  averageRating: number | null;
}

export interface MonthlyTrendPoint {
  /** YYYY-MM in the business timezone. */
  month: string;
  b2b: number;
  b2c: number;
  completed: number;
}

export interface StatusCount {
  status: InspectionStatus;
  count: number;
}

export interface SuperAdminDashboard {
  generatedAt: string;
  range: DashboardRange;
  totals: DashboardTotals;
  bySource: Record<InspectionSource, InspectionCounts>;
  statusSummary: StatusCount[];
  /** Projects onboarded in the selected range, or in the last 30 days when the range is "all". */
  newProjectsCount: number;
  newProjectsPeriod: 'range' | 'last30Days';
  newProjects: DashboardProjectRow[];
  recentInspections: DashboardInspectionRow[];
  pendingInspections: DashboardInspectionRow[];
  completedInspections: DashboardInspectionRow[];
  recentReports: DashboardReportRow[];
  engineerPerformance: EngineerPerformanceRow[];
  projectPerformance: ProjectPerformanceRow[];
  /** Always the 12 months ending with the current month, independent of the range filter. */
  monthlyTrend: MonthlyTrendPoint[];
}
