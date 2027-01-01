import type { ReportView } from '@hi/contracts';
import { Download, ExternalLink, FileText, LoaderCircle, Mail } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { toast } from '@/components/ui/toast';
import { formatDateTime } from '@/lib/format';
import { useCurrentUser } from '../auth/auth-context';
import { useTimezone } from '../shell/area';
import { fetchReport, useCreateReport, useReportDeliveries, useReports } from './reports-api';
import { SendReportDialog } from './send-report-dialog';

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export function saveAs(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  // Long enough for the browser to start saving before the address is released.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function ReportActions({ report, inspectionCode, primary }: { report: ReportView; inspectionCode: string; primary: boolean }) {
  const [busy, setBusy] = useState<'download' | 'open' | null>(null);

  async function run(action: 'download' | 'open') {
    // Opened before the wait, so the browser treats the new tab as the person's own click.
    const tab = action === 'open' ? window.open('', '_blank') : null;
    setBusy(action);
    try {
      const blob = await fetchReport(report.inspectionId, report.versionNo);
      if (tab) tab.location.href = URL.createObjectURL(blob);
      else saveAs(blob, `${inspectionCode}-inspection-report-v${report.versionNo}.pdf`);
    } catch (caught) {
      tab?.close();
      toast.error(`The report could not be opened: ${(caught as Error).message}`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex shrink-0 gap-2">
      <Button variant={primary ? 'primary' : 'secondary'} size={primary ? 'md' : 'sm'} onClick={() => void run('download')} loading={busy === 'download'} disabled={busy !== null}>
        {busy !== 'download' && <Download className="size-4" aria-hidden="true" />}
        Download
        <span className="sr-only"> version {report.versionNo}</span>
      </Button>
      <Button variant="secondary" size={primary ? 'md' : 'sm'} onClick={() => void run('open')} loading={busy === 'open'} disabled={busy !== null}>
        {busy !== 'open' && <ExternalLink className="size-4" aria-hidden="true" />}
        Open
        <span className="sr-only"> version {report.versionNo}</span>
      </Button>
    </div>
  );
}

/**
 * The PDF report of an approved inspection: create it, watch it being created, download it.
 * Each request makes a new version; earlier versions stay available.
 */
export function ReportCard({ inspectionId, approved = false }: { inspectionId: string; approved?: boolean }) {
  const id = useId();
  const timezone = useTimezone();
  const { data, error, isPending } = useReports(inspectionId);
  const create = useCreateReport(inspectionId);
  // The office emails the report to the customer; the engineer does not.
  const office = useCurrentUser().role !== 'ENGINEER';
  const deliveries = useReportDeliveries(inspectionId, office && approved);
  const [sending, setSending] = useState(false);
  const lastSent = deliveries.data?.deliveries.find((delivery) => delivery.status === 'SENT');

  if (isPending) {
    return (
      <Card className="space-y-3 p-5" role="status" aria-label="Loading report">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-11 w-full" />
      </Card>
    );
  }
  if (!data) return <ErrorNotice title="The report could not be loaded" message={error?.message ?? 'Try again in a moment.'} />;

  const [latest, ...earlier] = data.reports;
  const creating = latest?.status === 'QUEUED' || latest?.status === 'PROCESSING';
  const ready = data.reports.filter((report) => report.status === 'READY');
  const newestReady = ready[0];
  const older = earlier.filter((report) => report.status === 'READY' && report.id !== newestReady?.id);

  async function handleCreate() {
    try {
      await create.mutateAsync();
    } catch (caught) {
      toast.error((caught as Error).message);
    }
  }

  const describe = (report: ReportView) =>
    [
      `Version ${report.versionNo}`,
      report.pageCount ? `${report.pageCount} pages` : null,
      report.sizeBytes ? size(report.sizeBytes) : null,
      report.generatedAt ? `created ${formatDateTime(report.generatedAt, timezone)}` : null,
      report.requestedBy ? `by ${report.requestedBy}` : null,
    ]
      .filter(Boolean)
      .join(', ');

  return (
    <Card aria-labelledby={`${id}-heading`}>
      <CardHeader
        headingId={`${id}-heading`}
        title="Report"
        description="An A4 PDF with the rating and, space by space, the details of each space and every issue with its photos."
        action={<FileText className="size-5 text-brand" aria-hidden="true" />}
      />
      <CardBody className="space-y-4">
        {creating && (
          <p className="flex items-start gap-3 rounded-lg bg-brand-tint px-4 py-3 text-sm text-ink" role="status">
            <LoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin text-brand-strong motion-reduce:animate-none" aria-hidden="true" />
            <span>
              Creating version {latest.versionNo}. This usually takes under a minute. You can leave this page; you will get a notification when it is ready.
            </span>
          </p>
        )}

        {latest?.status === 'FAILED' && !creating && (
          <p className="rounded-lg bg-danger-tint px-4 py-3 text-sm text-danger-strong" role="alert">
            Version {latest.versionNo} was not created. {latest.error}
          </p>
        )}

        {newestReady ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="min-w-0 text-sm text-ink">{describe(newestReady)}</p>
            <ReportActions report={newestReady} inspectionCode={data.inspectionCode} primary />
          </div>
        ) : (
          !creating && <p className="text-sm text-muted">{data.canGenerate || data.blockedReason ? 'No report has been created yet.' : 'The office has not created a report yet.'}</p>
        )}

        {data.blockedReason && <p className="text-sm text-amber-strong">{data.blockedReason}</p>}

        {office && newestReady && (
          <div className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="min-w-0 text-sm text-ink-soft">
              {!approved
                ? 'The report can be emailed to the customer once the inspection is approved.'
                : lastSent
                  ? `Last emailed to ${lastSent.to} on ${formatDateTime(lastSent.sentAt, timezone)}.`
                  : 'Not emailed to anyone yet.'}
            </p>
            {approved && (
              <Button variant="secondary" size="sm" className="shrink-0" onClick={() => setSending(true)}>
                <Mail className="size-4" aria-hidden="true" />
                Email report
              </Button>
            )}
          </div>
        )}

        {data.canGenerate && (
          <div>
            <Button variant={newestReady ? 'secondary' : 'primary'} onClick={() => void handleCreate()} loading={create.isPending}>
              {latest?.status === 'FAILED' ? 'Try again' : newestReady ? 'Create a new version' : 'Create report'}
            </Button>
            {newestReady && <p className="mt-2 text-xs text-muted">A new version prints the inspection as it is now. Earlier versions are kept.</p>}
          </div>
        )}
      </CardBody>

      {older.length > 0 && (
        <section aria-label="Earlier versions" className="border-t border-line">
          <h3 className="px-5 pt-4 text-sm font-semibold text-ink">Earlier versions</h3>
          <ul className="divide-y divide-line px-5 pb-2">
            {older.map((report) => (
              <li key={report.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="min-w-0 text-sm text-ink-soft">{describe(report)}</p>
                <ReportActions report={report} inspectionCode={data.inspectionCode} primary={false} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <SendReportDialog inspection={sending ? { id: inspectionId, code: data.inspectionCode } : null} onClose={() => setSending(false)} />
    </Card>
  );
}
