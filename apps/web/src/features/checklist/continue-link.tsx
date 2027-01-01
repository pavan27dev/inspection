import type { ChecklistProgress } from '@hi/contracts';
import { History } from 'lucide-react';
import { Link } from 'react-router-dom';
import { type Place } from '@/lib/resume';
import { cn } from '@/lib/utils';

/** The remembered place, if the inspection can still be worked on and the space still exists. */
export function usablePlace(place: Place | null, progress: ChecklistProgress | undefined): Place | null {
  if (!place || !progress?.permissions.edit) return null;
  const space = progress.spaces.find((item) => item.id === place.spaceId);
  // The space may have been renamed since; show its current name.
  return space ? { ...place, spaceName: space.name } : null;
}

/** Takes the engineer back to the space and question they were on. */
export function ContinueLink({ place, showInspection, className }: { place: Place; showInspection?: boolean; className?: string }) {
  return (
    <Link
      to={`/engineer/inspections/${place.inspectionId}/spaces/${place.spaceId}`}
      className={cn(
        'group flex items-center gap-3 rounded-lg border border-brand/30 bg-brand-tint px-4 py-3 hover:border-brand',
        className,
      )}
    >
      <History className="size-5 shrink-0 text-brand-strong" aria-hidden="true" />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-ink group-hover:underline">Continue where you stopped</span>
        <span className="block truncate text-sm text-ink-soft">
          {showInspection ? `${place.inspectionCode}, ` : ''}
          {place.spaceName}
          {place.questionNo ? `, question ${place.questionNo}` : ''}
        </span>
      </span>
    </Link>
  );
}
