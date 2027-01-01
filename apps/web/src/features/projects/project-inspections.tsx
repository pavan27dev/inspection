import {
  ASSIGNABLE_STATUSES,
  INSPECTION_STATUS_LABELS,
  INSPECTION_STATUSES,
  type InspectionListItem,
  type InspectionStatus,
  type ProjectDetail,
} from '@hi/contracts';
import { ClipboardList, Search, UserPlus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Rating, StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { Select } from '@/components/ui/fields';
import { Pagination } from '@/components/ui/pagination';
import { SearchInput } from '@/components/ui/search-input';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { AssignDialog } from '../inspections/assign-dialog';
import { useInspections } from '../inspections/inspections-api';
import { useAreaPath, useTimezone } from '../shell/area';
import { useProjectStructure } from './projects-api';

const PAGE_SIZE = 50;
const isAssignable = (status: InspectionStatus) => (ASSIGNABLE_STATUSES as readonly string[]).includes(status);

interface Filters {
  q: string;
  towerId: string;
  status: string;
  engineerId: string;
  page: number;
}

const EMPTY: Filters = { q: '', towerId: '', status: '', engineerId: '', page: 1 };

/** Unit by unit: who inspects it, when, and how far it has got. Select units to assign them together. */
export function ProjectInspections({ project }: { project: ProjectDetail }) {
  const area = useAreaPath();
  const timezone = useTimezone();
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [selected, setSelected] = useState<Map<string, InspectionListItem>>(new Map());
  const [assigning, setAssigning] = useState<InspectionListItem[] | null>(null);

  const structure = useProjectStructure(project.id);
  const { data, error, isPending, isFetching, isPlaceholderData, refetch } = useInspections({
    projectId: project.id,
    page: filters.page,
    limit: PAGE_SIZE,
    q: filters.q || undefined,
    towerId: filters.towerId || undefined,
    status: (filters.status || undefined) as InspectionStatus | undefined,
    engineerId: filters.engineerId || undefined,
  });

  const patch = useCallback((change: Partial<Filters>) => setFilters((current) => ({ ...current, page: 1, ...change })), []);
  const onSearch = useCallback((q: string) => patch({ q }), [patch]);

  useEffect(() => {
    if (data && !isPlaceholderData && filters.page > data.meta.totalPages) patch({ page: data.meta.totalPages });
  }, [data, isPlaceholderData, filters.page, patch]);

  const rows = useMemo(() => data?.data ?? [], [data]);
  const selectable = rows.filter((row) => isAssignable(row.status));
  const allSelected = selectable.length > 0 && selectable.every((row) => selected.has(row.id));
  const canAssign = project.permissions.assignInspections;
  const filtered = Boolean(filters.q || filters.towerId || filters.status || filters.engineerId);

  function toggle(row: InspectionListItem) {
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(row.id)) next.delete(row.id);
      else next.set(row.id, row);
      return next;
    });
  }

  function togglePage() {
    setSelected((current) => {
      const next = new Map(current);
      for (const row of selectable) {
        if (allSelected) next.delete(row.id);
        else next.set(row.id, row);
      }
      return next;
    });
  }

  const detailLink = (row: InspectionListItem) => `${area}/inspections/${row.id}`;
  const unitLabel = (row: InspectionListItem) => `${row.b2b?.towerName ?? ''}, unit ${row.b2b?.unitNumber ?? ''}`;

  return (
    <Card>
      <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-2 xl:grid-cols-4">
        <SearchInput value={filters.q} onSearch={onSearch} placeholder="Search unit or code" label="Search inspections" />
        <Select aria-label="Tower" value={filters.towerId} onChange={(event) => patch({ towerId: event.target.value })}>
          <option value="">All towers</option>
          {(structure.data?.towers ?? []).map((tower) => (
            <option key={tower.id} value={tower.id}>
              {tower.name}
            </option>
          ))}
        </Select>
        <Select aria-label="Status" value={filters.status} onChange={(event) => patch({ status: event.target.value })}>
          <option value="">All statuses</option>
          {INSPECTION_STATUSES.map((status) => (
            <option key={status} value={status}>
              {INSPECTION_STATUS_LABELS[status]}
            </option>
          ))}
        </Select>
        <Select aria-label="Engineer" value={filters.engineerId} onChange={(event) => patch({ engineerId: event.target.value })}>
          <option value="">All engineers</option>
          {project.engineers.map((engineer) => (
            <option key={engineer.userId} value={engineer.userId}>
              {engineer.name}
            </option>
          ))}
        </Select>
      </div>

      {canAssign && selected.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-brand-tint px-5 py-3" role="status">
          <p className="text-sm font-medium text-brand-strong">
            {selected.size} {selected.size === 1 ? 'unit' : 'units'} selected
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Map())}>
              Clear
            </Button>
            <Button size="sm" onClick={() => setAssigning([...selected.values()])}>
              <UserPlus className="size-4" aria-hidden="true" />
              Assign engineer
            </Button>
          </div>
        </div>
      )}

      {isPending ? (
        <div className="divide-y divide-line" role="status" aria-label="Loading inspections">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="flex items-center gap-4 px-5 py-3.5">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-28" />
              <Skeleton className="ml-auto h-5 w-24 rounded-full" />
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
          <EmptyState icon={Search} title="No units match" description="Change or clear the filters to see more units." />
        ) : (
          <EmptyState
            icon={ClipboardList}
            title="No units yet"
            description="Add towers and units on the Towers and units tab. Each unit gets its inspection automatically."
          />
        )
      ) : (
        <div className={cn('transition-opacity', isPlaceholderData && 'opacity-60')} aria-busy={isPlaceholderData}>
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-sunken text-left text-xs text-muted">
                <tr>
                  {canAssign && (
                    <th scope="col" className="w-10 py-2.5 pr-0 pl-5">
                      <input
                        type="checkbox"
                        className="size-4 accent-brand"
                        checked={allSelected}
                        disabled={selectable.length === 0}
                        onChange={togglePage}
                        aria-label="Select every unit on this page that can be assigned"
                      />
                    </th>
                  )}
                  <th scope="col" className="px-5 py-2.5 font-medium">Tower</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Floor</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Unit</th>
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
                  <tr key={row.id} className={cn(selected.has(row.id) && 'bg-brand-tint/40')}>
                    {canAssign && (
                      <td className="py-2.5 pr-0 pl-5">
                        <input
                          type="checkbox"
                          className="size-4 accent-brand disabled:opacity-40"
                          checked={selected.has(row.id)}
                          disabled={!isAssignable(row.status)}
                          onChange={() => toggle(row)}
                          aria-label={`Select ${unitLabel(row)}`}
                        />
                      </td>
                    )}
                    <td className="px-5 py-2.5 text-ink-soft">{row.b2b?.towerName}</td>
                    <td className="tabular px-3 py-2.5 text-ink-soft">{row.b2b?.floorNumber}</td>
                    <td className="px-3 py-2.5">
                      <Link to={detailLink(row)} className="tabular rounded font-medium text-ink hover:text-brand-strong hover:underline">
                        {row.b2b?.unitNumber}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 text-ink-soft">{row.engineer?.name ?? <span className="text-muted">Not assigned</span>}</td>
                    <td className="tabular px-3 py-2.5 whitespace-nowrap text-ink-soft">{formatDate(row.scheduledAt, timezone)}</td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={row.status} />
                    </td>
                    <td className="px-3 py-2.5">
                      <Rating value={row.overallRating} />
                    </td>
                    <td className="py-1.5 pr-4 pl-1 text-right">
                      {canAssign && isAssignable(row.status) && (
                        <Button variant="ghost" size="sm" className="h-8 px-2 text-[13px]" onClick={() => setAssigning([row])}>
                          {row.engineer ? 'Change engineer' : 'Assign'}
                          <span className="sr-only"> for {unitLabel(row)}</span>
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="divide-y divide-line lg:hidden">
            {rows.map((row) => (
              <li key={row.id} className={cn('flex gap-3 px-4 py-3.5', selected.has(row.id) && 'bg-brand-tint/40')}>
                {canAssign && (
                  <input
                    type="checkbox"
                    className="mt-1 size-4 shrink-0 accent-brand disabled:opacity-40"
                    checked={selected.has(row.id)}
                    disabled={!isAssignable(row.status)}
                    onChange={() => toggle(row)}
                    aria-label={`Select ${unitLabel(row)}`}
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <Link to={detailLink(row)} className="rounded text-sm font-medium text-ink hover:underline">
                      {row.b2b?.towerName}, unit {row.b2b?.unitNumber}
                    </Link>
                    <StatusBadge status={row.status} />
                  </div>
                  <p className="tabular mt-1 text-xs text-muted">
                    Floor {row.b2b?.floorNumber}, {row.engineer?.name ?? 'not assigned'}, {row.scheduledAt ? formatDate(row.scheduledAt, timezone) : 'not scheduled'}
                  </p>
                  {canAssign && isAssignable(row.status) && (
                    <Button variant="ghost" size="sm" className="mt-1 -ml-2 h-8 px-2 text-[13px]" onClick={() => setAssigning([row])}>
                      {row.engineer ? 'Change engineer' : 'Assign'}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>

          <Pagination meta={data.meta} count={rows.length} onPage={(page) => setFilters((current) => ({ ...current, page }))} />
        </div>
      )}

      <AssignDialog inspections={assigning} onClose={() => setAssigning(null)} onAssigned={() => setSelected(new Map())} />
    </Card>
  );
}
