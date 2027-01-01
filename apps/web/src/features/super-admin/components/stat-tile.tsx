import type { LucideIcon } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

interface StatTileProps {
  label: string;
  value: number;
  /** What the figure covers, for example "Active and invited". */
  note: string;
  icon: LucideIcon;
  tone: 'brand' | 'leaf';
}

const TONE = {
  brand: 'bg-brand-tint text-brand-strong',
  leaf: 'bg-leaf-tint text-leaf-strong',
} as const;

/** One headline figure with its label and a line saying what is counted. */
export function StatTile({ label, value, note, icon: Icon, tone }: StatTileProps) {
  return (
    <Card className="p-5">
      <span className={cn('flex size-8 items-center justify-center rounded-lg', TONE[tone])}>
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <h3 className="mt-3 text-sm font-medium text-muted">{label}</h3>
      <p className="tabular mt-1 text-3xl leading-none font-semibold text-ink">{formatNumber(value)}</p>
      <p className="mt-2 text-xs text-muted">{note}</p>
    </Card>
  );
}
