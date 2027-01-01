import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ACTIVITY_AREA_LABELS, ACTIVITY_AREAS, type ActivityArea, type ActivityItem, type Paginated } from '@hi/contracts';
import { History, Search } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { Select } from '@/components/ui/fields';
import { Input, Label } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { SearchInput } from '@/components/ui/search-input';
import { http, type ApiError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';
import { APP_NAME, cn } from '@/lib/utils';
import { useTimezone } from '../shell/area';

const PAGE_SIZE = 50;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ROLE_LABEL = { SUPER_ADMIN: 'Super Admin', ADMIN: 'Admin', ENGINEER: 'Engineer' } as const;

interface Filters {
  area: ActivityArea | '';
  q: string;
  from: string;
  to: string;
  page: number;
}

/** Filters live in the address bar, so a reload or a shared link shows the same list. */
function useFilters(): [Filters, (patch: Partial<Filters>) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo<Filters>(() => {
    const area = searchParams.get('area') ?? '';
    const from = searchParams.get('from') ?? '';
    const to = searchParams.get('to') ?? '';
    const page = Number(searchParams.get('page') ?? '1');
    return {
      area: (ACTIVITY_AREAS as readonly string[]).includes(area) ? (area as ActivityArea) : '',
      q: searchParams.get('q') ?? '',
      from: DATE.test(from) ? from : '',
      to: DATE.test(to) ? to : '',
      page: Number.isInteger(page) && page > 0 ? page : 1,
    };
  }, [searchParams]);
  const update = useCallback(
    (patch: Partial<Filters>) => {
      const next = { ...filters, page: 1, ...patch };
      const params = new URLSearchParams();
      for (const key of ['area', 'q', 'from', 'to'] as const) if (next[key]) params.set(key, next[key]);
      if (next.page > 1) params.set('page', String(next.page));
      setSearchParams(params, { replace: true });
    },
    [filters, setSearchParams],
  );
  return [filters, update];
}

function Who({ item }: { item: ActivityItem }) {
  if (!item.actor) return <span className="text-muted">Not signed in</span>;
  return (
    <>
      <span className="font-medium text-ink">{item.actor.name}</span>
      <span className="block text-xs text-muted">{ROLE_LABEL[item.actor.role]}</span>
    </>
  );
}

function Details({ item }: { item: ActivityItem }) {
  if (item.details.length === 0) return null;
  return (
    <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted">
      {item.details.map((detail) => (
        <div key={detail.label} className="flex min-w-0 gap-1">
          <dt className="shrink-0">{detail.label}:</dt>
          <dd className="min-w-0 break-words text-ink-soft">{detail.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Who did what and when, for the Super Admin. Nothing here can be changed or deleted. */
export function ActivityPage() {
  const id = useId();
  const timezone = useTimezone();
  const [filters, update] = useFilters();
  const rangeInvalid = Boolean(filters.from && filters.to && filters.from > filters.to);
  const { data, error, isPending, isFetching, isPlaceholderData, refetch } = useQuery<Paginated<ActivityItem>, ApiError>({
    queryKey: ['activity-logs', filters],
    queryFn: async ({ signal }) => {
      const params: Record<string, string | number> = { page: filters.page, limit: PAGE_SIZE };
      for (const key of ['area', 'q', 'from', 'to'] as const) if (filters[key]) params[key] = filters[key];
      return (await http.get<Paginated<ActivityItem>>('/activity-logs', { params, signal })).data;
    },
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    enabled: !rangeInvalid,
  });

  useEffect(() => {
    document.title = `Activity log | ${APP_NAME}`;
  }, []);

  const onSearch = useCallback((q: string) => update({ q }), [update]);
  const filtered = Boolean(filters.area || filters.q || filters.from || filters.to);
  const rows = data?.data ?? [];

  return (
    <div>
      <h1 className="text-2xl font-semibold text-ink">Activity log</h1>
      <p className="mt-1 text-sm text-muted">Who did what and when, newest first: sign-ins, accounts, projects, inspections, reports and settings.</p>

      <Card className="mt-6">
        <div className="grid grid-cols-2 items-end gap-3 border-b border-line p-4 lg:grid-cols-[1fr_15rem_11rem_11rem]">
          <div className="col-span-2 lg:col-span-1">
            <SearchInput value={filters.q} onSearch={onSearch} placeholder="Search by the person's name or email" label="Search by person" />
          </div>
          <div className="col-span-2 lg:col-span-1">
            <Label htmlFor={`${id}-area`} className="text-xs font-normal text-muted">
              Kind of activity
            </Label>
            <Select id={`${id}-area`} className="mt-1 [&>select]:h-10" value={filters.area} onChange={(event) => update({ area: event.target.value as Filters['area'] })}>
              <option value="">Everything</option>
              {ACTIVITY_AREAS.map((area) => (
                <option key={area} value={area}>
                  {ACTIVITY_AREA_LABELS[area]}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor={`${id}-from`} className="text-xs font-normal text-muted">
              From
            </Label>
            <Input id={`${id}-from`} type="date" className="mt-1 h-10" value={filters.from} max={filters.to || undefined} onChange={(event) => update({ from: event.target.value })} />
          </div>
          <div>
            <Label htmlFor={`${id}-to`} className="text-xs font-normal text-muted">
              To
            </Label>
            <Input id={`${id}-to`} type="date" className="mt-1 h-10" value={filters.to} min={filters.from || undefined} onChange={(event) => update({ to: event.target.value })} />
          </div>
        </div>

        {rangeInvalid ? (
          <p className="p-5 text-sm text-danger-strong">The end date is before the start date.</p>
        ) : isPending ? (
          <div className="space-y-3 p-5" role="status" aria-label="Loading the activity log">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </div>
        ) : !data ? (
          <div className="p-5">
            <ErrorNotice
              title="The activity log could not be loaded"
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
            <EmptyState icon={Search} title="Nothing matches" description="Clear the search, the kind of activity or the dates to see everything." />
          ) : (
            <EmptyState icon={History} title="Nothing recorded yet" description="Sign-ins and changes are listed here as they happen." />
          )
        ) : (
          <div className={cn('transition-opacity', isPlaceholderData && 'opacity-60')} aria-busy={isPlaceholderData}>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-sunken text-left text-xs text-muted">
                  <tr>
                    <th scope="col" className="px-5 py-2.5 font-medium whitespace-nowrap">When</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Who</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">What</th>
                    <th scope="col" className="px-5 py-2.5 font-medium whitespace-nowrap">From address</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((item) => (
                    <tr key={item.id} className="align-top">
                      <td className="tabular px-5 py-3 whitespace-nowrap text-ink-soft">{formatDateTime(item.at, timezone)}</td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <Who item={item} />
                      </td>
                      <td className="max-w-xl px-3 py-3">
                        <p className="text-ink">{item.summary}</p>
                        <Details item={item} />
                      </td>
                      <td className="tabular px-5 py-3 whitespace-nowrap text-muted">{item.ip ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-line lg:hidden">
              {rows.map((item) => (
                <li key={item.id} className="px-5 py-3 text-sm">
                  <p className="text-ink">{item.summary}</p>
                  <p className="tabular mt-0.5 text-xs text-muted">
                    {formatDateTime(item.at, timezone)}, {item.actor ? `${item.actor.name} (${ROLE_LABEL[item.actor.role]})` : 'not signed in'}
                    {item.ip ? `, from ${item.ip}` : ''}
                  </p>
                  <Details item={item} />
                </li>
              ))}
            </ul>
            <Pagination meta={data.meta} count={rows.length} onPage={(page) => update({ page })} />
          </div>
        )}
      </Card>
    </div>
  );
}
