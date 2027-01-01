import { MAX_BULK_REPORTS, type ListReportsQuery, type ReportRow } from '@hi/contracts';
import { Download, FileArchive, FileText, Mail, Search } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Rating, ReportStatusBadge, SourceTag } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { Select } from '@/components/ui/fields';
import { Pagination } from '@/components/ui/pagination';
import { SearchInput } from '@/components/ui/search-input';
import { toast } from '@/components/ui/toast';
import { formatDateTime } from '@/lib/format';
import { APP_NAME, cn } from '@/lib/utils';
import { useAreaPath, useTimezone } from '../shell/area';
import { saveAs } from './report-card';
import { fetchReport, fetchReportsZip, useReportRows } from './reports-api';
import { SendReportDialog } from './send-report-dialog';

const PAGE_SIZE = 20;
const APPROVED = new Set(['COMPLETED', 'REINSPECTION_REQUIRED']);
const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

function useReportsQuery(): [ListReportsQuery, (changes: Partial<ListReportsQuery>) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = useMemo<ListReportsQuery>(() => {
    const source = searchParams.get('source');
    const page = Number(searchParams.get('page') ?? '1');
    return {
      q: searchParams.get('q') || undefined,
      source: source === 'B2B' || source === 'B2C' ? source : undefined,
      page: Number.isInteger(page) && page > 0 ? page : 1,
      limit: PAGE_SIZE,
    };
  }, [searchParams]);
  const update = useCallback(
    (changes: Partial<ListReportsQuery>) => {
      const next = { ...query, ...changes };
      const params = new URLSearchParams();
      if (next.q) params.set('q', next.q);
      if (next.source) params.set('source', next.source);
      if (next.page > 1) params.set('page', String(next.page));
      setSearchParams(params);
    },
    [query, setSearchParams],
  );
  return [query, update];
}

/** Every inspection with a report: download one, email one, or download many as a ZIP. */
export function ReportsPage() {
  const id = useId();
  const area = useAreaPath();
  const timezone = useTimezone();
  const [query, updateQuery] = useReportsQuery();
  const { data, error, isPending, isFetching, isPlaceholderData, refetch } = useReportRows(query);
  // Chosen rows are remembered by inspection, so a choice survives moving between pages.
  const [chosen, setChosen] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [zipping, setZipping] = useState(false);
  const [emailing, setEmailing] = useState<{ id: string; code: string } | null>(null);

  useEffect(() => {
    document.title = `Reports | ${APP_NAME}`;
  }, []);

  const rows = data?.data ?? [];
  const ready = rows.filter((row) => row.status === 'READY');
  const allOnPage = ready.length > 0 && ready.every((row) => chosen.has(row.inspectionId));
  const onSearch = useCallback((q: string) => updateQuery({ q: q || undefined, page: 1 }), [updateQuery]);

  function toggle(row: ReportRow) {
    setChosen((current) => {
      const next = new Map(current);
      if (next.has(row.inspectionId)) next.delete(row.inspectionId);
      else next.set(row.inspectionId, row.inspectionCode);
      return next;
    });
  }

  function togglePage() {
    setChosen((current) => {
      const next = new Map(current);
      for (const row of ready) {
        if (allOnPage) next.delete(row.inspectionId);
        else next.set(row.inspectionId, row.inspectionCode);
      }
      return next;
    });
  }

  async function downloadOne(row: ReportRow) {
    setBusy(row.inspectionId);
    try {
      saveAs(await fetchReport(row.inspectionId, row.versionNo), `${row.inspectionCode}-inspection-report-v${row.versionNo}.pdf`);
    } catch (caught) {
      toast.error(`The report could not be downloaded: ${(caught as Error).message}`);
    } finally {
      setBusy(null);
    }
  }

  async function downloadChosen() {
    setZipping(true);
    try {
      const { blob, filename } = await fetchReportsZip([...chosen.keys()]);
      saveAs(blob, filename);
      toast.success(`Downloaded ${chosen.size} ${chosen.size === 1 ? 'report' : 'reports'} as one ZIP file`);
      setChosen(new Map());
    } catch (caught) {
      toast.error(`The reports could not be downloaded: ${(caught as Error).message}`);
    } finally {
      setZipping(false);
    }
  }

  const tooMany = chosen.size > MAX_BULK_REPORTS;
  const describe = (row: ReportRow) =>
    [`Version ${row.versionNo}`, row.pageCount ? `${row.pageCount} pages` : null, row.sizeBytes ? size(row.sizeBytes) : null].filter(Boolean).join(', ');

  return (
    <div>
      <h1 className="text-2xl font-semibold text-ink">Reports</h1>
      <p className="mt-1 text-sm text-muted">The newest report of each inspection. Tick several to download them together as one ZIP file.</p>

      <Card className="mt-6">
        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <SearchInput value={query.q ?? ''} onSearch={onSearch} placeholder="Search by code, project, unit or customer" label="Search reports" className="sm:max-w-sm" />
          <div className="sm:w-44">
            <label htmlFor={`${id}-source`} className="sr-only">
              Customer type
            </label>
            <Select id={`${id}-source`} value={query.source ?? ''} onChange={(event) => updateQuery({ source: (event.target.value || undefined) as ListReportsQuery['source'], page: 1 })}>
              <option value="">B2B and B2C</option>
              <option value="B2B">B2B projects</option>
              <option value="B2C">B2C bookings</option>
            </Select>
          </div>
          <div className="flex items-center gap-3 sm:ml-auto">
            {chosen.size > 0 && (
              <button type="button" className="rounded text-sm text-muted underline hover:text-ink" onClick={() => setChosen(new Map())}>
                Clear {chosen.size} chosen
              </button>
            )}
            <Button onClick={() => void downloadChosen()} disabled={chosen.size === 0 || tooMany} loading={zipping}>
              {!zipping && <FileArchive className="size-4" aria-hidden="true" />}
              Download {chosen.size > 0 ? chosen.size : ''} as ZIP
            </Button>
          </div>
        </div>
        {tooMany && <p className="px-4 pb-3 text-sm text-danger-strong">Choose at most {MAX_BULK_REPORTS} reports at a time.</p>}

        {isPending ? (
          <div className="space-y-3 border-t border-line p-5" role="status" aria-label="Loading reports">
            {Array.from({ length: 5 }, (_, index) => (
              <Skeleton key={index} className="h-12 w-full" />
            ))}
          </div>
        ) : !data ? (
          <div className="border-t border-line p-5">
            <ErrorNotice
              title="The reports could not be loaded"
              message={error?.message ?? 'Try again in a moment.'}
              action={
                <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
                  Try again
                </Button>
              }
            />
          </div>
        ) : rows.length === 0 ? (
          <div className="border-t border-line">
            {query.q || query.source ? (
              <EmptyState icon={Search} title="No reports match" description="Check the spelling, or clear the search and filter to see every report." />
            ) : (
              <EmptyState icon={FileText} title="No reports yet" description="A report is created by itself when an engineer submits an inspection, and again when it is approved." />
            )}
          </div>
        ) : (
          <div className={cn('transition-opacity', isPlaceholderData && 'opacity-60')} aria-busy={isPlaceholderData}>
            <div className="flex items-center gap-3 border-y border-line bg-sunken px-5 py-2.5 text-xs text-muted">
              <input id={`${id}-all`} type="checkbox" className="size-4 accent-brand" checked={allOnPage} onChange={togglePage} disabled={ready.length === 0} />
              <label htmlFor={`${id}-all`}>Choose every finished report on this page</label>
            </div>
            <ul className="divide-y divide-line">
              {rows.map((row) => {
                const isReady = row.status === 'READY';
                const canEmail = isReady && APPROVED.has(row.inspectionStatus);
                return (
                  <li key={row.inspectionId} className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <input
                        type="checkbox"
                        className="mt-1 size-4 shrink-0 accent-brand"
                        checked={chosen.has(row.inspectionId)}
                        onChange={() => toggle(row)}
                        disabled={!isReady}
                        aria-label={`Choose the report of ${row.inspectionCode}`}
                      />
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2">
                          <Link to={`${area}/inspections/${row.inspectionId}`} className="truncate rounded text-sm font-medium text-ink hover:text-brand-strong hover:underline">
                            {row.title}
                          </Link>
                          <SourceTag source={row.source} />
                          <ReportStatusBadge status={row.status} />
                        </p>
                        <p className="mt-0.5 truncate text-xs text-muted">
                          {row.inspectionCode}
                          {row.subtitle ? `, ${row.subtitle}` : ''}
                        </p>
                        <p className="tabular mt-1 text-xs text-ink-soft">
                          {describe(row)}
                          {row.generatedAt ? `, created ${formatDateTime(row.generatedAt, timezone)}` : ''}
                        </p>
                        <p className="mt-0.5 text-xs text-muted">
                          {row.lastSentTo ? `Emailed to ${row.lastSentTo} on ${formatDateTime(row.lastSentAt, timezone)}` : 'Not emailed yet'}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 pl-7 lg:pl-0">
                      <Rating value={row.overallRating} className="mr-2" />
                      <Button variant="secondary" size="sm" onClick={() => void downloadOne(row)} loading={busy === row.inspectionId} disabled={!isReady || busy !== null}>
                        {busy !== row.inspectionId && <Download className="size-4" aria-hidden="true" />}
                        Download
                        <span className="sr-only"> the report of {row.inspectionCode}</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setEmailing({ id: row.inspectionId, code: row.inspectionCode })}
                        disabled={!canEmail}
                        title={canEmail ? undefined : 'A report can be emailed once its inspection is approved'}
                      >
                        <Mail className="size-4" aria-hidden="true" />
                        Email
                        <span className="sr-only"> the report of {row.inspectionCode}</span>
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <Pagination meta={data.meta} count={rows.length} onPage={(page) => updateQuery({ page })} />
          </div>
        )}
      </Card>

      <SendReportDialog inspection={emailing} onClose={() => setEmailing(null)} />
    </div>
  );
}
