import type { InspectionCounts, InspectionSource, StatusBucket, SuperAdminDashboard } from '@hi/contracts';
import { SegmentedBar, SegmentLegend, type Segment } from '@/components/segmented-bar';
import { BUCKET_STYLE, SOURCE_STYLE } from '@/components/status';
import { Card } from '@/components/ui/card';
import { formatNumber } from '@/lib/format';

const BUCKET_ORDER: StatusBucket[] = ['pending', 'inProgress', 'completed', 'reinspection', 'cancelled'];

function toSegments(counts: Pick<InspectionCounts, StatusBucket>): Segment[] {
  return BUCKET_ORDER.map((bucket) => ({
    key: bucket,
    label: BUCKET_STYLE[bucket].label,
    value: counts[bucket],
    fill: BUCKET_STYLE[bucket].fill,
  }));
}

function sumCounts(a: InspectionCounts, b: InspectionCounts): InspectionCounts {
  return {
    total: a.total + b.total,
    pending: a.pending + b.pending,
    inProgress: a.inProgress + b.inProgress,
    completed: a.completed + b.completed,
    reinspection: a.reinspection + b.reinspection,
    cancelled: a.cancelled + b.cancelled,
  };
}

function SourceRow({ source, counts }: { source: InspectionSource; counts: InspectionCounts }) {
  const parts = [
    `${formatNumber(counts.pending)} pending`,
    `${formatNumber(counts.inProgress)} in progress`,
    `${formatNumber(counts.completed)} completed`,
  ];
  return (
    <div className="grid grid-cols-[3.5rem_1fr] items-center gap-x-4 gap-y-1.5 sm:grid-cols-[3.5rem_4rem_1fr_auto]">
      <span className="flex items-center gap-1.5 text-sm font-medium text-ink">
        <span className={`size-2 rounded-full ${SOURCE_STYLE[source].dot}`} aria-hidden="true" />
        {source}
      </span>
      <span className="tabular text-sm font-semibold text-ink sm:text-right">{formatNumber(counts.total)}</span>
      <SegmentedBar
        size="thin"
        segments={toSegments(counts)}
        label={`${source} inspections by status`}
        className="col-span-2 sm:col-span-1"
      />
      <span className="tabular col-span-2 text-xs text-muted sm:col-span-1 sm:w-64 sm:text-right">{parts.join(', ')}</span>
    </div>
  );
}

/**
 * The lead panel: every inspection in the period as one bar from pending to completed,
 * then the same split for B2B and B2C. It carries four of the headline figures
 * (total, pending, in progress, completed) in a form that also shows their proportions.
 */
export function InspectionOverview({ dashboard, periodLabel }: { dashboard: SuperAdminDashboard; periodLabel: string }) {
  const all = sumCounts(dashboard.bySource.B2B, dashboard.bySource.B2C);
  const segments = toSegments(all);

  return (
    <Card aria-labelledby="overview-heading" className="p-5 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <div>
          <h2 id="overview-heading" className="text-sm font-medium text-muted">
            Total inspections
          </h2>
          <p className="tabular mt-1 text-5xl leading-none font-semibold tracking-tight text-ink">
            {formatNumber(all.total)}
          </p>
        </div>
        <p className="text-sm text-muted">{periodLabel}</p>
      </div>

      <SegmentedBar segments={segments} label="Inspections by status" className="mt-5" />
      <SegmentLegend segments={segments} className="mt-4 grid-cols-2 sm:grid-cols-3 xl:grid-cols-5" />

      <div className="mt-6 space-y-3 border-t border-line pt-5">
        <SourceRow source="B2B" counts={dashboard.bySource.B2B} />
        <SourceRow source="B2C" counts={dashboard.bySource.B2C} />
      </div>
    </Card>
  );
}
