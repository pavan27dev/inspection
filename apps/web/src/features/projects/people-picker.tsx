import type { UserOption } from '@hi/contracts';
import { Search, type LucideIcon } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { initials } from '@/lib/format';
import { cn } from '@/lib/utils';

interface PeoplePickerProps {
  /** Names the group for assistive technology, for example "Admins". */
  label: string;
  options: UserOption[] | undefined;
  loading: boolean;
  error: string | null;
  selected: string[];
  onChange: (ids: string[]) => void;
  emptyIcon: LucideIcon;
  emptyTitle: string;
  emptyDescription: string;
  /** Extra control shown on the right of a selected row. */
  renderExtra?: (option: UserOption) => ReactNode;
  className?: string;
}

/** A checklist of people with a search box once the list is long. */
export function PeoplePicker({
  label,
  options,
  loading,
  error,
  selected,
  onChange,
  emptyIcon,
  emptyTitle,
  emptyDescription,
  renderExtra,
  className,
}: PeoplePickerProps) {
  const [filter, setFilter] = useState('');
  const chosen = useMemo(() => new Set(selected), [selected]);

  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!options || !needle) return options ?? [];
    return options.filter(
      (option) =>
        option.name.toLowerCase().includes(needle) ||
        option.email.toLowerCase().includes(needle) ||
        (option.phone ?? '').includes(needle),
    );
  }, [options, filter]);

  if (loading) {
    return (
      <div className={cn('space-y-2', className)} role="status" aria-label={`Loading ${label}`}>
        {Array.from({ length: 3 }, (_, index) => (
          <Skeleton key={index} className="h-14 w-full rounded-lg" />
        ))}
      </div>
    );
  }
  if (error) return <ErrorNotice className={className} title={`${label} could not be loaded`} message={error} />;
  if (!options || options.length === 0) {
    return (
      <div className={cn('rounded-lg border border-dashed border-line-strong', className)}>
        <EmptyState icon={emptyIcon} title={emptyTitle} description={emptyDescription} />
      </div>
    );
  }

  function toggle(id: string) {
    onChange(chosen.has(id) ? selected.filter((item) => item !== id) : [...selected, id]);
  }

  return (
    <div className={className}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="tabular text-sm text-muted" aria-live="polite">
          {selected.length} of {options.length} selected
        </p>
        {options.length > 8 && (
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
            <Input
              type="search"
              className="h-9 pl-9"
              placeholder="Filter by name"
              aria-label={`Filter ${label}`}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </div>
        )}
      </div>
      <ul className="mt-3 max-h-80 divide-y divide-line overflow-y-auto rounded-lg border border-line" aria-label={label}>
        {visible.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">Nobody matches that filter.</li>}
        {visible.map((option) => {
          const checked = chosen.has(option.id);
          return (
            <li key={option.id} className={cn('flex items-center gap-3 px-3', checked && 'bg-brand-tint/50')}>
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-2.5">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-brand"
                  checked={checked}
                  onChange={() => toggle(option.id)}
                />
                <span
                  className="flex size-8 shrink-0 items-center justify-center rounded-full bg-idle-tint text-[11px] font-semibold text-ink-soft"
                  aria-hidden="true"
                >
                  {initials(option.name)}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-ink">{option.name}</span>
                  <span className="block truncate text-xs text-muted">{option.phone ?? option.email}</span>
                </span>
              </label>
              {checked && renderExtra?.(option)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
