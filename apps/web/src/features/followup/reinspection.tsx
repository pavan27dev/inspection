import {
  COMPARISON_OUTCOME_LABELS,
  requestReinspectionSchema,
  SEVERITY_LABELS,
  type ComparisonOutcome,
  type InspectionDetail,
} from '@hi/contracts';
import { GitCompareArrows, RefreshCcw } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Stars } from '@/components/stars';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { FieldError, Label } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';
import { useAreaPath } from '../shell/area';
import { useComparison, useRequestReinspection } from './followup-api';

/** How this inspection is linked to the one before it and the one after it. */
export function ReinspectionNotice({ inspection }: { inspection: InspectionDetail }) {
  const area = useAreaPath();
  const { previousInspection: previous, nextInspection: next } = inspection;
  if (!previous && !next) return null;
  return (
    <div className="mt-4 space-y-2">
      {previous && (
        <div className="flex gap-3 rounded-lg border border-violet/30 bg-violet-tint px-4 py-3 text-sm" role="note">
          <RefreshCcw className="mt-0.5 size-4 shrink-0 text-violet-strong" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-medium text-ink">
              Re-inspection of{' '}
              {/* An engineer may not have been on the earlier inspection, so it is named, not linked. */}
              {area === '/engineer' ? (
                <span className="tabular">{previous.code}</span>
              ) : (
                <Link to={`${area}/inspections/${previous.id}`} className="tabular rounded text-brand-strong hover:underline">
                  {previous.code}
                </Link>
              )}
            </p>
            {inspection.requestNote && <p className="mt-0.5 break-words text-ink-soft">Asked for: {inspection.requestNote}</p>}
          </div>
        </div>
      )}
      {next && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line bg-surface px-4 py-3 text-sm" role="note">
          <RefreshCcw className="size-4 shrink-0 text-violet-strong" aria-hidden="true" />
          <span className="text-ink">
            Re-inspection requested:{' '}
            {area === '/engineer' ? (
              <span className="tabular font-medium">{next.code}</span>
            ) : (
              <Link to={`${area}/inspections/${next.id}`} className="tabular rounded font-medium text-brand-strong hover:underline">
                {next.code}
              </Link>
            )}
          </span>
          <StatusBadge status={next.status} />
        </div>
      )}
    </div>
  );
}

/** Asks for a completed inspection to be checked again, then opens the new inspection so an engineer can be assigned. */
export function RequestReinspectionDialog({ inspection, open, onClose }: { inspection: InspectionDetail; open: boolean; onClose: () => void }) {
  const id = useId();
  const area = useAreaPath();
  const navigate = useNavigate();
  const request = useRequestReinspection(inspection.id);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = requestReinspectionSchema.safeParse({ note });
    if (!parsed.success) return setProblem(parsed.error.issues[0]?.message ?? 'Check the note');
    try {
      const created = await request.mutateAsync(parsed.data.note);
      toast.success(`${created.code} created. Assign an engineer to it.`);
      setNote('');
      onClose();
      void navigate(`${area}/inspections/${created.id}`);
    } catch (caught) {
      setProblem((caught as Error).message);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Request a re-inspection of ${inspection.code}`}
      description="A new inspection is created for the same home. It starts from this inspection's answers, and the engineer updates what has changed. This inspection and its rating stay as they are."
    >
      <form onSubmit={(event) => void handleSubmit(event)} noValidate>
        <Label htmlFor={`${id}-note`}>What should be checked again?</Label>
        <textarea
          id={`${id}-note`}
          rows={3}
          maxLength={1000}
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
            setProblem(null);
          }}
          aria-invalid={problem !== null || undefined}
          aria-describedby={problem ? `${id}-problem` : undefined}
          placeholder="For example: the builder reports the bathroom defects are fixed"
          className="mt-1.5 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-base text-ink placeholder:text-muted sm:text-sm"
        />
        {problem && <FieldError id={`${id}-problem`} message={problem} />}
        <DialogActions>
          <Button type="button" variant="secondary" onClick={onClose} disabled={request.isPending}>
            Not now
          </Button>
          <Button type="submit" loading={request.isPending}>
            Request re-inspection
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

const OUTCOME_STYLE: Record<ComparisonOutcome, string> = {
  RESOLVED: 'bg-leaf-tint text-leaf-strong',
  OPEN: 'bg-amber-tint text-amber-strong',
  CHANGED: 'bg-violet-tint text-violet-strong',
  NEW: 'bg-danger-tint text-danger-strong',
};

/** A re-inspection beside the inspection it follows: what was fixed, what is still open, what is new. */
export function ComparisonCard({ inspectionId }: { inspectionId: string }) {
  const id = useId();
  const { data, error, isPending, isFetching } = useComparison(inspectionId, true);
  const [only, setOnly] = useState<ComparisonOutcome | null>(null);

  if (isPending) {
    return (
      <Card className="space-y-3 p-5" role="status" aria-label="Loading comparison">
        <Skeleton className="h-5 w-56" />
        <Skeleton className="h-16 w-full" />
      </Card>
    );
  }
  if (!data) return <ErrorNotice title="The comparison could not be loaded" message={error?.message ?? 'Try again in a moment.'} />;

  const { totals } = data;
  const figures: Array<{ outcome: ComparisonOutcome; count: number }> = [
    { outcome: 'RESOLVED', count: totals.resolved },
    { outcome: 'OPEN', count: totals.open },
    { outcome: 'CHANGED', count: totals.changed },
    { outcome: 'NEW', count: totals.added },
  ];
  const spaces = data.spaces
    .map((space) => ({ ...space, items: space.items.filter((item) => only === null || item.outcome === only) }))
    .filter((space) => space.items.length > 0);

  return (
    // Dimmed while newer figures are on their way, so an older count is not read as current.
    <Card aria-labelledby={`${id}-heading`} aria-busy={isFetching} className={cn('transition-opacity', isFetching && 'opacity-60')}>
      <CardHeader
        headingId={`${id}-heading`}
        title={`Compared with ${data.previous.code}`}
        description={`${totals.previousDefects} ${totals.previousDefects === 1 ? 'defect was' : 'defects were'} recorded at the earlier inspection.`}
        action={<GitCompareArrows className="size-5 text-violet-strong" aria-hidden="true" />}
      />
      <CardBody>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
          <div>
            <dt className="text-sm text-muted">Rating then</dt>
            <dd className="mt-1.5">
              <Stars rating={data.previous.overallRating} />
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted">Rating now</dt>
            <dd className="mt-1.5">{data.overallRating === null ? <span className="text-sm text-muted">Not started</span> : <Stars rating={data.overallRating} />}</dd>
          </div>
        </dl>
        <div role="group" aria-label="Show" className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {figures.map(({ outcome, count }) => {
            const active = only === outcome;
            return (
              <button
                key={outcome}
                type="button"
                aria-pressed={active}
                onClick={() => setOnly(active ? null : outcome)}
                className={cn(
                  'rounded-lg border px-3 py-2 text-left transition-colors',
                  active ? 'border-brand bg-brand-tint' : 'border-line hover:border-line-strong hover:bg-sunken',
                )}
              >
                <span className="tabular block text-xl leading-none font-semibold text-ink">{count}</span>
                <span className="mt-1 block text-sm text-ink-soft">{COMPARISON_OUTCOME_LABELS[outcome]}</span>
              </button>
            );
          })}
        </div>
      </CardBody>

      {spaces.length === 0 ? (
        <p className="border-t border-line px-5 py-4 text-sm text-muted">
          {only ? `Nothing under ${COMPARISON_OUTCOME_LABELS[only]}.` : 'No defects at either inspection.'}
        </p>
      ) : (
        spaces.map((space) => (
          <section key={space.name} aria-label={space.name} className="border-t border-line">
            <h3 className="bg-sunken px-5 py-2 text-sm font-semibold text-ink">{space.name}</h3>
            <ul className="divide-y divide-line">
              {space.items.map((item) => (
                <li key={item.questionId} className="px-5 py-3 text-sm">
                  <p className="flex flex-wrap items-center gap-2 text-xs">
                    <span className={cn('rounded px-1.5 py-px font-medium', OUTCOME_STYLE[item.outcome])}>{COMPARISON_OUTCOME_LABELS[item.outcome]}</span>
                    <span className="tabular text-muted">Q{item.no}</span>
                    <span className="text-muted">
                      {item.parameter}, {SEVERITY_LABELS[item.severity].toLowerCase()}
                    </span>
                  </p>
                  <p className="mt-1 text-ink">{item.text}</p>
                  <dl className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
                    <div>
                      <dt className="text-xs text-muted">Then</dt>
                      <dd className="text-ink-soft">
                        {item.previous ? item.previous.label : 'No defect'}
                        {item.previous?.remarks && <span className="block text-xs text-muted">{item.previous.remarks}</span>}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">Now</dt>
                      <dd className="text-ink-soft">
                        {item.current ? item.current.label : 'Not answered'}
                        {item.current?.remarks && <span className="block text-xs text-muted">{item.current.remarks}</span>}
                      </dd>
                    </div>
                  </dl>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </Card>
  );
}
