import type { AdminDashboard, AdminProjectProgress, DashboardInspectionRow } from '@hi/contracts';
import { Building2, CalendarClock, CircleCheckBig, ClipboardCheck, ClipboardList, HardHat, RefreshCw, RotateCcw, UserPlus, type LucideIcon } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { SegmentedBar, type Segment } from '@/components/segmented-bar';
import { BUCKET_STYLE, StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, ErrorNotice } from '@/components/ui/feedback';
import { formatDateTime, formatNumber } from '@/lib/format';
import { APP_NAME, cn } from '@/lib/utils';
import { useAdminDashboard } from '../analytics/analytics-api';
import { useCurrentUser } from '../auth/auth-context';
import { DashboardSkeleton } from '../super-admin/components/dashboard-skeleton';
import { InspectionIdentity, RecentReportsCard } from '../super-admin/components/list-cards';
import { StatTile } from '../super-admin/components/stat-tile';

interface ListCardProps {
  headingId: string;
  title: string;
  description: string;
  rows: DashboardInspectionRow[];
  timezone: string;
  empty: { icon: LucideIcon; title: string; description: string };
  /** Where "See all" leads, when the list can be longer than what is shown. */
  more?: { to: string; label: string };
}

function InspectionListCard({ headingId, title, description, rows, timezone, empty, more }: ListCardProps) {
  return (
    <Card aria-labelledby={headingId}>
      <CardHeader
        headingId={headingId}
        title={title}
        description={description}
        action={
          more && rows.length > 0 ? (
            <Link to={more.to} className="rounded text-sm font-medium text-brand-strong hover:underline">
              {more.label}
            </Link>
          ) : undefined
        }
      />
      {rows.length === 0 ? (
        <CardBody>
          <EmptyState icon={empty.icon} title={empty.title} description={empty.description} />
        </CardBody>
      ) : (
        <ul className="mt-3 divide-y divide-line border-t border-line">
          {rows.map((row) => (
            <li key={row.id} className="px-5 py-3">
              <div className="flex items-start justify-between gap-3">
                <InspectionIdentity row={row} />
                <StatusBadge status={row.status} />
              </div>
              <p className="tabular mt-1.5 text-xs text-muted">
                {row.scheduledAt ? formatDateTime(row.scheduledAt, timezone) : 'No date set'}, {row.engineerName ?? 'no engineer yet'}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ProjectProgressCard({ projects, basePath }: { projects: AdminProjectProgress[]; basePath: string }) {
  return (
    <Card aria-labelledby="project-progress-heading">
      <CardHeader
        headingId="project-progress-heading"
        title="Project progress"
        description="Units by where their newest inspection stands, tower by tower."
      />
      <CardBody>
        {projects.length === 0 ? (
          <EmptyState icon={Building2} title="No projects assigned to you" description="A project appears here when the Super Admin assigns it to you." />
        ) : (
          <ul className="space-y-6">
            {projects.map((project) => (
              <li key={project.projectId}>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="min-w-0 truncate text-sm">
                    <Link to={`${basePath}/b2b-projects/${project.projectId}`} className="rounded font-medium text-ink hover:text-brand-strong hover:underline">
                      {project.name}
                    </Link>
                    <span className="text-muted">, {project.city}</span>
                  </p>
                  <span className="tabular shrink-0 text-sm text-ink-soft">
                    <span className="font-semibold text-ink">{project.completionPercent}%</span> of {formatNumber(project.totalUnits)} units completed
                  </span>
                </div>
                <ul className="mt-3 space-y-3">
                  {project.towers.map((tower) => {
                    const waiting = tower.inspected - tower.inProgress - tower.completed;
                    const segments: Segment[] = [
                      { key: 'completed', label: 'Completed', value: tower.completed, fill: BUCKET_STYLE.completed.fill },
                      { key: 'inProgress', label: 'In progress', value: tower.inProgress, fill: BUCKET_STYLE.inProgress.fill },
                      { key: 'pending', label: 'Not started', value: Math.max(0, waiting) + (tower.units - tower.inspected), fill: BUCKET_STYLE.pending.fill },
                    ];
                    return (
                      <li key={tower.towerId} className="grid grid-cols-1 gap-1.5 sm:grid-cols-[9rem_1fr] sm:items-center sm:gap-3">
                        <span className="truncate text-sm text-ink-soft">{tower.name}</span>
                        <div>
                          <SegmentedBar segments={segments} label={`${tower.name} units by stage`} size="thin" className="h-2.5" />
                          <p className="tabular mt-1 text-xs text-muted">
                            {formatNumber(tower.completed)} completed, {formatNumber(tower.inProgress)} in progress, {formatNumber(segments[2]?.value ?? 0)} not started
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

function Tiles({ data }: { data: AdminDashboard }) {
  const { totals } = data;
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
      <StatTile label="Waiting for review" value={totals.awaitingReview} note="Submitted by engineers" icon={ClipboardCheck} tone="brand" />
      <StatTile label="No engineer yet" value={totals.unassigned} note="Need to be assigned" icon={UserPlus} tone="brand" />
      <StatTile label="Assigned" value={totals.assigned} note="Not started yet" icon={HardHat} tone="leaf" />
      <StatTile label="In progress" value={totals.inProgress} note="Being inspected now" icon={ClipboardList} tone="leaf" />
      <StatTile label="Completed" value={totals.completed} note={`Of ${formatNumber(totals.inspections)} inspections`} icon={CircleCheckBig} tone="leaf" />
      <StatTile label="Re-inspections open" value={totals.openReinspections} note="Requested, not finished" icon={RotateCcw} tone="brand" />
    </div>
  );
}

/** The Admin's home screen: first what is waiting for them, then how their projects are going. */
export function AdminDashboardPage() {
  const user = useCurrentUser();
  const { data, error, isPending, isFetching, refetch } = useAdminDashboard();
  const base = '/admin';

  useEffect(() => {
    document.title = `Dashboard | ${APP_NAME}`;
  }, []);

  const retry = (
    <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
      Try again
    </Button>
  );
  const updatedAt = data
    ? new Intl.DateTimeFormat('en-IN', { timeZone: data.timezone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(data.generatedAt))
    : null;

  return (
    <div>
      <h1 className="text-2xl font-semibold text-ink">Dashboard</h1>
      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted">
        <span>
          {user.name.split(' ')[0]}, this covers your {data ? formatNumber(data.totals.projects) : ''} {data?.totals.projects === 1 ? 'project' : 'projects'} and{' '}
          {data ? formatNumber(data.totals.bookings) : ''} B2C {data?.totals.bookings === 1 ? 'booking' : 'bookings'}.
        </span>
        {updatedAt && (
          <span className="inline-flex items-center gap-1">
            Updated {updatedAt}
            <Button variant="ghost" size="icon" className="size-7" onClick={() => void refetch()} disabled={isFetching} aria-label="Refresh the figures">
              <RefreshCw className={cn('size-3.5', isFetching && 'animate-spin')} aria-hidden="true" />
            </Button>
          </span>
        )}
      </p>

      <div className="mt-6">
        {isPending ? (
          <DashboardSkeleton />
        ) : !data ? (
          <ErrorNotice title="The dashboard could not be loaded" message={error?.message ?? 'Try again in a moment.'} action={retry} />
        ) : (
          <div className="space-y-4">
            {error && <ErrorNotice title="These figures may be out of date" message={`${error.message} Showing the last figures that loaded.`} action={retry} />}
            <Tiles data={data} />
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 [&>div]:min-w-0 [&>div>section]:h-full">
              <div className="lg:col-span-6">
                <InspectionListCard
                  headingId="to-review-heading"
                  title="Waiting for your review"
                  description="Submitted by the engineer. Longest waiting first."
                  rows={data.toReview}
                  timezone={data.timezone}
                  empty={{ icon: ClipboardCheck, title: 'Nothing to review', description: 'An inspection appears here when its engineer submits it.' }}
                  more={{ to: `${base}/inspections?status=SUBMITTED`, label: 'See all' }}
                />
              </div>
              <div className="lg:col-span-6">
                <InspectionListCard
                  headingId="unassigned-heading"
                  title="Needs an engineer"
                  description="Not assigned yet. Soonest inspection date first."
                  rows={data.unassigned}
                  timezone={data.timezone}
                  empty={{ icon: UserPlus, title: 'Every inspection has an engineer', description: 'New units and bookings appear here until you assign them.' }}
                  more={{ to: `${base}/inspections?status=NOT_ASSIGNED`, label: 'Assign engineers' }}
                />
              </div>
              <div className="lg:col-span-6">
                <InspectionListCard
                  headingId="today-heading"
                  title="Today"
                  description="Inspections planned for today, earliest first."
                  rows={data.today}
                  timezone={data.timezone}
                  empty={{ icon: CalendarClock, title: 'Nothing planned for today', description: 'Inspections dated today are listed here with their engineer.' }}
                />
              </div>
              <div className="lg:col-span-6">
                <InspectionListCard
                  headingId="bookings-heading"
                  title="Upcoming B2C bookings"
                  description="Bookings assigned to you, from today onwards."
                  rows={data.upcomingBookings}
                  timezone={data.timezone}
                  empty={{ icon: CalendarClock, title: 'No upcoming bookings', description: 'A B2C booking appears here when it is assigned to you.' }}
                  more={{ to: `${base}/b2c-projects`, label: 'See all' }}
                />
              </div>
              <div className="lg:col-span-7">
                <ProjectProgressCard projects={data.projects} basePath={base} />
              </div>
              <div className="lg:col-span-5">
                <RecentReportsCard rows={data.recentReports} timezone={data.timezone} description="The newest reports of your inspections." />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
