import {
  PROJECT_TYPE_LABELS,
  type DashboardInspectionRow,
  type DashboardProjectRow,
  type DashboardReportRow,
} from '@hi/contracts';
import { Building2, CalendarClock, CircleCheckBig, ClipboardList, FileText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Rating, ReportStatusBadge, SourceTag, StatusBadge } from '@/components/status';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { formatDate, formatDateTime, formatNumber } from '@/lib/format';
import { useAreaPath } from '../../shell/area';

export function InspectionIdentity({ row }: { row: DashboardInspectionRow }) {
  // The same cards serve the Super Admin's and the Admin's home screens: links stay in the viewer's own area.
  const area = useAreaPath();
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-2">
        <Link
          to={`${area}/inspections/${row.id}`}
          className="truncate rounded text-sm font-medium text-ink hover:text-brand-strong hover:underline"
        >
          {row.title}
        </Link>
        <SourceTag source={row.source} />
      </p>
      <p className="mt-0.5 truncate text-xs text-muted">
        {row.code}
        {row.subtitle ? `, ${row.subtitle}` : ''}
      </p>
    </div>
  );
}

/** The full-width table of latest activity. Collapses to stacked rows on a phone. */
export function RecentInspectionsCard({ rows, timezone }: { rows: DashboardInspectionRow[]; timezone: string }) {
  return (
    <Card aria-labelledby="recent-inspections-heading">
      <CardHeader
        headingId="recent-inspections-heading"
        title="Recent inspections"
        description="Most recently updated in the selected period."
      />
      {rows.length === 0 ? (
        <CardBody>
          <EmptyState
            icon={ClipboardList}
            title="No inspections in this period"
            description="Inspections appear here as soon as they are created for a unit or a booking."
          />
        </CardBody>
      ) : (
        <>
          {/* Table from the md breakpoint up */}
          <div className="mt-3 hidden overflow-x-auto pb-2 md:block">
            <table className="w-full text-sm">
              <thead className="border-y border-line bg-sunken text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="px-5 py-2.5 font-medium">Inspection</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Engineer</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Inspection date</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Rating</th>
                  <th scope="col" className="px-5 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="max-w-xs px-5 py-3">
                      <InspectionIdentity row={row} />
                    </td>
                    <td className="px-3 py-3 text-ink-soft">
                      {row.engineerName ?? <span className="text-muted">Unassigned</span>}
                    </td>
                    <td className="tabular px-3 py-3 whitespace-nowrap text-ink-soft">
                      {formatDateTime(row.scheduledAt, timezone)}
                    </td>
                    <td className="px-3 py-3">
                      <Rating value={row.overallRating} />
                    </td>
                    <td className="px-5 py-3">
                      <StatusBadge status={row.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Stacked rows on small screens */}
          <ul className="mt-3 divide-y divide-line border-t border-line md:hidden">
            {rows.map((row) => (
              <li key={row.id} className="px-5 py-3">
                <div className="flex items-start justify-between gap-3">
                  <InspectionIdentity row={row} />
                  <StatusBadge status={row.status} />
                </div>
                <p className="tabular mt-1.5 text-xs text-muted">
                  {formatDateTime(row.scheduledAt, timezone)}, {row.engineerName ?? 'unassigned'}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

export function PendingInspectionsCard({ rows, timezone }: { rows: DashboardInspectionRow[]; timezone: string }) {
  return (
    <Card aria-labelledby="pending-inspections-heading">
      <CardHeader
        headingId="pending-inspections-heading"
        title="Pending inspections"
        description="Not started yet. Soonest first."
      />
      <CardBody>
        {rows.length === 0 ? (
          <EmptyState
            icon={CalendarClock}
            title="Nothing is waiting"
            description="Inspections that are not assigned or not started in this period are listed here."
          />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <li key={row.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <InspectionIdentity row={row} />
                  <p className="tabular mt-1 text-xs text-ink-soft">
                    {formatDateTime(row.scheduledAt, timezone)}, {row.engineerName ?? 'no engineer yet'}
                  </p>
                </div>
                <StatusBadge status={row.status} />
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

export function CompletedInspectionsCard({ rows, timezone }: { rows: DashboardInspectionRow[]; timezone: string }) {
  return (
    <Card aria-labelledby="completed-inspections-heading">
      <CardHeader
        headingId="completed-inspections-heading"
        title="Completed inspections"
        description="Reviewed and closed. Newest first."
      />
      <CardBody>
        {rows.length === 0 ? (
          <EmptyState
            icon={CircleCheckBig}
            title="None completed in this period"
            description="Completed inspections are listed here with their property rating."
          />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <li key={row.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <InspectionIdentity row={row} />
                  <p className="tabular mt-1 text-xs text-ink-soft">
                    Completed {formatDate(row.completedAt ?? row.scheduledAt, timezone)}
                    {row.engineerName ? ` by ${row.engineerName}` : ''}
                  </p>
                </div>
                <Rating value={row.overallRating} className="shrink-0" />
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

export function RecentReportsCard({
  rows,
  timezone,
  description = 'Latest report requests in the selected period.',
}: {
  rows: DashboardReportRow[];
  timezone: string;
  description?: string;
}) {
  return (
    <Card aria-labelledby="recent-reports-heading">
      <CardHeader headingId="recent-reports-heading" title="Recent reports" description={description} />
      <CardBody>
        {rows.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No reports yet"
            description="A report is listed here when an inspection is submitted or approved, or when someone asks for one."
          />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <li key={row.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-ink">{row.title}</p>
                  <p className="tabular mt-0.5 truncate text-xs text-muted">
                    {row.inspectionCode}, version {row.versionNo}, {formatDateTime(row.generatedAt ?? row.createdAt, timezone)}
                  </p>
                </div>
                <ReportStatusBadge status={row.status} />
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

interface NewProjectsCardProps {
  rows: DashboardProjectRow[];
  count: number;
  period: 'range' | 'last30Days';
  timezone: string;
}

export function NewProjectsCard({ rows, count, period, timezone }: NewProjectsCardProps) {
  const where = period === 'last30Days' ? 'in the last 30 days' : 'in the selected period';
  return (
    <Card aria-labelledby="new-projects-heading">
      <CardHeader
        headingId="new-projects-heading"
        title="New projects onboarded"
        description={`${formatNumber(count)} ${count === 1 ? 'project' : 'projects'} ${where}.`}
      />
      <CardBody>
        {rows.length === 0 ? (
          <EmptyState
            icon={Building2}
            title={`No projects onboarded ${where}`}
            description="A B2B project is listed here on the day it is onboarded."
          />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <li key={row.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <Link
                    to={`/super-admin/b2b-projects/${row.id}`}
                    className="block truncate rounded text-sm font-medium text-ink hover:text-brand-strong hover:underline"
                  >
                    {row.name}
                  </Link>
                  <p className="tabular mt-0.5 truncate text-xs text-muted">
                    {row.city}, {PROJECT_TYPE_LABELS[row.type]}, {formatNumber(row.towers)}{' '}
                    {row.towers === 1 ? 'tower' : 'towers'}, {formatNumber(row.units)} {row.units === 1 ? 'unit' : 'units'}
                  </p>
                </div>
                <span className="tabular shrink-0 text-xs text-ink-soft">{formatDate(row.createdAt, timezone)}</span>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
