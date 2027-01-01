import {
  ASSIGNABLE_STATUSES,
  B2C_PROPERTY_TYPE_LABELS,
  INSPECTION_STATUS_LABELS,
  INSPECTION_STATUSES,
  type InspectionListItem,
  type InspectionStatus,
} from '@hi/contracts';
import { House, Plus, Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { Select } from '@/components/ui/fields';
import { Pagination } from '@/components/ui/pagination';
import { SearchInput } from '@/components/ui/search-input';
import { toast } from '@/components/ui/toast';
import { formatDateTime, formatNumber } from '@/lib/format';
import { APP_NAME, cn } from '@/lib/utils';
import { AssignDialog } from '../inspections/assign-dialog';
import { useCancelInspection, useInspections, useRestoreInspection } from '../inspections/inspections-api';
import { useAreaPath, useTimezone } from '../shell/area';
import { BookingDialog } from './booking-dialog';
import { useB2cDashboard } from './bookings-api';

const PAGE_SIZE = 20;
const isAssignable = (status: InspectionStatus) => (ASSIGNABLE_STATUSES as readonly string[]).includes(status);

function Stat({ label, value, loading }: { label: string; value: number | undefined; loading: boolean }) {
  return (
    <div className="min-w-0 px-5 py-4">
      <dt className="truncate text-sm text-muted">{label}</dt>
      <dd className="tabular mt-1 text-2xl leading-none font-semibold text-ink">
        {loading ? <Skeleton className="h-6 w-10" /> : formatNumber(value ?? 0)}
      </dd>
    </div>
  );
}

export function B2cPage() {
  const area = useAreaPath();
  const timezone = useTimezone();
  const dashboard = useB2cDashboard();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<InspectionStatus | ''>('');
  const [page, setPage] = useState(1);
  const { data, error, isPending, isFetching, isPlaceholderData, refetch } = useInspections({
    source: 'B2C',
    page,
    limit: PAGE_SIZE,
    q: q || undefined,
    status: status || undefined,
  });
  const cancel = useCancelInspection();
  const restore = useRestoreInspection();

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<InspectionListItem | null>(null);
  const [assigning, setAssigning] = useState<InspectionListItem[] | null>(null);
  const [cancelling, setCancelling] = useState<InspectionListItem | null>(null);

  useEffect(() => {
    document.title = `B2C projects | ${APP_NAME}`;
  }, []);
  useEffect(() => {
    if (data && !isPlaceholderData && page > data.meta.totalPages) setPage(data.meta.totalPages);
  }, [data, isPlaceholderData, page]);

  const onSearch = useCallback((value: string) => {
    setQ(value);
    setPage(1);
  }, []);

  async function handleCancel() {
    if (!cancelling) return;
    try {
      await cancel.mutateAsync(cancelling.id);
      toast.success(`${cancelling.code} cancelled`);
      setCancelling(null);
    } catch {
      // The reason is shown in the dialog.
    }
  }

  async function handleRestore(row: InspectionListItem) {
    try {
      await restore.mutateAsync(row.id);
      toast.success(`${row.code} restored`);
    } catch (caught) {
      toast.error((caught as Error).message);
    }
  }

  const rows = data?.data ?? [];
  const filtered = Boolean(q || status);
  const linkTo = (row: InspectionListItem) => `${area}/inspections/${row.id}`;

  const actions = (row: InspectionListItem) => {
    const base = 'h-8 px-2 text-[13px]';
    const editable = isAssignable(row.status);
    return (
      <div className="flex flex-wrap items-center gap-1 lg:flex-nowrap lg:justify-end" role="group" aria-label={`Actions for ${row.code}`}>
        {editable && (
          <>
            <Button variant="ghost" size="sm" className={base} onClick={() => setAssigning([row])}>
              {row.engineer ? 'Change engineer' : 'Assign'}
            </Button>
            <Button variant="ghost" size="sm" className={base} onClick={() => setEditing(row)}>
              Edit
            </Button>
          </>
        )}
        {row.status === 'CANCELLED' ? (
          <Button
            variant="ghost"
            size="sm"
            className={base}
            onClick={() => void handleRestore(row)}
            loading={restore.isPending && restore.variables === row.id}
          >
            Restore
          </Button>
        ) : (
          row.status !== 'COMPLETED' && (
            <Button variant="ghost" size="sm" className={cn(base, 'text-danger-strong')} onClick={() => setCancelling(row)}>
              Cancel
            </Button>
          )
        )}
      </div>
    );
  };

  const identity = (row: InspectionListItem) => (
    <div className="min-w-0">
      <Link to={linkTo(row)} className="tabular rounded text-sm font-medium text-ink hover:text-brand-strong hover:underline">
        {row.code}
      </Link>
      <p className="truncate text-sm text-ink-soft">{row.b2c?.customerName}</p>
      <p className="tabular truncate text-xs text-muted">{row.b2c?.customerPhone}</p>
    </div>
  );
  const property = (row: InspectionListItem) =>
    row.b2c && (
      <>
        <p className="tabular text-sm text-ink-soft">
          {B2C_PROPERTY_TYPE_LABELS[row.b2c.propertyType]}
          {row.b2c.sizeSqft ? `, ${formatNumber(row.b2c.sizeSqft)} sq ft` : ''}
        </p>
        <p className="truncate text-xs text-muted">{[row.b2c.locality, row.b2c.city].filter(Boolean).join(', ')}</p>
      </>
    );

  const newBooking = (
    <Button onClick={() => setCreating(true)} className="shrink-0">
      <Plus className="size-4" aria-hidden="true" />
      New booking
    </Button>
  );

  return (
    <div>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-ink">B2C projects</h1>
          <p className="mt-1 text-sm text-muted">Inspections booked for individual customers.</p>
        </div>
        {newBooking}
      </div>

      <Card className="mt-6">
        {dashboard.error ? (
          <div className="p-5">
            <ErrorNotice title="The counts could not be loaded" message={dashboard.error.message} />
          </div>
        ) : (
          <dl className="grid grid-cols-2 divide-line sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
            <Stat label="Total bookings" value={dashboard.data?.total} loading={dashboard.isPending} />
            <Stat label="Pending" value={dashboard.data?.pending} loading={dashboard.isPending} />
            <Stat label="In progress" value={dashboard.data?.inProgress} loading={dashboard.isPending} />
            <Stat label="Completed" value={dashboard.data?.completed} loading={dashboard.isPending} />
            <Stat label="Engineers assigned" value={dashboard.data?.engineers} loading={dashboard.isPending} />
          </dl>
        )}
      </Card>

      <Card className="mt-5">
        <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between">
          <SearchInput value={q} onSearch={onSearch} placeholder="Search code, customer or phone" label="Search bookings" className="sm:max-w-xs" />
          <Select
            className="sm:w-52"
            aria-label="Status"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as InspectionStatus | '');
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            {INSPECTION_STATUSES.map((item) => (
              <option key={item} value={item}>
                {INSPECTION_STATUS_LABELS[item]}
              </option>
            ))}
          </Select>
        </div>

        {isPending ? (
          <div className="divide-y divide-line" role="status" aria-label="Loading bookings">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="flex items-center gap-4 px-5 py-4">
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-3 w-48 max-w-full" />
                </div>
                <Skeleton className="hidden h-5 w-24 rounded-full sm:block" />
              </div>
            ))}
          </div>
        ) : !data ? (
          <div className="p-5">
            <ErrorNotice
              title="The bookings could not be loaded"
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
            <EmptyState icon={Search} title="No bookings match" description="Change or clear the search and status." />
          ) : (
            <div className="flex flex-col items-center pb-8">
              <EmptyState icon={House} title="No bookings yet" description="Create the first booking. It is numbered B2C01." />
              {newBooking}
            </div>
          )
        ) : (
          <div className={cn('transition-opacity', isPlaceholderData && 'opacity-60')} aria-busy={isPlaceholderData}>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-sunken text-left text-xs text-muted">
                  <tr>
                    <th scope="col" className="px-5 py-2.5 font-medium">Booking</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Property</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Inspection date</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Engineer</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                    <th scope="col" className="py-2.5 pr-5 pl-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className="max-w-56 px-5 py-3">{identity(row)}</td>
                      <td className="max-w-56 px-3 py-3">{property(row)}</td>
                      <td className="tabular px-3 py-3 whitespace-nowrap text-ink-soft">{formatDateTime(row.scheduledAt, timezone)}</td>
                      <td className="px-3 py-3 text-ink-soft">{row.engineer?.name ?? <span className="text-muted">Not assigned</span>}</td>
                      <td className="px-3 py-3">
                        <StatusBadge status={row.status} />
                      </td>
                      <td className="py-2 pr-4 pl-1">{actions(row)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="divide-y divide-line lg:hidden">
              {rows.map((row) => (
                <li key={row.id} className="px-4 py-4">
                  <div className="flex items-start justify-between gap-3">
                    {identity(row)}
                    <StatusBadge status={row.status} />
                  </div>
                  <div className="mt-2">{property(row)}</div>
                  <p className="tabular mt-1 text-xs text-muted">
                    {formatDateTime(row.scheduledAt, timezone)}, {row.engineer?.name ?? 'not assigned'}
                  </p>
                  <div className="mt-1 -ml-2">{actions(row)}</div>
                </li>
              ))}
            </ul>

            <Pagination meta={data.meta} count={rows.length} onPage={setPage} />
          </div>
        )}
      </Card>

      <BookingDialog open={creating} onClose={() => setCreating(false)} />
      <BookingDialog open={editing !== null} bookingId={editing?.b2c?.bookingId} onClose={() => setEditing(null)} />
      <AssignDialog inspections={assigning} onClose={() => setAssigning(null)} />
      <ConfirmDialog
        open={cancelling !== null}
        onClose={() => {
          cancel.reset();
          setCancelling(null);
        }}
        title={`Cancel ${cancelling?.code ?? ''}?`}
        description={
          cancelling?.engineer
            ? `${cancelling.engineer.name} is released from it and notified. You can restore the booking later.`
            : 'You can restore the booking later.'
        }
        confirmLabel="Cancel booking"
        danger
        pending={cancel.isPending}
        error={cancel.error?.message ?? null}
        onConfirm={() => void handleCancel()}
      />
    </div>
  );
}
