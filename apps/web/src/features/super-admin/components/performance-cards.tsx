import type { EngineerPerformanceRow, ProjectPerformanceRow } from '@hi/contracts';
import { Building2, HardHat } from 'lucide-react';
import { BUCKET_STYLE, Rating } from '@/components/status';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { formatNumber } from '@/lib/format';

interface MeterProps {
  /** Completed share of the row's own total, 0 to 1. */
  completed: number;
  /** In-progress share, drawn after the completed part. */
  inProgress?: number;
  label: string;
}

/** A thin bar per row, all on the same 0 to 100% scale so rows can be compared down the list. */
function Meter({ completed, inProgress = 0, label }: MeterProps) {
  const completedPct = Math.min(100, Math.max(0, completed * 100));
  const inProgressPct = Math.min(100 - completedPct, Math.max(0, inProgress * 100));
  return (
    <div role="img" aria-label={label} className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-idle-tint">
      {completedPct > 0 && (
        <div
          className="h-full rounded-full"
          style={{ width: `${completedPct}%`, backgroundColor: BUCKET_STYLE.completed.fill }}
        />
      )}
      {inProgressPct > 0 && (
        <div
          className="h-full rounded-full"
          style={{ width: `${inProgressPct}%`, backgroundColor: BUCKET_STYLE.inProgress.fill }}
        />
      )}
    </div>
  );
}

function Key({ items }: { items: Array<'completed' | 'inProgress'> }) {
  return (
    <ul className="flex gap-4 text-xs text-muted" aria-label="Key">
      {items.map((bucket) => (
        <li key={bucket} className="flex items-center gap-1.5">
          <span className="size-2 rounded-sm" style={{ backgroundColor: BUCKET_STYLE[bucket].fill }} aria-hidden="true" />
          {BUCKET_STYLE[bucket].label}
        </li>
      ))}
    </ul>
  );
}

export function EngineerPerformanceCard({ rows }: { rows: EngineerPerformanceRow[] }) {
  return (
    <Card aria-labelledby="engineer-performance-heading">
      <CardHeader
        headingId="engineer-performance-heading"
        title="Engineer performance"
        description="Inspections currently assigned to each engineer in the selected period."
        action={rows.length > 0 && <Key items={['completed', 'inProgress']} />}
      />
      <CardBody>
        {rows.length === 0 ? (
          <EmptyState
            icon={HardHat}
            title="No engineers yet"
            description="Engineers appear here with their workload once their accounts are created."
          />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <li key={row.engineerId} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="truncate text-sm font-medium text-ink">{row.name}</p>
                  <Rating value={row.averageRating} className="shrink-0" />
                </div>
                <div className="mt-2">
                  <Meter
                    completed={row.assigned ? row.completed / row.assigned : 0}
                    inProgress={row.assigned ? row.inProgress / row.assigned : 0}
                    label={`${row.name}: ${row.completed} of ${row.assigned} completed, ${row.inProgress} in progress`}
                  />
                </div>
                <p className="tabular mt-1.5 text-xs text-muted">
                  {row.assigned === 0
                    ? 'Nothing assigned in this period'
                    : `${formatNumber(row.completed)} of ${formatNumber(row.assigned)} completed, ${formatNumber(row.inProgress)} in progress`}
                </p>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

export function ProjectPerformanceCard({ rows }: { rows: ProjectPerformanceRow[] }) {
  return (
    <Card aria-labelledby="project-performance-heading">
      <CardHeader
        headingId="project-performance-heading"
        title="Project-wise completion"
        description="Completed inspections as a share of each project's inspections in the selected period."
      />
      <CardBody>
        {rows.length === 0 ? (
          <EmptyState
            icon={Building2}
            title="No B2B projects yet"
            description="Each project appears here with its completion once it is onboarded."
          />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <li key={row.projectId} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="min-w-0 truncate text-sm">
                    <span className="font-medium text-ink">{row.name}</span>
                    <span className="text-muted">, {row.city}</span>
                  </p>
                  <span className="tabular shrink-0 text-sm font-semibold text-ink">{row.completionPercent}%</span>
                </div>
                <div className="mt-2">
                  <Meter
                    completed={row.completionPercent / 100}
                    label={`${row.name}: ${row.completed} of ${row.inspections} inspections completed`}
                  />
                </div>
                <div className="tabular mt-1.5 flex items-center justify-between gap-3 text-xs text-muted">
                  <span>
                    {row.inspections === 0
                      ? `No inspections in this period, ${formatNumber(row.totalUnits)} units`
                      : `${formatNumber(row.completed)} of ${formatNumber(row.inspections)} inspections, ${formatNumber(row.totalUnits)} units`}
                  </span>
                  <Rating value={row.averageRating} className="text-xs" />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
