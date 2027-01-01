import {
  INSPECTION_STATUS_LABELS,
  STATUS_TO_BUCKET,
  type InspectionSource,
  type InspectionStatus,
  type ReportStatus,
  type StatusBucket,
} from '@hi/contracts';
import { Star } from 'lucide-react';
import { formatRating } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * One place that decides how each bucket looks. Charts use `fill`, badges use `badge`,
 * so a colour always means the same thing on every screen.
 */
export const BUCKET_STYLE: Record<StatusBucket, { label: string; fill: string; dot: string; badge: string }> = {
  pending: { label: 'Pending', fill: '#f2a600', dot: 'bg-amber', badge: 'bg-amber-tint text-amber-strong' },
  inProgress: { label: 'In progress', fill: '#257de0', dot: 'bg-brand', badge: 'bg-brand-tint text-brand-strong' },
  completed: { label: 'Completed', fill: '#00b894', dot: 'bg-leaf', badge: 'bg-leaf-tint text-leaf-strong' },
  reinspection: {
    label: 'Re-inspection',
    fill: '#6a4ce2',
    dot: 'bg-violet',
    badge: 'bg-violet-tint text-violet-strong',
  },
  cancelled: { label: 'Cancelled', fill: '#b6c1cc', dot: 'bg-idle', badge: 'bg-idle-tint text-muted' },
};

const pill = 'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap';

export function StatusBadge({ status }: { status: InspectionStatus }) {
  const style = BUCKET_STYLE[STATUS_TO_BUCKET[status]];
  return (
    <span className={cn(pill, style.badge)}>
      <span className={cn('size-1.5 rounded-full', style.dot)} aria-hidden="true" />
      {INSPECTION_STATUS_LABELS[status]}
    </span>
  );
}

const REPORT_STYLE: Record<ReportStatus, { label: string; className: string }> = {
  QUEUED: { label: 'Queued', className: 'bg-idle-tint text-muted' },
  PROCESSING: { label: 'Generating', className: 'bg-brand-tint text-brand-strong' },
  READY: { label: 'Ready', className: 'bg-leaf-tint text-leaf-strong' },
  FAILED: { label: 'Failed', className: 'bg-danger-tint text-danger-strong' },
};

export function ReportStatusBadge({ status }: { status: ReportStatus }) {
  const style = REPORT_STYLE[status];
  return <span className={cn(pill, style.className)}>{style.label}</span>;
}

export const SOURCE_STYLE: Record<InspectionSource, { label: string; fill: string; dot: string }> = {
  B2B: { label: 'B2B', fill: '#257de0', dot: 'bg-brand' },
  B2C: { label: 'B2C', fill: '#00b894', dot: 'bg-leaf' },
};

export function SourceTag({ source }: { source: InspectionSource }) {
  return (
    <span className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-px text-[11px] font-medium text-ink-soft">
      <span className={cn('size-1.5 rounded-full', SOURCE_STYLE[source].dot)} aria-hidden="true" />
      {source}
    </span>
  );
}

/** A rating out of 5 as a figure with one star. Says "Not rated" when there is none. */
export function Rating({ value, className }: { value: number | null; className?: string }) {
  if (value === null) return <span className={cn('text-sm text-muted', className)}>Not rated</span>;
  return (
    <span className={cn('tabular inline-flex items-center gap-1 text-sm font-medium text-ink', className)}>
      <Star className="size-3.5 fill-amber text-amber" aria-hidden="true" />
      {formatRating(value)}
      <span className="sr-only"> out of 5</span>
    </span>
  );
}
