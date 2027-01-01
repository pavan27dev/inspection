import type { NotificationItem } from '@hi/contracts';
import { Bell, CheckCheck } from 'lucide-react';
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { formatDateTime } from '@/lib/format';
import { APP_NAME, cn } from '@/lib/utils';
import { useAreaPath, useTimezone } from '../shell/area';
import { useMarkRead, useNotifications } from './notifications-api';

/** Where a notification leads, if the thing it is about has a page. */
function targetFor(item: NotificationItem, area: string): string | null {
  if (!item.entityId) return null;
  if (item.entityType === 'inspection') return `${area}/inspections/${item.entityId}`;
  // Engineers have no project pages: their work is the inspections themselves.
  if (item.entityType === 'project') return area === '/engineer' ? `${area}/inspections` : `${area}/b2b-projects/${item.entityId}`;
  return null;
}

export function NotificationsPage() {
  const area = useAreaPath();
  const timezone = useTimezone();
  const navigate = useNavigate();
  const { data, error, isPending, isFetching, refetch } = useNotifications();
  const markRead = useMarkRead();

  useEffect(() => {
    document.title = `Notifications | ${APP_NAME}`;
  }, []);

  function open(item: NotificationItem) {
    if (!item.readAt) markRead.mutate(item.id);
    const target = targetFor(item, area);
    if (target) navigate(target);
  }

  const rows = data?.data ?? [];

  return (
    <div className="max-w-3xl">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-ink">Notifications</h1>
          <p className="mt-1 text-sm text-muted">Assignments and changes that involve you. The latest 50 are kept here.</p>
        </div>
        {data && data.unreadCount > 0 && (
          <Button variant="secondary" onClick={() => markRead.mutate('all')} loading={markRead.isPending && markRead.variables === 'all'}>
            <CheckCheck className="size-4" aria-hidden="true" />
            Mark all as read
          </Button>
        )}
      </div>

      <Card className="mt-6">
        {isPending ? (
          <div className="divide-y divide-line" role="status" aria-label="Loading notifications">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="space-y-2 px-5 py-4">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-3 w-72 max-w-full" />
              </div>
            ))}
          </div>
        ) : !data ? (
          <div className="p-5">
            <ErrorNotice
              title="The notifications could not be loaded"
              message={error?.message ?? 'Try again in a moment.'}
              action={
                <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
                  Try again
                </Button>
              }
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={Bell} title="Nothing yet" description="You are told here when work is assigned to you or changes." />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((item) => {
              const unread = item.readAt === null;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => open(item)}
                    className={cn('flex w-full items-start gap-3 px-5 py-4 text-left hover:bg-sunken', unread && 'bg-brand-tint/40')}
                  >
                    <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', unread ? 'bg-brand' : 'bg-transparent')} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-sm text-ink', unread && 'font-semibold')}>
                        {item.title}
                        {unread && <span className="sr-only"> (unread)</span>}
                      </span>
                      <span className="mt-0.5 block text-sm text-ink-soft">{item.body}</span>
                      <span className="tabular mt-1 block text-xs text-muted">{formatDateTime(item.createdAt, timezone)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
