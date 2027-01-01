import type { SuperAdminDashboard } from '@hi/contracts';
import { SegmentedBar, SegmentLegend, type Segment } from '@/components/segmented-bar';
import { BUCKET_STYLE, SOURCE_STYLE } from '@/components/status';
import { Card, CardBody, CardHeader } from '@/components/ui/card';

function Split({ title, segments, label }: { title: string; segments: Segment[]; label: string }) {
  return (
    <div>
      <h3 className="text-sm font-medium text-ink">{title}</h3>
      <SegmentedBar segments={segments} label={label} className="mt-2.5" />
      <SegmentLegend segments={segments} className="mt-3 grid-cols-2" />
    </div>
  );
}

/** The two comparisons asked for by name: B2B against B2C, and completed against pending. */
export function SplitCard({ dashboard }: { dashboard: SuperAdminDashboard }) {
  const { bySource, totals } = dashboard;

  const sourceSegments: Segment[] = (['B2B', 'B2C'] as const).map((source) => ({
    key: source,
    label: SOURCE_STYLE[source].label,
    value: bySource[source].total,
    fill: SOURCE_STYLE[source].fill,
  }));

  const progressSegments: Segment[] = (['completed', 'pending'] as const).map((bucket) => ({
    key: bucket,
    label: BUCKET_STYLE[bucket].label,
    value: bucket === 'completed' ? totals.completedInspections : totals.pendingInspections,
    fill: BUCKET_STYLE[bucket].fill,
  }));

  return (
    <Card aria-labelledby="split-heading" className="flex flex-col">
      <CardHeader headingId="split-heading" title="How inspections divide" description="Within the selected period." />
      <CardBody className="flex flex-1 flex-col justify-between gap-6">
        <Split title="B2B and B2C" segments={sourceSegments} label="Inspections by customer type" />
        <Split title="Completed and pending" segments={progressSegments} label="Completed against pending inspections" />
      </CardBody>
    </Card>
  );
}
