import type { ChecklistVersionView } from '@hi/contracts';
import { FileSpreadsheet, Upload } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { toast } from '@/components/ui/toast';
import type { ApiError } from '@/lib/api-client';
import { formatDate, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useTimezone } from '../shell/area';
import { useChecklistAction, useChecklistVersions } from './settings-api';

const STATUS: Record<ChecklistVersionView['status'], { label: string; className: string }> = {
  DRAFT: { label: 'Draft, not in use', className: 'bg-amber-tint text-amber-strong' },
  PUBLISHED: { label: 'In use', className: 'bg-leaf-tint text-leaf-strong' },
  RETIRED: { label: 'Retired', className: 'bg-idle-tint text-muted' },
};

function changeSummary(version: ChecklistVersionView): string {
  const total = { added: 0, removed: 0, changed: 0 };
  for (const template of version.templates) {
    total.added += template.changes?.added ?? 0;
    total.removed += template.changes?.removed ?? 0;
    total.changed += template.changes?.changed ?? 0;
  }
  if (total.added + total.removed + total.changed === 0) return 'Its questions are the same as the checklist in use.';
  return `Compared with the checklist in use: ${total.added} added, ${total.removed} removed, ${total.changed} changed.`;
}

function Draft({ version, onPublish, onDiscard }: { version: ChecklistVersionView; onPublish: () => void; onDiscard: () => void }) {
  return (
    <div className="mt-3 rounded-lg border border-line bg-sunken p-4">
      <p className="text-sm text-ink">{changeSummary(version)}</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th scope="col" className="py-1.5 pr-3 font-medium">Kind of space</th>
              <th scope="col" className="tabular px-3 py-1.5 text-right font-medium">Questions</th>
              <th scope="col" className="tabular px-3 py-1.5 text-right font-medium">Added</th>
              <th scope="col" className="tabular px-3 py-1.5 text-right font-medium">Removed</th>
              <th scope="col" className="tabular py-1.5 pl-3 text-right font-medium">Changed</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {version.templates.map((template) => (
              <tr key={template.key}>
                <th scope="row" className="py-1.5 pr-3 text-left font-normal text-ink">{template.name}</th>
                <td className="tabular px-3 py-1.5 text-right text-ink-soft">{formatNumber(template.questionCount)}</td>
                <td className="tabular px-3 py-1.5 text-right text-ink-soft">{template.changes?.added ?? 0}</td>
                <td className="tabular px-3 py-1.5 text-right text-ink-soft">{template.changes?.removed ?? 0}</td>
                <td className="tabular py-1.5 pl-3 text-right text-ink-soft">{template.changes?.changed ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-ink-soft">
        Weights read from the workbook: significant {version.weights.SIGNIFICANT}, moderate {version.weights.MODERATE}, aesthetic {version.weights.AESTHETIC}. Rating out of {version.maximumStars} stars.
      </p>
      {version.notes.length > 0 && (
        <details className="mt-3 text-xs text-ink-soft">
          <summary className="cursor-pointer font-medium text-ink">
            {version.notes.length} {version.notes.length === 1 ? 'thing' : 'things'} noticed while reading the workbook
          </summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {version.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </details>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button size="sm" onClick={onPublish}>
          Start using version {version.versionNo}
        </Button>
        <Button size="sm" variant="secondary" onClick={onDiscard}>
          Discard this draft
        </Button>
      </div>
    </div>
  );
}

/** The checklist versions: the one in use, a draft read from an uploaded workbook, and the retired ones. */
export function ChecklistVersionsCard() {
  const id = useId();
  const timezone = useTimezone();
  const input = useRef<HTMLInputElement>(null);
  const { data, error, isPending } = useChecklistVersions();
  const action = useChecklistAction();
  const [asking, setAsking] = useState<{ kind: 'publish' | 'discard'; version: ChecklistVersionView } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const hasDraft = data?.versions.some((version) => version.status === 'DRAFT') ?? false;

  async function handleFile(file: File | undefined) {
    if (input.current) input.current.value = '';
    if (!file) return;
    setUploadError(null);
    try {
      await action.mutateAsync({ kind: 'upload', file });
      toast.success('The workbook was read. Look over the draft below before using it.');
    } catch (caught) {
      const failure = caught as ApiError;
      setUploadError(failure.details[0]?.message ?? failure.message);
    }
  }

  async function confirm() {
    if (!asking) return;
    try {
      await action.mutateAsync({ kind: asking.kind, id: asking.version.id });
      toast.success(asking.kind === 'publish' ? `Version ${asking.version.versionNo} is now used for new inspections` : 'The draft was discarded');
      setAsking(null);
    } catch {
      // The dialog shows the reason and stays open.
    }
  }

  return (
    <Card aria-labelledby={`${id}-heading`}>
      <CardHeader
        headingId={`${id}-heading`}
        title="Inspection checklist"
        description="The questions, severities and defect levels come from the scoring workbook. Upload a new workbook to change them. The way the rating is calculated does not change."
      />
      <CardBody className="space-y-4">
        <div>
          <input ref={input} id={`${id}-file`} type="file" accept=".xlsx" className="sr-only" onChange={(event) => void handleFile(event.target.files?.[0])} />
          <Button variant="secondary" onClick={() => input.current?.click()} loading={action.isPending && action.variables?.kind === 'upload'} disabled={hasDraft}>
            {!(action.isPending && action.variables?.kind === 'upload') && <Upload className="size-4" aria-hidden="true" />}
            Upload a scoring workbook
          </Button>
          <p className="mt-2 text-xs text-muted">
            {hasDraft
              ? 'Publish or discard the draft below before uploading another workbook.'
              : 'An Excel file (.xlsx) with the same sheets and columns as the scoring workbook. It is read into a draft; nothing changes until you start using it.'}
          </p>
        </div>
        {uploadError && <ErrorNotice title="That workbook could not be used" message={uploadError} />}

        {isPending ? (
          <Skeleton className="h-24 w-full" role="status" aria-label="Loading checklist versions" />
        ) : !data ? (
          <ErrorNotice title="The checklist versions could not be loaded" message={error?.message ?? 'Try again in a moment.'} />
        ) : data.versions.length === 0 ? (
          <EmptyState icon={FileSpreadsheet} title="No checklist is loaded" description="Upload the scoring workbook to load its questions." />
        ) : (
          <ul className="divide-y divide-line border-t border-line">
            {data.versions.map((version) => (
              <li key={version.id} className="py-4 last:pb-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="text-sm font-medium text-ink">Version {version.versionNo}</p>
                  <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-medium', STATUS[version.status].className)}>{STATUS[version.status].label}</span>
                </div>
                <p className="tabular mt-1 text-xs text-muted">
                  {formatNumber(version.questionCount)} questions in {version.templates.length} kinds of space.{' '}
                  {version.publishedAt ? `In use since ${formatDate(version.publishedAt, timezone)}.` : `Uploaded ${formatDate(version.createdAt, timezone)}.`}{' '}
                  {formatNumber(version.inspections)} {version.inspections === 1 ? 'inspection was' : 'inspections were'} started with it.
                </p>
                {version.status === 'DRAFT' && (
                  <Draft version={version} onPublish={() => setAsking({ kind: 'publish', version })} onDiscard={() => setAsking({ kind: 'discard', version })} />
                )}
              </li>
            ))}
          </ul>
        )}
      </CardBody>

      <ConfirmDialog
        open={asking !== null}
        onClose={() => {
          action.reset();
          setAsking(null);
        }}
        title={asking?.kind === 'publish' ? `Start using version ${asking.version.versionNo}?` : 'Discard this draft?'}
        description={
          asking?.kind === 'publish'
            ? 'Inspections started from now on use this checklist. Inspections already started keep the checklist they began with, so their answers and ratings do not change.'
            : 'The draft is removed. The checklist in use stays as it is, and you can upload the workbook again later.'
        }
        confirmLabel={asking?.kind === 'publish' ? 'Start using it' : 'Discard draft'}
        cancelLabel="Not now"
        danger={asking?.kind === 'discard'}
        pending={action.isPending}
        error={action.isError && action.variables?.kind !== 'upload' ? action.error.message : null}
        onConfirm={() => void confirm()}
      />
    </Card>
  );
}
