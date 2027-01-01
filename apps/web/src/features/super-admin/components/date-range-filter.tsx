import type { DashboardQuery, DashboardRangeKey } from '@hi/contracts';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { cn } from '@/lib/utils';

const OPTIONS: Array<{ key: DashboardRangeKey; label: string }> = [
  { key: 'all', label: 'All time' },
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
  { key: 'custom', label: 'Custom' },
];

interface DateRangeFilterProps {
  value: DashboardQuery;
  onChange: (next: DashboardQuery) => void;
  /** Today's date (YYYY-MM-DD) in the business timezone; the default for a new custom range. */
  today: string;
}

/**
 * Chooses the period the dashboard covers. The four presets apply at once;
 * a custom range applies when both dates are chosen and "Apply" is pressed.
 */
export function DateRangeFilter({ value, onChange, today }: DateRangeFilterProps) {
  const id = useId();
  const [customOpen, setCustomOpen] = useState(value.range === 'custom');
  const [from, setFrom] = useState(value.from ?? today);
  const [to, setTo] = useState(value.to ?? today);
  const [error, setError] = useState<string | null>(null);

  // Follow the address bar (back/forward buttons, shared links).
  useEffect(() => {
    setCustomOpen(value.range === 'custom');
    if (value.range === 'custom' && value.from && value.to) {
      setFrom(value.from);
      setTo(value.to);
    }
  }, [value.range, value.from, value.to]);

  const selected: DashboardRangeKey = customOpen ? 'custom' : value.range;

  function choose(key: DashboardRangeKey) {
    setError(null);
    if (key === 'custom') {
      setCustomOpen(true);
      return;
    }
    setCustomOpen(false);
    onChange({ range: key });
  }

  function applyCustom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!from || !to) {
      setError('Choose both dates.');
      return;
    }
    if (from > to) {
      setError('The end date must be on or after the start date.');
      return;
    }
    setError(null);
    onChange({ range: 'custom', from, to });
  }

  return (
    <div className="flex flex-col gap-3 lg:items-end">
      {/* Phone: two rows (three presets, then two). Wider screens: one row. */}
      <div role="radiogroup" aria-label="Period" className="grid grid-cols-6 gap-1 rounded-xl border border-line bg-surface p-1 sm:flex">
        {OPTIONS.map((option, index) => {
          const active = selected === option.key;
          return (
            <button
              key={option.key}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => choose(option.key)}
              className={cn(
                'h-9 rounded-lg px-3 text-sm whitespace-nowrap transition-colors',
                index < 3 ? 'col-span-2' : 'col-span-3',
                active ? 'bg-brand font-medium text-white' : 'text-ink-soft hover:bg-idle-tint hover:text-ink',
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      {customOpen && (
        <form onSubmit={applyCustom} className="flex flex-wrap items-end gap-3" noValidate>
          <div className="min-w-36 flex-1 sm:flex-none">
            <Label htmlFor={`${id}-from`} className="text-xs text-muted">
              From
            </Label>
            <Input
              id={`${id}-from`}
              type="date"
              className="mt-1 h-10"
              value={from}
              max={to || undefined}
              onChange={(event) => setFrom(event.target.value)}
              invalid={Boolean(error)}
            />
          </div>
          <div className="min-w-36 flex-1 sm:flex-none">
            <Label htmlFor={`${id}-to`} className="text-xs text-muted">
              To
            </Label>
            <Input
              id={`${id}-to`}
              type="date"
              className="mt-1 h-10"
              value={to}
              min={from || undefined}
              onChange={(event) => setTo(event.target.value)}
              invalid={Boolean(error)}
            />
          </div>
          <Button type="submit" size="sm" className="h-10">
            Apply
          </Button>
          {error && (
            <p role="alert" className="basis-full text-sm text-danger-strong">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
