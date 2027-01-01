import { type InspectionListItem, type InspectionStatus } from '@hi/contracts';
import { ChevronRight, ClipboardList } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Stars } from '@/components/stars';
import { SourceTag, StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { Pagination } from '@/components/ui/pagination';
import { formatDateTime } from '@/lib/format';
import { lastPlace } from '@/lib/resume';
import { APP_NAME, cn } from '@/lib/utils';
import { useChecklistProgress } from '../checklist/checklist-api';
import { ContinueLink, usablePlace } from '../checklist/continue-link';
import { inspectionSubject } from '../inspections/inspection-bits';
import { useInspections } from '../inspections/inspections-api';
import { useTimezone } from '../shell/area';

const TABS: Array<{ status: InspectionStatus | ''; label: string; empty: string }> = [
  { status: 'ASSIGNED', label: 'To start', empty: 'Inspections assigned to you appear here until you start them.' },
  { status: 'IN_PROGRESS', label: 'In progress', empty: 'Inspections you have started, or that were sent back to you, appear here.' },
  { status: 'SUBMITTED', label: 'Submitted', empty: 'Inspections waiting for review appear here.' },
  { status: 'COMPLETED', label: 'Completed', empty: 'Inspections that were reviewed and approved appear here.' },
  { status: '', label: 'All', empty: 'You have no inspections yet. You are notified when one is assigned to you.' },
];
const PAGE_SIZE = 20;

function where(item: InspectionListItem): string {
  if (item.b2c) return [item.b2c.address, item.b2c.locality, item.b2c.city].filter(Boolean).join(', ');
  return item.b2b ? `${item.b2b.towerName}, floor ${item.b2b.floorNumber}, unit ${item.b2b.unitNumber}` : '';
}

/** The engineer's own work, grouped by what needs doing next. Built for a phone held in one hand. */
export function MyInspectionsPage() {
  const timezone = useTimezone();
  const [status, setStatus] = useState<InspectionStatus | ''>('ASSIGNED');
  const [page, setPage] = useState(1);
  const { data, error, isPending, isFetching, isPlaceholderData, refetch } = useInspections({
    page,
    limit: PAGE_SIZE,
    status: status || undefined,
  });

  useEffect(() => {
    document.title = `My inspections | ${APP_NAME}`;
  }, []);

  // The space and question last worked on, offered only while that inspection is still open for work.
  const [remembered] = useState(lastPlace);
  const rememberedProgress = useChecklistProgress(remembered?.inspectionId ?? '', remembered !== null);
  const place = usablePlace(remembered, rememberedProgress.data);

  const rows = data?.data ?? [];
  const tab = TABS.find((item) => item.status === status) ?? TABS[0]!;

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-2xl font-semibold text-ink">My inspections</h1>
      <p className="mt-1 text-sm text-muted">Only the inspections assigned to you.</p>

      {place && <ContinueLink place={place} showInspection className="mt-4" />}

      <div className="mt-5 overflow-x-auto">
        <div role="radiogroup" aria-label="Show" className="flex w-max min-w-full gap-1 rounded-lg border border-line bg-surface p-1">
          {TABS.map((item) => {
            const active = item.status === status;
            return (
              <button
                key={item.label}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setStatus(item.status);
                  setPage(1);
                }}
                className={cn(
                  'h-9 flex-1 rounded-md px-3 text-sm whitespace-nowrap transition-colors',
                  active ? 'bg-brand font-medium text-white' : 'text-ink-soft hover:bg-idle-tint',
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <Card className="mt-4">
        {isPending ? (
          <div className="divide-y divide-line" role="status" aria-label="Loading inspections">
            {Array.from({ length: 3 }, (_, index) => (
              <div key={index} className="space-y-2 px-5 py-4">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-64 max-w-full" />
              </div>
            ))}
          </div>
        ) : !data ? (
          <div className="p-5">
            <ErrorNotice
              title="Your inspections could not be loaded"
              message={error?.message ?? 'Try again in a moment.'}
              action={
                <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
                  Try again
                </Button>
              }
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={ClipboardList} title={`Nothing under ${tab.label}`} description={tab.empty} />
        ) : (
          <div className={cn('transition-opacity', isPlaceholderData && 'opacity-60')} aria-busy={isPlaceholderData}>
            <ul className="divide-y divide-line">
              {rows.map((row) => {
                const subject = inspectionSubject(row);
                return (
                  <li key={row.id}>
                    <Link to={`/engineer/inspections/${row.id}`} className="group flex items-center gap-3 px-4 py-4 hover:bg-sunken sm:px-5">
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2">
                          <span className="tabular text-sm font-semibold text-ink group-hover:text-brand-strong">{row.code}</span>
                          <SourceTag source={row.source} />
                          {row.kind === 'REINSPECTION' && (
                            <span className="rounded bg-violet-tint px-1.5 py-px text-[11px] font-medium text-violet-strong">Re-inspection</span>
                          )}
                          <StatusBadge status={row.status} />
                        </p>
                        <p className="mt-1 truncate text-sm text-ink-soft">{subject.title}</p>
                        <p className="truncate text-xs text-muted">{where(row)}</p>
                        <p className="tabular mt-1 text-xs text-ink-soft">{formatDateTime(row.scheduledAt, timezone)}</p>
                        {row.status === 'COMPLETED' && <Stars rating={row.overallRating} className="mt-1.5" />}
                      </div>
                      <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
            <Pagination meta={data.meta} count={rows.length} onPage={setPage} />
          </div>
        )}
      </Card>
    </div>
  );
}
