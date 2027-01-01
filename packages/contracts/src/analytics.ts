import { z } from 'zod';
import {
  DASHBOARD_RANGES,
  type DashboardInspectionRow,
  type DashboardRange,
  type DashboardReportRow,
  type EngineerPerformanceRow,
  type InspectionCounts,
  type MonthlyTrendPoint,
  type ProjectPerformanceRow,
  type StatusCount,
} from './dashboard.js';
import type { InspectionSource } from './enums.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD');

export const analyticsQuerySchema = z
  .object({
    range: z.enum(DASHBOARD_RANGES).default('all'),
    from: isoDate.optional(),
    to: isoDate.optional(),
    source: z.enum(['B2B', 'B2C']).optional(),
    projectId: z.string().uuid().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.range !== 'custom') return;
    if (!value.from) ctx.addIssue({ code: 'custom', path: ['from'], message: 'Choose a start date' });
    if (!value.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'Choose an end date' });
    if (value.from && value.to && value.from > value.to) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'End date must be on or after the start date' });
    }
  });
export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;

/** Defects recorded in approved inspections, by the severity the checklist gives the question. */
export interface DefectCounts {
  significant: number;
  moderate: number;
  aesthetic: number;
}

export interface DefectCategoryRow extends DefectCounts {
  /** The checklist's parameter, for example "Flooring". */
  parameter: string;
  total: number;
}

export interface RatingBand {
  /** "0-1", "1-2" ... "4-5". An inspection rated exactly 5 falls in "4-5". */
  band: string;
  count: number;
}

export interface AnalyticsTotals {
  inspections: number;
  completed: number;
  pending: number;
  inProgress: number;
  reinspection: number;
  cancelled: number;
  /** Completed (including those sent for re-inspection) as a share of inspections that were not cancelled, 0 to 100. */
  completionPercent: number;
  /** Mean rating of approved inspections, or null when there are none. */
  averageRating: number | null;
  /** Mean number of days from the engineer starting to the office approving, or null when there are none. */
  averageDaysToComplete: number | null;
  reportsCreated: number;
  defects: DefectCounts;
}

export interface AnalyticsProjectOption {
  id: string;
  name: string;
}

/** Everything the Analytics screen shows. An Admin gets the same shape, limited to their projects and bookings. */
export interface AnalyticsView {
  generatedAt: string;
  range: DashboardRange;
  filter: { source: InspectionSource | null; projectId: string | null };
  totals: AnalyticsTotals;
  bySource: Record<InspectionSource, InspectionCounts>;
  statusSummary: StatusCount[];
  /** The last 12 months. Not affected by the date filter. */
  monthlyTrend: MonthlyTrendPoint[];
  engineerPerformance: EngineerPerformanceRow[];
  projectPerformance: ProjectPerformanceRow[];
  ratingBands: RatingBand[];
  /** The checklist parameters with the most defects, most first. */
  defectCategories: DefectCategoryRow[];
  /** Projects the viewer can filter by. */
  projects: AnalyticsProjectOption[];
}

export interface TowerProgressRow {
  towerId: string;
  name: string;
  units: number;
  /** Units with an inspection that is not cancelled. */
  inspected: number;
  inProgress: number;
  completed: number;
}

export interface AdminProjectProgress {
  projectId: string;
  name: string;
  city: string;
  totalUnits: number;
  inspections: number;
  completed: number;
  completionPercent: number;
  towers: TowerProgressRow[];
}

export interface AdminDashboardTotals {
  projects: number;
  bookings: number;
  inspections: number;
  /** No engineer yet. */
  unassigned: number;
  /** Assigned and not started. */
  assigned: number;
  inProgress: number;
  /** Submitted by the engineer and waiting for the office. */
  awaitingReview: number;
  completed: number;
  /** Re-inspections that are not finished or cancelled. */
  openReinspections: number;
}

/** The Admin's home screen: only their projects and the bookings assigned to them. */
export interface AdminDashboard {
  generatedAt: string;
  timezone: string;
  totals: AdminDashboardTotals;
  bySource: Record<InspectionSource, InspectionCounts>;
  toReview: DashboardInspectionRow[];
  unassigned: DashboardInspectionRow[];
  today: DashboardInspectionRow[];
  recentReports: DashboardReportRow[];
  projects: AdminProjectProgress[];
  upcomingBookings: DashboardInspectionRow[];
}
