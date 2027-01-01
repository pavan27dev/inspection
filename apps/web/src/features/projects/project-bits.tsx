import { PROJECT_STATUS_LABELS, type ProjectStatus } from '@hi/contracts';
import { cn } from '@/lib/utils';

const STATUS_STYLE: Record<ProjectStatus, string> = {
  ACTIVE: 'bg-leaf-tint text-leaf-strong',
  ON_HOLD: 'bg-amber-tint text-amber-strong',
  COMPLETED: 'bg-brand-tint text-brand-strong',
  ARCHIVED: 'bg-idle-tint text-muted',
};

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  return (
    <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', STATUS_STYLE[status])}>
      {PROJECT_STATUS_LABELS[status]}
    </span>
  );
}

/** Completed inspections out of all, as a thin bar with the figures beside it. */
export function ProgressMeter({ done, total, className }: { done: number; total: number; className?: string }) {
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <div
        className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-idle-tint"
        role="img"
        aria-label={`${done} of ${total} inspections completed`}
      >
        <div className="h-full rounded-full bg-leaf" style={{ width: `${percent}%` }} />
      </div>
      <span className="tabular text-sm whitespace-nowrap text-ink-soft">
        {done} of {total}
      </span>
    </div>
  );
}
