import {
  returnInspectionSchema,
  spaceInputSchema,
  type ChecklistProgress,
  type SpaceInput,
  type SpaceSummary,
} from '@hi/contracts';
import { ChevronRight, ClipboardCheck, Plus, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Stars } from '@/components/stars';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { Select, SelectField, TextField } from '@/components/ui/fields';
import { FieldError, Input, Label } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import type { ApiError } from '@/lib/api-client';
import { formatNumber } from '@/lib/format';
import { useOfflineState } from '@/lib/offline/outbox';
import { clearSetupDraft, forgetPlace, readPlace, readSetupDraft, saveSetupDraft } from '@/lib/resume';
import { cn } from '@/lib/utils';
import { useAreaPath } from '../shell/area';
import { ContinueLink, usablePlace } from './continue-link';
import {
  keepSpaceForOffline,
  useAddSpace,
  useApproveInspection,
  useChecklistInfo,
  useChecklistProgress,
  useRemoveSpace,
  useRenameSpace,
  useReturnInspection,
  useStartInspection,
  useSubmitInspection,
} from './checklist-api';

/**
 * The checklist side of an inspection: start it, see each space's progress and rating,
 * submit it, and review it. What is offered follows the permissions the API returns.
 */
export function ChecklistPanel({ inspectionId }: { inspectionId: string }) {
  const { data: progress, error, isPending, isFetching, refetch } = useChecklistProgress(inspectionId);

  if (isPending) {
    return (
      <Card className="space-y-3 p-5" role="status" aria-label="Loading checklist">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </Card>
    );
  }
  if (!progress) {
    return (
      <ErrorNotice
        title="The checklist could not be loaded"
        message={error?.message ?? 'Try again in a moment.'}
        action={
          <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
            Try again
          </Button>
        }
      />
    );
  }
  if (progress.permissions.start) {
    return progress.previous ? <StartAgainCard progress={progress} /> : <StartCard inspectionId={inspectionId} />;
  }
  if (progress.spaces.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={ClipboardCheck}
          title={progress.status === 'CANCELLED' ? 'This inspection was cancelled' : 'Not started yet'}
          description={
            progress.status === 'NOT_ASSIGNED'
              ? 'Assign an engineer. The checklist and ratings appear here once the engineer starts.'
              : 'The checklist and ratings appear here once the engineer starts the inspection.'
          }
        />
      </Card>
    );
  }
  return <ProgressCard progress={progress} />;
}

// ---------------------------------------------------------------------------
// Starting
// ---------------------------------------------------------------------------

interface SpaceRow extends SpaceInput {
  key: number;
}

function StartCard({ inspectionId }: { inspectionId: string }) {
  const id = useId();
  const info = useChecklistInfo(true);
  const start = useStartInspection(inspectionId);
  // Changes made before starting are kept on the device, so a reload does not undo them.
  const [rows, setRows] = useState<SpaceRow[] | null>(() => readSetupDraft(inspectionId));
  const [problem, setProblem] = useState<string | null>(null);

  // The list starts from the workbook's spaces and stays the engineer's own once they change it.
  const spaces = rows ?? info.data?.defaultSpaces.map((space, index) => ({ ...space, key: index })) ?? [];
  const change = (next: SpaceRow[]) => {
    setRows(next);
    saveSetupDraft(inspectionId, next);
    setProblem(null);
  };
  const questionsFor = (key: string) => info.data?.templates.find((template) => template.key === key)?.questionCount ?? 0;
  const total = spaces.reduce((sum, space) => sum + questionsFor(space.templateKey), 0);

  async function handleStart() {
    const names = spaces.map((space) => space.name.trim().toLowerCase());
    if (spaces.length === 0) return setProblem('Add at least one space.');
    if (names.some((name) => name === '')) return setProblem('Give every space a name.');
    if (new Set(names).size !== names.length) return setProblem('Two spaces have the same name.');
    try {
      await start.mutateAsync(spaces.map(({ name, templateKey }) => ({ name: name.trim(), templateKey })));
      clearSetupDraft(inspectionId);
      toast.success('Inspection started');
    } catch (caught) {
      setProblem((caught as ApiError).message);
    }
  }

  return (
    <Card aria-labelledby={`${id}-heading`}>
      <CardHeader
        headingId={`${id}-heading`}
        title="Start the inspection"
        description="These are the spaces you will inspect. Change them to match the home: rename, remove, or add a room. You can still add or remove spaces after starting."
      />
      <CardBody>
        {info.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : info.error ? (
          <ErrorNotice title="The checklist could not be loaded" message={info.error.message} />
        ) : (
          <>
            <ul className="space-y-2">
              {spaces.map((space, index) => (
                <li key={space.key} className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[1fr_12rem_auto]">
                  <Input
                    aria-label={`Name of space ${index + 1}`}
                    value={space.name}
                    maxLength={60}
                    onChange={(event) => change(spaces.map((item) => (item.key === space.key ? { ...item, name: event.target.value } : item)))}
                  />
                  <Select
                    className="col-span-2 row-start-2 sm:col-span-1 sm:row-start-auto"
                    aria-label={`Checklist for ${space.name || `space ${index + 1}`}`}
                    value={space.templateKey}
                    onChange={(event) => change(spaces.map((item) => (item.key === space.key ? { ...item, templateKey: event.target.value } : item)))}
                  >
                    {info.data?.templates.map((template) => (
                      <option key={template.key} value={template.key}>
                        {template.name} ({template.questionCount})
                      </option>
                    ))}
                  </Select>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11"
                    onClick={() => change(spaces.filter((item) => item.key !== space.key))}
                    aria-label={`Remove ${space.name || `space ${index + 1}`}`}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  change([
                    ...spaces,
                    { key: Math.max(-1, ...spaces.map((space) => space.key)) + 1, name: '', templateKey: info.data?.templates[0]?.key ?? '' },
                  ])
                }
              >
                <Plus className="size-4" aria-hidden="true" />
                Add space
              </Button>
              <p className="tabular text-sm text-muted" aria-live="polite">
                {spaces.length} {spaces.length === 1 ? 'space' : 'spaces'}, {formatNumber(total)} questions
              </p>
            </div>
            {problem && <p className="mt-3 text-sm text-danger-strong" role="alert">{problem}</p>}
            <Button className="mt-5 w-full sm:w-auto" onClick={() => void handleStart()} loading={start.isPending}>
              Start inspection
            </Button>
          </>
        )}
      </CardBody>
    </Card>
  );
}

/** Starting a re-inspection: nothing to set up, because it begins as a copy of the inspection it follows. */
function StartAgainCard({ progress }: { progress: ChecklistProgress }) {
  const id = useId();
  const start = useStartInspection(progress.inspectionId);
  const previous = progress.previous!;
  const [problem, setProblem] = useState<string | null>(null);

  async function handleStart() {
    try {
      await start.mutateAsync(undefined);
      toast.success('Re-inspection started');
    } catch (caught) {
      setProblem((caught as ApiError).message);
    }
  }

  return (
    <Card aria-labelledby={`${id}-heading`}>
      <CardHeader
        headingId={`${id}-heading`}
        title="Start the re-inspection"
        description={`This starts from the answers of ${previous.code}: the same ${previous.spaceCount} ${previous.spaceCount === 1 ? 'space' : 'spaces'}, with ${previous.defectCount} ${previous.defectCount === 1 ? 'defect' : 'defects'} to check again. Change only what has changed. ${previous.code} itself is not touched.`}
      />
      <CardBody>
        {problem && <p className="mb-3 text-sm text-danger-strong" role="alert">{problem}</p>}
        <Button className="w-full sm:w-auto" onClick={() => void handleStart()} loading={start.isPending}>
          Start re-inspection
        </Button>
      </CardBody>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Progress, submit and review
// ---------------------------------------------------------------------------

function SpaceProgress({ space }: { space: SpaceSummary }) {
  const percent = space.questionCount === 0 ? 0 : Math.round((space.answeredCount / space.questionCount) * 100);
  const done = space.answeredCount === space.questionCount;
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-idle-tint" aria-hidden="true">
        <div className={cn('h-full rounded-full', done ? 'bg-leaf' : 'bg-brand')} style={{ width: `${percent}%` }} />
      </div>
      <span className="tabular text-xs whitespace-nowrap text-muted">
        {space.answeredCount} of {space.questionCount}
      </span>
    </div>
  );
}

function ProgressCard({ progress }: { progress: ChecklistProgress }) {
  const area = useAreaPath();
  const id = useId();
  const { inspectionId, permissions } = progress;
  const submit = useSubmitInspection(inspectionId);
  const approve = useApproveInspection(inspectionId);
  const remove = useRemoveSpace(inspectionId);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<SpaceSummary | null>(null);
  const [removing, setRemoving] = useState<SpaceSummary | null>(null);
  const [confirming, setConfirming] = useState<'submit' | 'approve' | null>(null);
  const [returning, setReturning] = useState(false);

  const offline = useOfflineState();
  const unsent = offline.pendingAnswers + offline.pendingPhotos;

  // While the engineer has a connection, every space is loaded in the background, so the
  // whole inspection can be continued later from a place without one.
  const spaceIds = progress.spaces.map((space) => space.id).join(',');
  useEffect(() => {
    if (!permissions.edit || !offline.online) return;
    for (const spaceId of spaceIds.split(',').filter(Boolean)) void keepSpaceForOffline(spaceId);
  }, [permissions.edit, offline.online, spaceIds]);

  const remaining = progress.questionCount - progress.answeredCount;
  const defects = progress.spaces.reduce((sum, space) => sum + space.defectCount, 0);
  const final = progress.status === 'COMPLETED';
  const place = usablePlace(readPlace(inspectionId), progress);

  async function run(action: 'submit' | 'approve') {
    try {
      await (action === 'submit' ? submit : approve).mutateAsync();
      if (action === 'submit') forgetPlace(inspectionId);
      toast.success(action === 'submit' ? 'Submitted for review' : 'Inspection approved');
      setConfirming(null);
    } catch {
      // The reason is shown in the dialog.
    }
  }

  async function handleRemove() {
    if (!removing) return;
    try {
      await remove.mutateAsync(removing.id);
      toast.success(`${removing.name} removed`);
      setRemoving(null);
    } catch {
      // The reason is shown in the dialog.
    }
  }

  return (
    <Card aria-labelledby={`${id}-heading`}>
      <CardHeader
        headingId={`${id}-heading`}
        title="Checklist and rating"
        description={
          progress.checklist
            ? `Scored by checklist version ${progress.checklist.versionNo}, from the workbook "${progress.checklist.name}".`
            : undefined
        }
      />
      <CardBody>
        {place && remaining > 0 && <ContinueLink place={place} className="mb-5" />}
        {progress.returnNote && (
          <div className="mb-5 flex gap-3 rounded-lg border border-amber/40 bg-amber-tint px-4 py-3 text-sm" role="status">
            <Undo2 className="mt-0.5 size-4 shrink-0 text-amber-strong" aria-hidden="true" />
            <div>
              <p className="font-medium text-amber-strong">Sent back for correction{progress.reviewedBy ? ` by ${progress.reviewedBy}` : ''}</p>
              <p className="mt-0.5 text-ink-soft">{progress.returnNote}</p>
            </div>
          </div>
        )}

        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          <div className="col-span-2">
            <dt className="text-sm text-muted">{final ? 'Property rating' : 'Property rating so far'}</dt>
            <dd className="mt-1.5">
              <Stars rating={progress.overallRating} size="lg" />
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted">Answered</dt>
            <dd className="tabular mt-1 text-2xl leading-none font-semibold text-ink">
              {formatNumber(progress.answeredCount)}
              <span className="ml-1 text-sm font-normal text-muted">of {formatNumber(progress.questionCount)}</span>
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted">Defects recorded</dt>
            <dd className="tabular mt-1 text-2xl leading-none font-semibold text-ink">{formatNumber(defects)}</dd>
          </div>
        </dl>
        <p className="mt-3 text-xs text-muted">
          The rating is the average of the spaces below. Each space is its score divided by its maximum, times 5.
          Unanswered questions count as no score until they are answered.
        </p>
      </CardBody>

      <ul className="divide-y divide-line border-t border-line">
        {progress.spaces.map((space) => (
          <li key={space.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:gap-4">
            <Link
              to={`${area}/inspections/${inspectionId}/spaces/${space.id}`}
              className="group flex min-w-0 flex-1 items-center justify-between gap-3 rounded"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-ink group-hover:text-brand-strong group-hover:underline">
                  {space.name}
                </span>
                <span className="block text-xs text-muted">
                  {space.templateName} checklist
                  {space.defectCount > 0 ? `, ${space.defectCount} ${space.defectCount === 1 ? 'defect' : 'defects'}` : ''}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-4">
                <SpaceProgress space={space} />
                <Stars rating={space.rating} className="hidden w-32 justify-end sm:inline-flex" />
                <ChevronRight className="size-4 text-muted" aria-hidden="true" />
              </span>
            </Link>
            <div className="flex items-center justify-between gap-2 sm:hidden">
              <Stars rating={space.rating} />
            </div>
            {permissions.editSpaces && (
              <div className="-ml-2 flex shrink-0 gap-1 sm:ml-0">
                <Button variant="ghost" size="sm" className="h-8 px-2 text-[13px]" onClick={() => setRenaming(space)}>
                  Rename<span className="sr-only"> {space.name}</span>
                </Button>
                <Button variant="ghost" size="sm" className="h-8 px-2 text-[13px] text-danger-strong" onClick={() => setRemoving(space)}>
                  Remove<span className="sr-only"> {space.name}</span>
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {(permissions.edit || permissions.review) && (
        <div className="flex flex-col gap-3 border-t border-line px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          {permissions.edit ? (
            <>
              {permissions.editSpaces ? (
                <Button variant="secondary" onClick={() => setAdding(true)}>
                  <Plus className="size-4" aria-hidden="true" />
                  Add space
                </Button>
              ) : (
                <p className="text-sm text-muted">Open each space and use <span className="font-medium text-ink-soft">To re-check</span> to go through last time's defects.</p>
              )}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                {!offline.online || unsent > 0 ? (
                  <p className="text-sm text-muted">
                    {offline.online ? 'Send what is waiting on this phone before submitting.' : 'Connect to the internet to submit.'}
                  </p>
                ) : (
                  remaining > 0 && (
                    <p className="tabular text-sm text-muted">
                      {formatNumber(remaining)} {remaining === 1 ? 'question' : 'questions'} left to answer
                    </p>
                  )
                )}
                <Button onClick={() => setConfirming('submit')} disabled={!permissions.submit || !offline.online || unsent > 0}>
                  Submit for review
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-muted">Open a space to read its answers before you decide.</p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button variant="secondary" onClick={() => setReturning(true)}>
                  <Undo2 className="size-4" aria-hidden="true" />
                  Send back
                </Button>
                <Button onClick={() => setConfirming('approve')}>Approve and complete</Button>
              </div>
            </>
          )}
        </div>
      )}

      <Dialog open={adding} onClose={() => setAdding(false)} title="Add a space">
        <SpaceForm inspectionId={inspectionId} onClose={() => setAdding(false)} />
      </Dialog>
      <Dialog open={renaming !== null} onClose={() => setRenaming(null)} title={`Rename ${renaming?.name ?? ''}`}>
        {renaming && <RenameForm inspectionId={inspectionId} space={renaming} onClose={() => setRenaming(null)} />}
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        onClose={() => {
          remove.reset();
          setRemoving(null);
        }}
        title={`Remove ${removing?.name ?? ''}?`}
        description={
          removing && removing.answeredCount > 0
            ? `Its ${removing.answeredCount} ${removing.answeredCount === 1 ? 'answer is' : 'answers are'} deleted with it and cannot be brought back.`
            : 'The space has no answers yet.'
        }
        confirmLabel="Remove space"
        danger
        pending={remove.isPending}
        error={remove.error?.message ?? null}
        onConfirm={() => void handleRemove()}
      />
      <ConfirmDialog
        open={confirming === 'submit'}
        onClose={() => {
          submit.reset();
          setConfirming(null);
        }}
        title="Submit this inspection for review?"
        description="You will not be able to change answers after submitting, unless the reviewer sends the inspection back to you."
        confirmLabel="Submit for review"
        cancelLabel="Not yet"
        pending={submit.isPending}
        error={submit.error?.message ?? null}
        onConfirm={() => void run('submit')}
      />
      <ConfirmDialog
        open={confirming === 'approve'}
        onClose={() => {
          approve.reset();
          setConfirming(null);
        }}
        title="Approve this inspection?"
        description="It is marked completed, its rating becomes final and the engineer is notified."
        confirmLabel="Approve and complete"
        cancelLabel="Not yet"
        pending={approve.isPending}
        error={approve.error?.message ?? null}
        onConfirm={() => void run('approve')}
      />
      <Dialog
        open={returning}
        onClose={() => setReturning(false)}
        title="Send back to the engineer"
        description="The inspection reopens for the engineer, who sees your note at the top of the checklist."
      >
        <ReturnForm inspectionId={inspectionId} onClose={() => setReturning(false)} />
      </Dialog>
    </Card>
  );
}

function SpaceForm({ inspectionId, onClose }: { inspectionId: string; onClose: () => void }) {
  const id = useId();
  const info = useChecklistInfo(true);
  const add = useAddSpace(inspectionId);
  const [name, setName] = useState('');
  const [templateKey, setTemplateKey] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = spaceInputSchema.safeParse({ name, templateKey });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message])));
      return;
    }
    try {
      await add.mutateAsync(parsed.data);
      toast.success(`${parsed.data.name} added`);
      onClose();
    } catch (caught) {
      setErrors({ name: (caught as ApiError).message });
    }
  }

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
      <TextField
        id={`${id}-name`}
        label="Name"
        value={name}
        onChange={(value) => {
          setName(value);
          setErrors({});
        }}
        error={errors.name}
        placeholder="Balcony"
        autoComplete="off"
        autoFocus
      />
      <SelectField
        id={`${id}-template`}
        label="Checklist"
        value={templateKey}
        onChange={(value) => {
          setTemplateKey(value);
          setErrors({});
        }}
        placeholder="Choose a checklist"
        options={(info.data?.templates ?? []).map((template) => ({
          value: template.key,
          label: `${template.name} (${template.questionCount} questions)`,
        }))}
        error={errors.templateKey}
        hint="A store room uses the Bedroom checklist; a balcony or terrace uses External."
        disabled={info.isPending}
      />
      <DialogActions>
        <Button variant="secondary" onClick={onClose} disabled={add.isPending}>
          Cancel
        </Button>
        <Button type="submit" loading={add.isPending}>
          Add space
        </Button>
      </DialogActions>
    </form>
  );
}

function RenameForm({ inspectionId, space, onClose }: { inspectionId: string; space: SpaceSummary; onClose: () => void }) {
  const id = useId();
  const rename = useRenameSpace(inspectionId);
  const [name, setName] = useState(space.name);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (name.trim() === '') return setError('Enter a name for the space');
    try {
      await rename.mutateAsync({ spaceId: space.id, name: name.trim() });
      toast.success('Space renamed');
      onClose();
    } catch (caught) {
      setError((caught as ApiError).message);
    }
  }

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)}>
      <TextField
        id={id}
        label="Name"
        value={name}
        maxLength={60}
        onChange={(value) => {
          setName(value);
          setError(null);
        }}
        error={error ?? undefined}
        autoComplete="off"
        autoFocus
      />
      <DialogActions>
        <Button variant="secondary" onClick={onClose} disabled={rename.isPending}>
          Cancel
        </Button>
        <Button type="submit" loading={rename.isPending}>
          Save name
        </Button>
      </DialogActions>
    </form>
  );
}

function ReturnForm({ inspectionId, onClose }: { inspectionId: string; onClose: () => void }) {
  const id = useId();
  const send = useReturnInspection(inspectionId);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = returnInspectionSchema.safeParse({ note });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Say what needs to be corrected');
    try {
      await send.mutateAsync(parsed.data.note);
      toast.success('Sent back to the engineer');
      onClose();
    } catch (caught) {
      setError((caught as ApiError).message);
    }
  }

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)}>
      <Label htmlFor={id}>What needs to be corrected</Label>
      <textarea
        id={id}
        rows={4}
        maxLength={1000}
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
          setError(null);
        }}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={cn(
          'mt-1.5 w-full rounded-lg border bg-surface px-3 py-2 text-base text-ink sm:text-sm',
          error ? 'border-danger' : 'border-line-strong hover:border-muted',
        )}
        autoFocus
      />
      <FieldError id={`${id}-error`} message={error ?? undefined} />
      <DialogActions>
        <Button variant="secondary" onClick={onClose} disabled={send.isPending}>
          Cancel
        </Button>
        <Button type="submit" loading={send.isPending}>
          Send back
        </Button>
      </DialogActions>
    </form>
  );
}
