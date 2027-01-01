import type { Paginated } from '@hi/contracts';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatNumber } from '@/lib/format';
import { Button } from './button';

interface PaginationProps {
  meta: Paginated<unknown>['meta'];
  /** Rows on the page being shown. */
  count: number;
  onPage: (page: number) => void;
}

/** "21 to 40 of 312" with Previous and Next. */
export function Pagination({ meta, count, onPage }: PaginationProps) {
  const first = count === 0 ? 0 : (meta.page - 1) * meta.limit + 1;
  const last = count === 0 ? 0 : first + count - 1;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3 text-sm">
      <p className="tabular text-muted" aria-live="polite">
        {formatNumber(first)} to {formatNumber(last)} of {formatNumber(meta.total)}
      </p>
      {meta.totalPages > 1 && (
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => onPage(meta.page - 1)} disabled={meta.page <= 1}>
            <ChevronLeft className="size-4" aria-hidden="true" />
            Previous
          </Button>
          <span className="tabular text-muted">
            Page {meta.page} of {meta.totalPages}
          </span>
          <Button variant="secondary" size="sm" onClick={() => onPage(meta.page + 1)} disabled={meta.page >= meta.totalPages}>
            Next
            <ChevronRight className="size-4" aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  );
}
