import { PROJECT_TYPE_LABELS, type ProjectDetail, type StatusBucket } from '@hi/contracts';
import { HardHat } from 'lucide-react';
import { SegmentedBar, SegmentLegend, type Segment } from '@/components/segmented-bar';
import { BUCKET_STYLE, Rating } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { formatDate, formatNumber } from '@/lib/format';
import { useTimezone } from '../shell/area';
import { ProjectLogo, ProjectLogoControls } from './project-logo';
import { useProjectSummary } from './projects-api';

const BUCKET_ORDER: StatusBucket[] = ['completed', 'inProgress', 'pending', 'reinspection', 'cancelled'];

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="tabular mt-1 text-2xl leading-none font-semibold text-ink">{value}</dd>
      {note && <p className="mt-1.5 text-xs text-muted">{note}</p>}
    </div>
  );
}

export function ProjectOverview({ project }: { project: ProjectDetail }) {
  const timezone = useTimezone();
  const { data: summary, error, isPending, isFetching, refetch } = useProjectSummary(project.id);

  const details: Array<[string, string]> = [
    ['Project code', project.code],
    ['Type', PROJECT_TYPE_LABELS[project.type]],
    ['Location', project.location ?? 'Not given'],
    ['Address', project.address],
    ['City', `${project.city}, ${project.state} ${project.pinCode}`],
    ['Country', project.country],
    ['Onboarded', formatDate(project.createdAt, timezone)],
  ];

  const segments: Segment[] = summary
    ? BUCKET_ORDER.map((bucket) => ({
        key: bucket,
        label: BUCKET_STYLE[bucket].label,
        value: summary.inspections[bucket],
        fill: BUCKET_STYLE[bucket].fill,
      }))
    : [];
  const live = summary ? summary.inspections.total - summary.inspections.cancelled : 0;

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-3 [&>*]:min-w-0">
      <div className="space-y-5 xl:col-span-2">
        <Card aria-labelledby="project-summary-heading">
          <CardHeader
            headingId="project-summary-heading"
            title="Summary"
            description="Every unit has one inspection. Counts update as engineers are assigned and work is completed."
          />
          <CardBody>
            {isPending ? (
              <div role="status" aria-label="Loading summary" className="space-y-4">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-7 w-full" />
              </div>
            ) : !summary ? (
              <ErrorNotice
                title="The summary could not be loaded"
                message={error?.message ?? 'Try again in a moment.'}
                action={
                  <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
                    Try again
                  </Button>
                }
              />
            ) : (
              <>
                <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
                  <Figure label="Towers" value={formatNumber(summary.towers)} />
                  <Figure label="Units" value={formatNumber(summary.units)} />
                  <Figure
                    label="Completed"
                    value={formatNumber(summary.inspections.completed)}
                    note={live > 0 ? `of ${formatNumber(live)} inspections` : undefined}
                  />
                  <div className="min-w-0">
                    <dt className="text-sm text-muted">Average rating</dt>
                    <dd className="mt-1">
                      <Rating value={summary.averageRating} className={summary.averageRating === null ? '' : 'text-2xl leading-none font-semibold'} />
                    </dd>
                    <p className="mt-1.5 text-xs text-muted">Completed inspections only</p>
                  </div>
                </dl>
                <SegmentedBar className="mt-6" segments={segments} label="Inspections by status" />
                <SegmentLegend className="mt-4 grid-cols-2 sm:grid-cols-5" segments={segments} />
                <dl className="mt-6 grid grid-cols-3 gap-x-6 border-t border-line pt-5">
                  <Figure label="Re-inspections" value={formatNumber(summary.reinspections)} />
                  <Figure label="Reports ready" value={formatNumber(summary.reportsGenerated)} />
                  <Figure label="Reports in progress" value={formatNumber(summary.reportsPending)} />
                </dl>
              </>
            )}
          </CardBody>
        </Card>

        <Card aria-labelledby="project-engineers-heading">
          <CardHeader
            headingId="project-engineers-heading"
            title="Engineer workload"
            description="Inspections on this project currently assigned to each engineer."
          />
          {summary && summary.engineerPerformance.length > 0 ? (
            <div className="mt-3 overflow-x-auto pb-2">
              <table className="w-full text-sm">
                <thead className="border-y border-line bg-sunken text-left text-xs text-muted">
                  <tr>
                    <th scope="col" className="px-5 py-2.5 font-medium">Engineer</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Assigned</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">In progress</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Completed</th>
                    <th scope="col" className="py-2.5 pr-5 pl-3 text-right font-medium">Average rating</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {summary.engineerPerformance.map((row) => (
                    <tr key={row.engineerId}>
                      <th scope="row" className="px-5 py-3 text-left font-medium text-ink">{row.name}</th>
                      <td className="tabular px-3 py-3 text-right text-ink-soft">{formatNumber(row.assigned)}</td>
                      <td className="tabular px-3 py-3 text-right text-ink-soft">{formatNumber(row.inProgress)}</td>
                      <td className="tabular px-3 py-3 text-right text-ink-soft">{formatNumber(row.completed)}</td>
                      <td className="py-3 pr-5 pl-3 text-right">
                        <Rating value={row.averageRating} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              icon={HardHat}
              title={isPending ? 'Loading' : 'No engineers on this project'}
              description={isPending ? 'Fetching the team.' : 'Add engineers on the Team tab, then assign inspections to them.'}
            />
          )}
        </Card>
      </div>

      <Card aria-labelledby="project-details-heading" className="self-start">
        <CardHeader headingId="project-details-heading" title="Details" />
        <CardBody>
          <dl className="space-y-3 text-sm">
            {details.map(([term, value]) => (
              <div key={term} className="grid grid-cols-[7rem_1fr] gap-3">
                <dt className="text-muted">{term}</dt>
                <dd className="min-w-0 break-words text-ink">{value}</dd>
              </div>
            ))}
            <div className="grid grid-cols-[7rem_1fr] gap-3">
              <dt className="text-muted">Logo</dt>
              <dd className="min-w-0 space-y-2">
                {project.logoUpdatedAt ? <ProjectLogo project={project} className="size-20" /> : <span className="text-muted">Not uploaded</span>}
                {project.permissions.manageProject && <ProjectLogoControls project={project} />}
              </dd>
            </div>
          </dl>
        </CardBody>
      </Card>
    </div>
  );
}
