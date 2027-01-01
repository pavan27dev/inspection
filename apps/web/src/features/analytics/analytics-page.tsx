import { analyticsQuerySchema, type AnalyticsQuery, type AnalyticsView, type DefectCategoryRow } from '@hi/contracts';
import { BarChart3, Star, Wrench } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SegmentedBar, SegmentLegend, type Segment } from '@/components/segmented-bar';
import { BUCKET_STYLE, SOURCE_STYLE } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, ErrorNotice } from '@/components/ui/feedback';
import { Select } from '@/components/ui/fields';
import { Label } from '@/components/ui/input';
import { formatDate, formatNumber, formatRating, todayIso } from '@/lib/format';
import { APP_NAME, cn } from '@/lib/utils';
import { useCurrentUser } from '../auth/auth-context';
import { DashboardSkeleton } from '../super-admin/components/dashboard-skeleton';
import { DateRangeFilter } from '../super-admin/components/date-range-filter';
import { MonthlyTrendChart } from '../super-admin/components/monthly-trend-chart';
import { EngineerPerformanceCard, ProjectPerformanceCard } from '../super-admin/components/performance-cards';
import { useAnalytics } from './analytics-api';

const FALLBACK_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** One colour per severity, the same wherever defects are counted. Each is always named beside its colour. */
const SEVERITY = [
  { key: 'significant', label: 'Significant', fill: '#dc3c3d' },
  { key: 'moderate', label: 'Moderate', fill: '#f2a600' },
  { key: 'aesthetic', label: 'Aesthetic', fill: '#7b8a99' },
] as const;

/** Period and filters live in the address bar, so a view survives a reload and can be shared as a link. */
function useAnalyticsQuery(): [AnalyticsQuery, (next: AnalyticsQuery) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = useMemo<AnalyticsQuery>(() => {
    const parsed = analyticsQuerySchema.safeParse(Object.fromEntries(['range', 'from', 'to', 'source', 'projectId'].map((key) => [key, searchParams.get(key) ?? undefined])));
    return parsed.success ? parsed.data : { range: 'all' };
  }, [searchParams]);
  const setQuery = useCallback(
    (next: AnalyticsQuery) => {
      const params = new URLSearchParams();
      if (next.range !== 'all') params.set('range', next.range);
      if (next.range === 'custom' && next.from && next.to) {
        params.set('from', next.from);
        params.set('to', next.to);
      }
      if (next.source) params.set('source', next.source);
      if (next.projectId) params.set('projectId', next.projectId);
      setSearchParams(params);
    },
    [setSearchParams],
  );
  return [query, setQuery];
}

function periodOf(view: AnalyticsView): string {
  const { key, from, to, timezone } = view.range;
  if (key === 'all' || !from || !to) return 'All time';
  const first = formatDate(from, timezone);
  const last = formatDate(new Date(new Date(to).getTime() - 1).toISOString(), timezone);
  return first === last ? first : `${first} to ${last}`;
}

/** One headline figure. `value` is already worded, so "Not rated" reads as itself rather than as a zero. */
function Figure({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <Card className="p-5">
      <h3 className="text-sm font-medium text-muted">{label}</h3>
      <p className="tabular mt-1.5 text-3xl leading-none font-semibold text-ink">{value}</p>
      <p className="mt-2 text-xs text-muted">{note}</p>
    </Card>
  );
}

function StatusCard({ view }: { view: AnalyticsView }) {
  const { totals, bySource } = view;
  const buckets: Segment[] = (['completed', 'inProgress', 'pending', 'reinspection', 'cancelled'] as const).map((bucket) => ({
    key: bucket,
    label: BUCKET_STYLE[bucket].label,
    value: totals[bucket],
    fill: BUCKET_STYLE[bucket].fill,
  }));
  const sources: Segment[] = (['B2B', 'B2C'] as const).map((source) => ({
    key: source,
    label: SOURCE_STYLE[source].label,
    value: bySource[source].total,
    fill: SOURCE_STYLE[source].fill,
  }));
  return (
    <Card aria-labelledby="status-heading" className="flex flex-col">
      <CardHeader headingId="status-heading" title="Where inspections stand" description="Within the selected period." />
      <CardBody className="flex flex-1 flex-col justify-between gap-6">
        <div>
          <h3 className="text-sm font-medium text-ink">By stage</h3>
          <SegmentedBar segments={buckets} label="Inspections by stage" className="mt-2.5" />
          <SegmentLegend segments={buckets} className="mt-3 grid-cols-2" />
        </div>
        <div>
          <h3 className="text-sm font-medium text-ink">B2B and B2C</h3>
          <SegmentedBar segments={sources} label="Inspections by customer type" className="mt-2.5" />
          <SegmentLegend segments={sources} className="mt-3 grid-cols-2" />
        </div>
      </CardBody>
    </Card>
  );
}

function DefectsCard({ rows, total }: { rows: DefectCategoryRow[]; total: number }) {
  const segmentsOf = (row: DefectCategoryRow): Segment[] => SEVERITY.map((severity) => ({ key: severity.key, label: severity.label, value: row[severity.key], fill: severity.fill }));
  return (
    <Card aria-labelledby="defects-heading">
      <CardHeader
        headingId="defects-heading"
        title="Where defects are found"
        description="Checklist parameters with the most defects in approved inspections, by the severity of the check."
      />
      <CardBody>
        {rows.length === 0 ? (
          <EmptyState icon={Wrench} title="No defects recorded" description="Defects are counted here once an inspection that recorded them is approved." />
        ) : (
          <>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft" aria-label="Severity colours">
              {SEVERITY.map((severity) => (
                <li key={severity.key} className="flex items-center gap-1.5">
                  <span className="size-2.5 rounded-sm" style={{ backgroundColor: severity.fill }} aria-hidden="true" />
                  {severity.label}
                </li>
              ))}
            </ul>
            <ul className="mt-4 space-y-3.5">
              {rows.map((row) => (
                <li key={row.parameter}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate font-medium text-ink">{row.parameter}</span>
                    <span className="tabular shrink-0 text-ink-soft">
                      {formatNumber(row.total)} {row.total === 1 ? 'defect' : 'defects'}
                    </span>
                  </div>
                  {/* Bar length compares parameters with each other; its parts show the severities within one. */}
                  <div className="mt-1.5" style={{ width: `${Math.max(6, (row.total / (rows[0]?.total || 1)) * 100)}%` }}>
                    <SegmentedBar segments={segmentsOf(row)} label={`${row.parameter} defects by severity`} size="thin" className="h-2.5" />
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-xs text-muted">{formatNumber(total)} defects in all in this view.</p>
          </>
        )}
      </CardBody>
    </Card>
  );
}

function RatingsCard({ view }: { view: AnalyticsView }) {
  const rated = view.ratingBands.reduce((sum, band) => sum + band.count, 0);
  const most = Math.max(1, ...view.ratingBands.map((band) => band.count));
  return (
    <Card aria-labelledby="ratings-heading">
      <CardHeader headingId="ratings-heading" title="How homes are rated" description="Approved inspections by their rating out of 5 stars." />
      <CardBody>
        {rated === 0 ? (
          <EmptyState icon={Star} title="No ratings yet" description="An inspection is counted here once it is approved." />
        ) : (
          <ul className="space-y-3">
            {[...view.ratingBands].reverse().map((band) => {
              const [low, high] = band.band.split('-');
              return (
                <li key={band.band} className="grid grid-cols-[5.5rem_1fr_2.5rem] items-center gap-3 text-sm">
                  <span className="text-ink-soft">
                    {low} to {high} stars
                  </span>
                  <span className="h-2.5 overflow-hidden rounded-full bg-idle-tint" role="img" aria-label={`${band.count} of ${rated} inspections`}>
                    <span className="block h-full rounded-full bg-amber" style={{ width: `${(band.count / most) * 100}%` }} />
                  </span>
                  <span className="tabular text-right font-medium text-ink">{formatNumber(band.count)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

export function AnalyticsPage() {
  const id = useId();
  const user = useCurrentUser();
  const [query, setQuery] = useAnalyticsQuery();
  const { data, error, isPending, isFetching, isPlaceholderData, refetch } = useAnalytics(query);

  useEffect(() => {
    document.title = `Analytics | ${APP_NAME}`;
  }, []);

  const timezone = data?.range.timezone ?? FALLBACK_TIMEZONE;
  const retry = (
    <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
      Try again
    </Button>
  );
  const defectTotal = data ? data.totals.defects.significant + data.totals.defects.moderate + data.totals.defects.aesthetic : 0;

  return (
    <div>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-ink">Analytics</h1>
          <p className="mt-1 text-sm text-muted">
            {user.role === 'SUPER_ADMIN' ? 'Every project and booking on the platform.' : 'Your projects and the bookings assigned to you.'}
            {data ? ` ${periodOf(data)}.` : ''}
          </p>
        </div>
        <DateRangeFilter value={query} onChange={(next) => setQuery({ ...query, ...next })} today={todayIso(timezone)} />
      </div>

      <div className="mt-4 flex flex-col gap-3 sm:flex-row">
        <div className="sm:w-48">
          <Label htmlFor={`${id}-source`}>Customer type</Label>
          <Select
            id={`${id}-source`}
            className="mt-1.5"
            value={query.source ?? ''}
            onChange={(event) => {
              const source = (event.target.value || undefined) as AnalyticsQuery['source'];
              // A project filter makes no sense for B2C bookings, so it is dropped with them.
              setQuery({ ...query, source, projectId: source === 'B2C' ? undefined : query.projectId });
            }}
          >
            <option value="">B2B and B2C</option>
            <option value="B2B">B2B projects</option>
            <option value="B2C">B2C bookings</option>
          </Select>
        </div>
        <div className="sm:w-72">
          <Label htmlFor={`${id}-project`}>Project</Label>
          <Select
            id={`${id}-project`}
            className="mt-1.5"
            value={query.projectId ?? ''}
            disabled={query.source === 'B2C' || !data || data.projects.length === 0}
            onChange={(event) => setQuery({ ...query, projectId: event.target.value || undefined })}
          >
            <option value="">All projects</option>
            {data?.projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div className="mt-6">
        {isPending ? (
          <DashboardSkeleton />
        ) : !data ? (
          <ErrorNotice title="Analytics could not be loaded" message={error?.message ?? 'Try again in a moment.'} action={retry} />
        ) : (
          <div className="space-y-4">
            {error && <ErrorNotice title="These figures may be out of date" message={`${error.message} Showing the last figures that loaded.`} action={retry} />}
            {data.totals.inspections === 0 && (
              <Card>
                <EmptyState icon={BarChart3} title="No inspections in this view" description="Choose a longer period or clear the filters to see figures." />
              </Card>
            )}
            <div
              className={cn('grid grid-cols-1 gap-4 transition-opacity lg:grid-cols-12 [&>div]:min-w-0 [&>div>section]:h-full', isPlaceholderData && 'opacity-60')}
              aria-busy={isPlaceholderData}
            >
              <div className="grid grid-cols-2 gap-4 lg:col-span-12 lg:grid-cols-6">
                <Figure label="Inspections" value={formatNumber(data.totals.inspections)} note={`${formatNumber(data.totals.cancelled)} cancelled`} />
                <Figure label="Completed" value={formatNumber(data.totals.completed + data.totals.reinspection)} note={`${data.totals.completionPercent}% of those not cancelled`} />
                <Figure
                  label="Average rating"
                  value={data.totals.averageRating === null ? 'Not rated' : formatRating(data.totals.averageRating)}
                  note="Out of 5, approved inspections"
                />
                <Figure
                  label="Days to complete"
                  value={data.totals.averageDaysToComplete === null ? 'No data' : data.totals.averageDaysToComplete < 1 ? 'Under 1' : data.totals.averageDaysToComplete.toFixed(1)}
                  note="Average, from start to approval"
                />
                <Figure label="Defects found" value={formatNumber(defectTotal)} note={`${formatNumber(data.totals.defects.significant)} in significant checks`} />
                <Figure label="Reports created" value={formatNumber(data.totals.reportsCreated)} note="Finished PDF reports" />
              </div>

              <div className="lg:col-span-8">
                <MonthlyTrendChart points={data.monthlyTrend} />
              </div>
              <div className="lg:col-span-4">
                <StatusCard view={data} />
              </div>

              <div className="lg:col-span-6">
                <DefectsCard rows={data.defectCategories} total={defectTotal} />
              </div>
              <div className="lg:col-span-6">
                <RatingsCard view={data} />
              </div>

              <div className={query.source === 'B2C' ? 'lg:col-span-12' : 'lg:col-span-6'}>
                <EngineerPerformanceCard rows={data.engineerPerformance} />
              </div>
              {query.source !== 'B2C' && (
                <div className="lg:col-span-6">
                  <ProjectPerformanceCard rows={data.projectPerformance} />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
