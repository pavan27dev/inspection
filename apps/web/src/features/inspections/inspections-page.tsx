import {
  ASSIGNABLE_STATUSES,
  INSPECTION_SOURCES,
  INSPECTION_STATUS_LABELS,
  INSPECTION_STATUSES,
  type InspectionListItem,
  type InspectionSource,
  type InspectionStatus,
} from '@hi/contracts';
import { ClipboardList, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Rating, StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { Select } from '@/components/ui/fields';
import { Input, Label } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { SearchInput } from '@/components/ui/search-input';
import { formatDateTime } from '@/lib/format';
import { APP_NAME, cn } from '@/lib/utils';
import { useCurrentUser } from '../auth/auth-context';
import { useAreaPath, useTimezone } from '../shell/area';
import { AssignDialog } from './assign-dialog';
import { InspectionIdentity } from './inspection-bits';
import { useInspections } from './inspections-api';

const PAGE_SIZE = 25;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isAssignable = (status: InspectionStatus) => (ASSIGNABLE_STATUSES as readonly string[]).includes(status);

interface Filters {
  q: string;
  source: InspectionSource | '';
  status: InspectionStatus | '';
  from: string;
  to: string;
  page: number;
}

/** Filters live in the address bar, so a reload or a shared link shows the same list. */
function useFilters(): [Filters, (patch: Partial<Filters>) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo<Filters>(() => {
    const source = searchParams.get('source') ?? '';
    const status = searchParams.get('status') ?? '';
    const from = searchParams.get('from') ?? '';
    const to = searchParams.get('to') ?? '';
    const page = Number(searchParams.get('page') ?? '1');
    return {
      q: searchParams.get('q') ?? '',
      source: (INSPECTION_SOURCES as readonly string[]).includes(source) ? (source as InspectionSource) : '',
      status: (INSPECTION_STATUSES as readonly string[]).includes(status) ? (status as InspectionStatus) : '',
      from: DATE.test(from) ? from : '',
      to: DATE.test(to) ? to : '',
      page: Number.isInteger(page) && page > 0 ? page : 1,
    };
  }, [searchParams]);

  const update = useCallback(
    (patch: Partial<Filters>) => {
      const next = { ...filters, page: 1, ...patch };
      const params = new URLSearchParams();
      for (const key of ['q', 'source', 'status', 'from', 'to'] as const) {
        if (next[key]) params.set(key, next[key]);
      }
      if (next.page > 1) params.set('page', String(next.page));
      setSearchParams(params, { replace: true });
    },
    [filters, setSearchParams],
  );
  return [filters, update];
}

const SOURCE_FILTERS: Array<{ value: Filters['source']; label: string }> = [
  { value: '', label: 'All' },
  { value: 'B2B', label: 'B2B' },
  { value: 'B2C', label: 'B2C' },
];

/** The same list, narrowed for the Admin's "Assign engineers" and "Re-inspections" screens. */
const VIEWS = {
  all: { title: 'All inspections', lead: null, status: undefined, kind: undefined },
  unassigned: { title: 'Assign engineers', lead: 'Inspections that have no engineer yet. Tick several of one project to assign them together.', status: 'NOT_ASSIGNED', kind: undefined },
  reinspections: { title: 'Re-inspections', lead: 'Inspections requested again after the first one was approved, newest first.', status: undefined, kind: 'REINSPECTION' },
} as const;

export function InspectionsPage({ view = 'all' }: { view?: keyof typeof VIEWS }) {
  const preset = VIEWS[view];
  const user = useCurrentUser();
  const area = useAreaPath();
  const timezone = useTimezone();
  const [filters, update] = useFilters();
  const [assigning, setAssigning] = useState<InspectionListItem[] | null>(null);
  const canAssign = user.role === 'SUPER_ADMIN' || user.role === 'ADMIN';

  // An end date before the start date would match nothing; the list waits until the range makes sense.
  const rangeInvalid = Boolean(filters.from && filters.to && filters.from > filters.to);
  const { data, error, isPending, isFetching, isPlaceholderData, refetch } = useInspections(
    {
      page: filters.page,
      limit: PAGE_SIZE,
      q: filters.q || undefined,
      source: filters.source || undefined,
      status: preset.status ?? (filters.status || undefined),
      kind: preset.kind,
      from: filters.from || undefined,
      to: filters.to || undefined,
    },
    !rangeInvalid,
  );

  useEffect(() => {
    document.title = `${preset.title} | ${APP_NAME}`;
  }, [preset.title]);
  useEffect(() => {
    if (data && !isPlaceholderData && filters.page > data.meta.totalPages) update({ page: data.meta.totalPages });
  }, [data, isPlaceholderData, filters.page, update]);

  const onSearch = useCallback((q: string) => update({ q }), [update]);
  const filtered = Boolean(filters.q || filters.source || filters.status || filters.from || filters.to);
  const rows = data?.data ?? [];
  const linkTo = (row: InspectionListItem) => `${area}/inspections/${row.id}`;

  const assignButton = (row: InspectionListItem) =>
    canAssign &&
    isAssignable(row.status) && (
      <Button variant="ghost" size="sm" className="h-8 px-2 text-[13px]" onClick={() => setAssigning([row])}>
        {row.engineer ? 'Change engineer' : 'Assign'}
        <span className="sr-only"> for {row.code}</span>
      </Button>
    );

  return (
    <div>
      <h1 className="text-2xl font-semibold text-ink">{preset.title}</h1>
      <p className="mt-1 text-sm text-muted">
        {preset.lead ??
          (user.role === 'SUPER_ADMIN'
            ? 'Every project unit and every B2C booking, newest first.'
            : 'Inspections on your projects and your B2C bookings, newest first.')}
      </p>

      <Card className="mt-6">
        <div className="space-y-3 border-b border-line p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <SearchInput
              value={filters.q}
              onSearch={onSearch}
              placeholder="Search code, project, unit, customer or phone"
              label="Search inspections"
              className="lg:max-w-sm"
            />
            <div role="radiogroup" aria-label="Type" className="flex gap-1 rounded-lg border border-line p-1 lg:ml-auto">
              {SOURCE_FILTERS.map((option) => {
                const active = filters.source === option.value;
                return (
                  <button
                    key={option.label}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => update({ source: option.value })}
                    className={cn(
                      'h-8 flex-1 rounded-md px-3 text-sm whitespace-nowrap transition-colors lg:flex-none',
                      active ? 'bg-brand font-medium text-white' : 'text-ink-soft hover:bg-idle-tint',
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-2 items-end gap-3 lg:grid-cols-[14rem_11rem_11rem_auto]">
            <div className="col-span-2 lg:col-span-1">
              <Label htmlFor="inspections-status" className="text-xs font-normal text-muted">
                Status
              </Label>
              <Select
                id="inspections-status"
                className="mt-1 [&>select]:h-10"
                value={preset.status ?? filters.status}
                disabled={preset.status !== undefined}
                onChange={(event) => update({ status: event.target.value as Filters['status'] })}
              >
                <option value="">All statuses</option>
                {INSPECTION_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {INSPECTION_STATUS_LABELS[status]}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="inspections-from" className="text-xs font-normal text-muted">
                Inspection date from
              </Label>
              <Input id="inspections-from" type="date" className="mt-1 h-10" value={filters.from} max={filters.to || undefined} onChange={(event) => update({ from: event.target.value })} />
            </div>
            <div>
              <Label htmlFor="inspections-to" className="text-xs font-normal text-muted">
                To
              </Label>
              <Input
                id="inspections-to"
                type="date"
                className="mt-1 h-10"
                value={filters.to}
                min={filters.from || undefined}
                invalid={rangeInvalid}
                onChange={(event) => update({ to: event.target.value })}
              />
            </div>
            {filtered && (
              <Button variant="ghost" size="sm" className="col-span-2 h-10 justify-self-start lg:col-span-1" onClick={() => update({ q: '', source: '', status: '', from: '', to: '' })}>
                Clear filters
              </Button>
            )}
          </div>
          {rangeInvalid && <p className="text-sm text-danger-strong">The end date is before the start date.</p>}
        </div>

        {rangeInvalid ? (
          <EmptyState icon={Search} title="Fix the date range" description="Choose an end date on or after the start date." />
        ) : isPending ? (
          <div className="divide-y divide-line" role="status" aria-label="Loading inspections">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="flex items-center gap-4 px-5 py-4">
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3 w-56 max-w-full" />
                </div>
                <Skeleton className="hidden h-5 w-24 rounded-full sm:block" />
              </div>
            ))}
          </div>
        ) : !data ? (
          <div className="p-5">
            <ErrorNotice
              title="The inspections could not be loaded"
              message={error?.message ?? 'Try again in a moment.'}
              action={
                <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
                  Try again
                </Button>
              }
            />
          </div>
        ) : rows.length === 0 ? (
          filtered ? (
            <EmptyState icon={Search} title="No inspections match" description="Change or clear the filters to see more." />
          ) : (
            <EmptyState
              icon={ClipboardList}
              title="No inspections yet"
              description="They appear when a project’s units are added or a B2C booking is made."
            />
          )
        ) : (
          <div className={cn('transition-opacity', isPlaceholderData && 'opacity-60')} aria-busy={isPlaceholderData}>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-sunken text-left text-xs text-muted">
                  <tr>
                    <th scope="col" className="px-5 py-2.5 font-medium">Inspection</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Engineer</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Inspection date</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Rating</th>
                    <th scope="col" className="py-2.5 pr-5 pl-3 font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className="max-w-80 px-5 py-3">
                        <InspectionIdentity item={row} to={linkTo(row)} />
                      </td>
                      <td className="px-3 py-3 text-ink-soft">{row.engineer?.name ?? <span className="text-muted">Not assigned</span>}</td>
                      <td className="tabular px-3 py-3 whitespace-nowrap text-ink-soft">{formatDateTime(row.scheduledAt, timezone)}</td>
                      <td className="px-3 py-3">
                        <StatusBadge status={row.status} />
                      </td>
                      <td className="px-3 py-3">
                        <Rating value={row.overallRating} />
                      </td>
                      <td className="py-2 pr-4 pl-1 text-right">{assignButton(row)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="divide-y divide-line lg:hidden">
              {rows.map((row) => (
                <li key={row.id} className="px-4 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <InspectionIdentity item={row} to={linkTo(row)} />
                    <StatusBadge status={row.status} />
                  </div>
                  <p className="tabular mt-2 text-xs text-muted">
                    {row.engineer?.name ?? 'Not assigned'}, {formatDateTime(row.scheduledAt, timezone)}
                  </p>
                  <div className="-ml-2">{assignButton(row)}</div>
                </li>
              ))}
            </ul>

            <Pagination meta={data.meta} count={rows.length} onPage={(page) => update({ page })} />
          </div>
        )}
      </Card>

      <AssignDialog inspections={assigning} onClose={() => setAssigning(null)} />
    </div>
  );
}
