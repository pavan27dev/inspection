import {
  listUsersQuerySchema,
  USER_STATUS_LABELS,
  type ListUsersQuery,
  type ManagedUser,
  type UserStatus,
} from '@hi/contracts';
import { ChevronLeft, ChevronRight, HardHat, KeyRound, Pencil, Plus, Search, ShieldCheck, UserCheck, UserX, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { formatDate, formatDateTime, formatNumber, initials } from '@/lib/format';
import { APP_NAME, cn } from '@/lib/utils';
import { CreateUserDialog, DeactivateUserDialog, EditUserDialog, ResetPasswordDialog } from './user-dialogs';
import { useSetUserStatus, useUsers, type UserKind } from './users-api';

const PAGE_SIZE = 20;
const TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

const KIND = {
  admins: {
    title: 'Admin users',
    lead: 'Admins manage the projects and bookings you assign to them.',
    noun: 'Admin',
    plural: 'Admins',
    addLabel: 'Add Admin',
    icon: ShieldCheck,
  },
  engineers: {
    title: 'Employee users',
    lead: 'Engineers carry out the inspections assigned to them.',
    noun: 'engineer',
    plural: 'engineers',
    addLabel: 'Add engineer',
    icon: HardHat,
  },
  team: {
    title: 'Employees',
    lead: 'Engineers on your projects and inspections. If one of them forgets their password, set a new temporary one here.',
    noun: 'engineer',
    plural: 'engineers',
    addLabel: null,
    icon: HardHat,
  },
} as const;

const STATUS_FILTERS: Array<{ value: ListUsersQuery['status'] | undefined; label: string }> = [
  { value: undefined, label: 'All' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'DEACTIVATED', label: 'Deactivated' },
];

const STATUS_STYLE: Record<UserStatus, string> = {
  ACTIVE: 'bg-leaf-tint text-leaf-strong',
  INVITED: 'bg-brand-tint text-brand-strong',
  DEACTIVATED: 'bg-idle-tint text-muted',
};

function UserStatusBadge({ user }: { user: ManagedUser }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', STATUS_STYLE[user.status])}>
        {USER_STATUS_LABELS[user.status]}
      </span>
      {user.mustChangePassword && user.status === 'ACTIVE' && (
        <span className="rounded-full bg-amber-tint px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-amber-strong">
          Temporary password
        </span>
      )}
    </span>
  );
}

/** Search text, status and page live in the address bar, so a reload or a shared link shows the same list. */
function useListQuery(): [ListUsersQuery, (patch: Partial<ListUsersQuery>) => void] {
  const [searchParams, setSearchParams] = useSearchParams();

  const query = useMemo<ListUsersQuery>(() => {
    const parsed = listUsersQuerySchema.safeParse({
      page: searchParams.get('page') ?? undefined,
      limit: PAGE_SIZE,
      q: searchParams.get('q') ?? undefined,
      status: searchParams.get('status') ?? undefined,
    });
    return parsed.success ? parsed.data : { page: 1, limit: PAGE_SIZE };
  }, [searchParams]);

  const update = useCallback(
    (patch: Partial<ListUsersQuery>) => {
      const next = { ...query, ...patch };
      const params = new URLSearchParams();
      if (next.q) params.set('q', next.q);
      if (next.status) params.set('status', next.status);
      if (next.page > 1) params.set('page', String(next.page));
      setSearchParams(params, { replace: true });
    },
    [query, setSearchParams],
  );

  return [query, update];
}

interface RowActionsProps {
  user: ManagedUser;
  onEdit: () => void;
  onReset: () => void;
  onDeactivate: () => void;
  onActivate: () => void;
  activating: boolean;
  /** An Admin can set a new password and nothing else. */
  resetOnly: boolean;
}

function RowActions({ user, onEdit, onReset, onDeactivate, onActivate, activating, resetOnly }: RowActionsProps) {
  const base = 'h-8 gap-1.5 px-2 text-[13px]';
  return (
    <div className="flex flex-wrap items-center gap-1 lg:flex-nowrap" role="group" aria-label={`Actions for ${user.name}`}>
      {!resetOnly && (
        <Button variant="ghost" size="sm" className={base} onClick={onEdit}>
          <Pencil className="size-3.5" aria-hidden="true" />
          Edit
        </Button>
      )}
      <Button variant="ghost" size="sm" className={base} onClick={onReset}>
        <KeyRound className="size-3.5" aria-hidden="true" />
        Reset password
      </Button>
      {resetOnly ? null : user.status === 'DEACTIVATED' ? (
        <Button variant="ghost" size="sm" className={cn(base, 'text-leaf-strong')} onClick={onActivate} loading={activating}>
          {!activating && <UserCheck className="size-3.5" aria-hidden="true" />}
          Activate
        </Button>
      ) : (
        <Button variant="ghost" size="sm" className={cn(base, 'text-danger-strong')} onClick={onDeactivate}>
          <UserX className="size-3.5" aria-hidden="true" />
          Deactivate
        </Button>
      )}
    </div>
  );
}

function UserIdentity({ user }: { user: ManagedUser }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-tint text-xs font-semibold text-brand-strong"
        aria-hidden="true"
      >
        {initials(user.name)}
      </span>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-ink">{user.name}</p>
        <p className="truncate text-xs text-muted">{user.email}</p>
      </div>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="divide-y divide-line" role="status" aria-label="Loading accounts">
      {Array.from({ length: 5 }, (_, index) => (
        <div key={index} className="flex items-center gap-4 px-5 py-4">
          <Skeleton className="size-9 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-48 max-w-full" />
            <Skeleton className="h-3 w-64 max-w-full" />
          </div>
          <Skeleton className="hidden h-5 w-20 rounded-full sm:block" />
        </div>
      ))}
    </div>
  );
}

export function UsersPage({ kind }: { kind: UserKind }) {
  const config = KIND[kind];
  const [query, updateQuery] = useListQuery();
  const { data, error, isPending, isFetching, isPlaceholderData, refetch } = useUsers(kind, query);
  const activate = useSetUserStatus(kind);

  const [searchText, setSearchText] = useState(query.q ?? '');
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<ManagedUser | null>(null);
  const [resetting, setResetting] = useState<ManagedUser | null>(null);
  const [deactivating, setDeactivating] = useState<ManagedUser | null>(null);

  useEffect(() => {
    document.title = `${config.title} | ${APP_NAME}`;
  }, [config.title]);

  // Search as you type, after a short pause, and go back to the first page.
  useEffect(() => {
    const trimmed = searchText.trim();
    if (trimmed === (query.q ?? '')) return;
    const timer = setTimeout(() => updateQuery({ q: trimmed || undefined, page: 1 }), 300);
    return () => clearTimeout(timer);
  }, [searchText, query.q, updateQuery]);

  // If the last account on a page was removed from view, step back to the last page that exists.
  useEffect(() => {
    if (data && !isPlaceholderData && query.page > data.meta.totalPages) updateQuery({ page: data.meta.totalPages });
  }, [data, isPlaceholderData, query.page, updateQuery]);

  async function handleActivate(user: ManagedUser) {
    try {
      await activate.mutateAsync({ id: user.id, status: 'ACTIVE' });
      toast.success(`Activated ${user.name}`);
    } catch (caught) {
      toast.error((caught as Error).message);
    }
  }

  const filtered = Boolean(query.q || query.status);
  const rows = data?.data ?? [];
  const meta = data?.meta;
  const firstRow = meta ? (meta.page - 1) * meta.limit + 1 : 0;
  const lastRow = meta ? firstRow + rows.length - 1 : 0;

  const actionsFor = (user: ManagedUser) => (
    <RowActions
      user={user}
      onEdit={() => setEditing(user)}
      onReset={() => setResetting(user)}
      onDeactivate={() => setDeactivating(user)}
      onActivate={() => void handleActivate(user)}
      activating={activate.isPending && activate.variables?.id === user.id}
      resetOnly={config.addLabel === null}
    />
  );

  return (
    <div>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-ink">{config.title}</h1>
          <p className="mt-1 text-sm text-muted">{config.lead}</p>
        </div>
        {config.addLabel && (
          <Button onClick={() => setCreateOpen(true)} className="shrink-0">
            <Plus className="size-4" aria-hidden="true" />
            {config.addLabel}
          </Button>
        )}
      </div>

      <Card className="mt-6">
        <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
            <Input
              type="search"
              className="h-10 pr-9 pl-9"
              placeholder="Search name, email or mobile"
              aria-label={`Search ${config.plural}`}
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText('')}
                className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-muted hover:text-ink"
                aria-label="Clear search"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>
          <div role="radiogroup" aria-label="Status" className="flex gap-1 rounded-lg border border-line p-1">
            {STATUS_FILTERS.map((filter) => {
              const active = query.status === filter.value;
              return (
                <button
                  key={filter.label}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => updateQuery({ status: filter.value, page: 1 })}
                  className={cn(
                    'h-8 flex-1 rounded-md px-3 text-sm whitespace-nowrap transition-colors sm:flex-none',
                    active ? 'bg-brand font-medium text-white' : 'text-ink-soft hover:bg-idle-tint',
                  )}
                >
                  {filter.label}
                </button>
              );
            })}
          </div>
        </div>

        {isPending ? (
          <ListSkeleton />
        ) : !data ? (
          <div className="p-5">
            <ErrorNotice
              title={`The ${config.plural} could not be loaded`}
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
            <EmptyState
              icon={Search}
              title={`No ${config.plural} match`}
              description="Check the spelling, or clear the search and status filter to see everyone."
            />
          ) : (
            <div className="flex flex-col items-center pb-8">
              <EmptyState
                icon={config.icon}
                title={`No ${config.plural} yet`}
                description={
                  config.addLabel
                    ? `Add the first ${config.noun} and give them their sign-in details.`
                    : 'Engineers appear here once they are added to one of your projects or assigned to one of your inspections.'
                }
              />
              {config.addLabel && (
                <Button onClick={() => setCreateOpen(true)}>
                  <Plus className="size-4" aria-hidden="true" />
                  {config.addLabel}
                </Button>
              )}
            </div>
          )
        ) : (
          <div className={cn('transition-opacity', isPlaceholderData && 'opacity-60')} aria-busy={isPlaceholderData}>
            {/* Table from the lg breakpoint up */}
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-sunken text-left text-xs text-muted">
                  <tr>
                    <th scope="col" className="px-5 py-2.5 font-medium">Name</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Mobile</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Last sign-in</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Added</th>
                    <th scope="col" className="py-2.5 pr-5 pl-3 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((user) => (
                    <tr key={user.id}>
                      <td className="max-w-64 px-5 py-3">
                        <UserIdentity user={user} />
                      </td>
                      <td className="tabular px-3 py-3 whitespace-nowrap text-ink-soft">{user.phone ?? 'None'}</td>
                      <td className="px-3 py-3">
                        <UserStatusBadge user={user} />
                      </td>
                      <td className="tabular px-3 py-3 whitespace-nowrap text-ink-soft">
                        {user.lastLoginAt ? formatDateTime(user.lastLoginAt, TIMEZONE) : 'Never'}
                      </td>
                      <td className="tabular px-3 py-3 whitespace-nowrap text-ink-soft">{formatDate(user.createdAt, TIMEZONE)}</td>
                      <td className="py-2 pr-5 pl-1">{actionsFor(user)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Stacked rows on smaller screens */}
            <ul className="divide-y divide-line lg:hidden">
              {rows.map((user) => (
                <li key={user.id} className="px-4 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <UserIdentity user={user} />
                    <UserStatusBadge user={user} />
                  </div>
                  <p className="tabular mt-2 text-xs text-muted">
                    {user.phone ?? 'No mobile number'}, last sign-in{' '}
                    {user.lastLoginAt ? formatDateTime(user.lastLoginAt, TIMEZONE) : 'never'}
                  </p>
                  <div className="mt-2 -ml-2">{actionsFor(user)}</div>
                </li>
              ))}
            </ul>

            {meta && (
              <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3 text-sm">
                <p className="tabular text-muted" aria-live="polite">
                  {formatNumber(firstRow)} to {formatNumber(lastRow)} of {formatNumber(meta.total)}
                </p>
                {meta.totalPages > 1 && (
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => updateQuery({ page: meta.page - 1 })}
                      disabled={meta.page <= 1}
                    >
                      <ChevronLeft className="size-4" aria-hidden="true" />
                      Previous
                    </Button>
                    <span className="tabular text-muted">
                      Page {meta.page} of {meta.totalPages}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => updateQuery({ page: meta.page + 1 })}
                      disabled={meta.page >= meta.totalPages}
                    >
                      Next
                      <ChevronRight className="size-4" aria-hidden="true" />
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Card>

      <CreateUserDialog kind={kind} noun={config.noun} open={createOpen} onClose={() => setCreateOpen(false)} />
      <EditUserDialog kind={kind} user={editing} onClose={() => setEditing(null)} />
      <ResetPasswordDialog kind={kind} user={resetting} onClose={() => setResetting(null)} />
      <DeactivateUserDialog kind={kind} user={deactivating} onClose={() => setDeactivating(null)} />
    </div>
  );
}
