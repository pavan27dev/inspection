import { formatNumber, formatPercent } from '@/lib/format';
import { cn } from '@/lib/utils';

export interface Segment {
  key: string;
  label: string;
  value: number;
  /** Fill colour of the segment. */
  fill: string;
}

interface SegmentedBarProps {
  segments: Segment[];
  /** Read by screen readers in place of the bar. */
  label: string;
  size?: 'tall' | 'thin';
  className?: string;
}

/**
 * One whole split into parts. Segments are separated by a 2px gap in the surface colour,
 * and each one names itself on hover. The figures themselves live in the legend beside it,
 * so nothing depends on colour alone.
 */
export function SegmentedBar({ segments, label, size = 'tall', className }: SegmentedBarProps) {
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  const visible = segments.filter((segment) => segment.value > 0);
  const summary = segments.map((segment) => `${segment.label} ${formatNumber(segment.value)}`).join(', ');

  return (
    <div
      role="img"
      aria-label={`${label}: ${total === 0 ? 'no data' : summary}`}
      className={cn(
        'flex w-full gap-0.5 overflow-hidden',
        size === 'tall' ? 'h-7 rounded-md' : 'h-2 rounded-full',
        total === 0 && 'bg-idle-tint',
        className,
      )}
    >
      {visible.map((segment) => (
        <div
          key={segment.key}
          title={`${segment.label}: ${formatNumber(segment.value)} (${formatPercent(segment.value, total)})`}
          className={cn('min-w-1.5', size === 'tall' ? 'rounded-[4px]' : 'rounded-full')}
          style={{ flexGrow: segment.value, flexBasis: 0, backgroundColor: segment.fill }}
        />
      ))}
    </div>
  );
}

interface LegendProps {
  segments: Segment[];
  className?: string;
}

/** The figures behind a segmented bar: a swatch, the name, the count and its share. */
export function SegmentLegend({ segments, className }: LegendProps) {
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  return (
    <dl className={cn('grid gap-x-6 gap-y-3', className)}>
      {segments.map((segment) => (
        <div key={segment.key} className="min-w-0">
          <dt className="flex items-center gap-1.5 text-sm text-muted">
            <span className="size-2 shrink-0 rounded-sm" style={{ backgroundColor: segment.fill }} aria-hidden="true" />
            <span className="truncate">{segment.label}</span>
          </dt>
          <dd className="tabular mt-0.5 flex items-baseline gap-1.5">
            <span className="text-xl font-semibold text-ink">{formatNumber(segment.value)}</span>
            <span className="text-xs text-muted">{formatPercent(segment.value, total)}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}
