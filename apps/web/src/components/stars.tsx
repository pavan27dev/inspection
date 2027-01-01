import { wholeStars } from '@hi/contracts';
import { Star } from 'lucide-react';
import { cn } from '@/lib/utils';

interface StarsProps {
  /** 0 to 5, or null when there is nothing to rate yet. */
  rating: number | null;
  size?: 'sm' | 'lg';
  className?: string;
}

/**
 * A rating as the workbook draws it: the figure to one decimal place and a strip of
 * five stars filled to the nearest whole star.
 */
export function Stars({ rating, size = 'sm', className }: StarsProps) {
  if (rating === null) return <span className={cn('text-sm text-muted', className)}>Not rated</span>;
  const filled = wholeStars(rating);
  const star = size === 'lg' ? 'size-5' : 'size-3.5';
  return (
    <span className={cn('inline-flex items-center gap-2 whitespace-nowrap', className)}>
      <span className={cn('tabular font-semibold text-ink', size === 'lg' ? 'text-2xl leading-none' : 'text-sm')}>
        {rating.toFixed(1)}
      </span>
      <span className="flex gap-0.5" aria-hidden="true">
        {Array.from({ length: 5 }, (_, index) => (
          <Star key={index} className={cn(star, index < filled ? 'fill-amber text-amber' : 'text-line-strong')} />
        ))}
      </span>
      <span className="sr-only">out of 5, shown as {filled} of 5 stars</span>
    </span>
  );
}
