import { CircleAlert, type LucideIcon } from 'lucide-react';
import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** A grey block that stands in for content while it loads. */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('animate-pulse rounded-md bg-idle-tint', className)} aria-hidden="true" {...props} />;
}

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  className?: string;
}

/** Shown where a list or chart has nothing to show yet. Says what will appear and when. */
export function EmptyState({ icon: Icon, title, description, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center px-6 py-8 text-center', className)}>
      <span className="flex size-10 items-center justify-center rounded-full bg-idle-tint text-muted">
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <p className="mt-3 text-sm font-medium text-ink">{title}</p>
      <p className="mt-1 max-w-xs text-sm text-muted">{description}</p>
    </div>
  );
}

interface ErrorNoticeProps {
  title: string;
  message: string;
  action?: ReactNode;
  className?: string;
}

export function ErrorNotice({ title, message, action, className }: ErrorNoticeProps) {
  return (
    <div
      role="alert"
      className={cn('flex gap-3 rounded-lg border border-danger/30 bg-danger-tint px-4 py-3 text-sm', className)}
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger-strong" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-danger-strong">{title}</p>
        <p className="mt-0.5 text-ink-soft">{message}</p>
        {action && <div className="mt-3">{action}</div>}
      </div>
    </div>
  );
}
