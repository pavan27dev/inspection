import { dashboardQuerySchema, type DashboardQuery, type SuperAdminDashboard } from '@hi/contracts';
import { Building2, HardHat, House, RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/feedback';
import { formatDate, formatNumber, todayIso } from '@/lib/format';
import { APP_NAME, cn } from '@/lib/utils';
import { DashboardSkeleton } from './components/dashboard-skeleton';
import { DateRangeFilter } from './components/date-range-filter';
import { InspectionOverview } from './components/inspection-overview';
import {
  CompletedInspectionsCard,
  NewProjectsCard,
  PendingInspectionsCard,
  RecentInspectionsCard,
  RecentReportsCard,
} from './components/list-cards';
import { MonthlyTrendChart } from './components/monthly-trend-chart';
import { EngineerPerformanceCard, ProjectPerformanceCard } from './components/performance-cards';
import { SplitCard } from './components/split-card';
import { StatTile } from './components/stat-tile';
import { useSuperAdminDashboard } from './dashboard-api';

/** Used for date-input defaults before the server has told us its business timezone. */
const FALLBACK_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The period filter lives in the address bar, so it survives a reload and can be shared as a link. */
function useDashboardQuery(): [DashboardQuery, (next: DashboardQuery) => void] {
  const [searchParams, setSearchParams] = useSearchParams();

  const query = useMemo<DashboardQuery>(() => {
    const parsed = dashboardQuerySchema.safeParse({
      range: searchParams.get('range') ?? undefined,
      from: searchParams.get('from') ?? undefined,
      to: searchParams.get('to') ?? undefined,
    });
    return parsed.success ? parsed.data : { range: 'all' };
  }, [searchParams]);

  const setQuery = useCallback(
    (next: DashboardQuery) => {
      const params = new URLSearchParams();
      if (next.range !== 'all') params.set('range', next.range);
      if (next.range === 'custom' && next.from && next.to) {
        params.set('from', next.from);
        params.set('to', next.to);
      }
      setSearchParams(params, { replace: false });
    },
    [setSearchParams],
  );

  return [query, setQuery];
}

/** A sentence naming the period, built from the bounds the server actually used. */
function describePeriod(dashboard: SuperAdminDashboard): string {
  const { key, from, to, timezone } = dashboard.range;
  if (key === 'all' || !from || !to) return 'All time';
  const first = formatDate(from, timezone);
  // `to` is exclusive: the last day covered is the one before it.
  const last = formatDate(new Date(new Date(to).getTime() - 1).toISOString(), timezone);
  if (key === 'today') return `Today, ${first}`;
  return first === last ? first : `${first} to ${last}`;
}

export function DashboardPage() {
  const [query, setQuery] = useDashboardQuery();
  const { data, error, isPending, isFetching, isPlaceholderData, refetch } = useSuperAdminDashboard(query);

  useEffect(() => {
    document.title = `Home | ${APP_NAME}`;
  }, []);

  const timezone = data?.range.timezone ?? FALLBACK_TIMEZONE;
  const periodLabel = data ? describePeriod(data) : '';
  const updatedAt = data
    ? new Intl.DateTimeFormat('en-IN', { timeZone: timezone, hour: 'numeric', minute: '2-digit', hour12: true }).format(
        new Date(data.generatedAt),
      )
    : null;

  return (
    <div>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-ink">Home</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted">
            <span>Every project, booking and inspection on the platform.</span>
            {updatedAt && (
              <span className="inline-flex items-center gap-1">
                Updated {updatedAt}
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  onClick={() => void refetch()}
                  disabled={isFetching}
                  aria-label="Refresh the figures"
                >
                  <RefreshCw className={cn('size-3.5', isFetching && 'animate-spin')} aria-hidden="true" />
                </Button>
              </span>
            )}
          </p>
        </div>
        <DateRangeFilter value={query} onChange={setQuery} today={todayIso(timezone)} />
      </div>

      <div className="mt-6">
        {isPending ? (
          <DashboardSkeleton />
        ) : !data ? (
          <ErrorNotice
            title="The dashboard could not be loaded"
            message={error?.message ?? 'Try again in a moment.'}
            action={
              <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
                Try again
              </Button>
            }
          />
        ) : (
          <div className="space-y-4">
            {error && (
              <ErrorNotice
                title="These figures may be out of date"
                message={`${error.message} Showing the last figures that loaded.`}
                action={
                  <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
                    Try again
                  </Button>
                }
              />
            )}

            {/* Dimmed while a newly chosen period is loading over the previous figures. */}
            <div
              className={cn(
                // min-w-0 lets long names truncate instead of widening the page; h-full evens out card heights per row.
                'grid grid-cols-1 gap-4 transition-opacity lg:grid-cols-12 [&>div]:min-w-0 [&>div>section]:h-full',
                isPlaceholderData && 'opacity-60',
              )}
              aria-busy={isPlaceholderData}
            >
              <div className="lg:col-span-8">
                <InspectionOverview dashboard={data} periodLabel={periodLabel} />
              </div>

              <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:col-span-4">
                <StatTile
                  label="B2B projects"
                  value={data.totals.b2bProjects}
                  note={`${formatNumber(data.newProjectsCount)} onboarded ${
                    data.newProjectsPeriod === 'last30Days' ? 'in the last 30 days' : 'in this period'
                  }`}
                  icon={Building2}
                  tone="brand"
                />
                <StatTile
                  label="B2C inspections"
                  value={data.totals.b2cInspections}
                  note={`${formatNumber(data.bySource.B2C.completed)} completed`}
                  icon={House}
                  tone="leaf"
                />
                <StatTile
                  label="Admin users"
                  value={data.totals.adminUsers}
                  note="Active and invited"
                  icon={ShieldCheck}
                  tone="brand"
                />
                <StatTile
                  label="Engineers"
                  value={data.totals.engineers}
                  note="Active and invited"
                  icon={HardHat}
                  tone="leaf"
                />
              </div>

              <div className="lg:col-span-8">
                <MonthlyTrendChart points={data.monthlyTrend} />
              </div>
              <div className="lg:col-span-4">
                <SplitCard dashboard={data} />
              </div>

              <div className="lg:col-span-6">
                <EngineerPerformanceCard rows={data.engineerPerformance} />
              </div>
              <div className="lg:col-span-6">
                <ProjectPerformanceCard rows={data.projectPerformance} />
              </div>

              <div className="lg:col-span-12">
                <RecentInspectionsCard rows={data.recentInspections} timezone={timezone} />
              </div>

              <div className="lg:col-span-6">
                <PendingInspectionsCard rows={data.pendingInspections} timezone={timezone} />
              </div>
              <div className="lg:col-span-6">
                <CompletedInspectionsCard rows={data.completedInspections} timezone={timezone} />
              </div>

              <div className="lg:col-span-6">
                <RecentReportsCard rows={data.recentReports} timezone={timezone} />
              </div>
              <div className="lg:col-span-6">
                <NewProjectsCard
                  rows={data.newProjects}
                  count={data.newProjectsCount}
                  period={data.newProjectsPeriod}
                  timezone={timezone}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
