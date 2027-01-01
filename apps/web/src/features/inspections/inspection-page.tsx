import { B2C_PROPERTY_TYPE_LABELS, type InspectionDetail } from '@hi/contracts';
import { ArrowLeft, Ban, CalendarClock, Pencil, RefreshCcw, RotateCcw, UserPlus } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Rating, SourceTag, StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { toast } from '@/components/ui/toast';
import type { ApiError } from '@/lib/api-client';
import { formatDateTime, formatNumber } from '@/lib/format';
import { APP_NAME } from '@/lib/utils';
import { useCurrentUser } from '../auth/auth-context';
import { BookingDialog } from '../bookings/booking-dialog';
import { FloorPlan } from '../bookings/floor-plan';
import { ChecklistPanel } from '../checklist/checklist-panel';
import { ComparisonCard, ReinspectionNotice, RequestReinspectionDialog } from '../followup/reinspection';
import { WaterCard } from '../followup/water-card';
import { ReportCard } from '../reports/report-card';
import { useAreaPath, useTimezone } from '../shell/area';
import { AssignDialog } from './assign-dialog';
import { useCancelInspection, useInspection, useRestoreInspection } from './inspections-api';

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] gap-3">
      <dt className="text-muted">{term}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  );
}

const orDash = (value: string | null | undefined) => value ?? <span className="text-muted">Not given</span>;

export function InspectionPage() {
  const { inspectionId = '' } = useParams();
  const area = useAreaPath();
  const isEngineer = useCurrentUser().role === 'ENGINEER';
  const timezone = useTimezone();
  const { data: inspection, error, isPending, isFetching, refetch } = useInspection(inspectionId);
  const cancel = useCancelInspection();
  const restore = useRestoreInspection();
  const [assigning, setAssigning] = useState(false);
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [requesting, setRequesting] = useState(false);

  useEffect(() => {
    document.title = `${inspection?.code ?? 'Inspection'} | ${APP_NAME}`;
  }, [inspection?.code]);

  const back = (
    <Link to={`${area}/inspections`} className="inline-flex items-center gap-1.5 rounded text-sm font-medium text-ink-soft hover:text-ink">
      <ArrowLeft className="size-4" aria-hidden="true" />
      {isEngineer ? 'My inspections' : 'All inspections'}
    </Link>
  );

  if (isPending) {
    return (
      <div role="status" aria-label="Loading inspection">
        {back}
        <Skeleton className="mt-4 h-8 w-56" />
        <Skeleton className="mt-8 h-56 w-full rounded-card" />
      </div>
    );
  }
  if (!inspection) {
    const missing = (error as ApiError | null)?.status === 404;
    return (
      <div>
        {back}
        <ErrorNotice
          className="mt-4 max-w-xl"
          title={missing ? 'This inspection is not available' : 'The inspection could not be loaded'}
          message={missing ? 'It may have been removed, or it is not one of yours.' : (error?.message ?? 'Try again in a moment.')}
          action={
            !missing && (
              <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
                Try again
              </Button>
            )
          }
        />
      </div>
    );
  }

  const { permissions, property, b2b, b2c } = inspection;
  // Water readings and the comparison belong to work that has begun.
  const started = inspection.startedAt !== null;
  // A report exists from the moment the engineer submits the inspection.
  const reportable = ['SUBMITTED', 'UNDER_REVIEW', 'COMPLETED', 'REINSPECTION_REQUIRED'].includes(inspection.status);

  async function handleCancel(target: InspectionDetail) {
    try {
      await cancel.mutateAsync(target.id);
      toast.success(`${target.code} cancelled`);
      setCancelling(false);
    } catch {
      // The reason is shown in the dialog.
    }
  }

  async function handleRestore(target: InspectionDetail) {
    try {
      await restore.mutateAsync(target.id);
      toast.success(`${target.code} restored`);
    } catch (caught) {
      toast.error((caught as Error).message);
    }
  }

  return (
    <div>
      {back}
      <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="tabular text-2xl font-semibold text-ink">{inspection.code}</h1>
            <SourceTag source={inspection.source} />
            {inspection.kind === 'REINSPECTION' && (
              <span className="rounded bg-violet-tint px-1.5 py-px text-xs font-medium text-violet-strong">Re-inspection</span>
            )}
            <StatusBadge status={inspection.status} />
          </div>
          <p className="mt-1 text-sm text-muted">
            {b2b ? (
              <>
                {isEngineer ? (
                  b2b.projectName
                ) : (
                  <Link to={`${area}/b2b-projects/${b2b.projectId}`} className="rounded font-medium text-brand-strong hover:underline">
                    {b2b.projectName}
                  </Link>
                )}
                , {b2b.towerName}, floor {b2b.floorNumber}, unit {b2b.unitNumber}
              </>
            ) : (
              `${b2c?.customerName ?? ''}, ${property.city}`
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {permissions.assign && (
            <Button onClick={() => setAssigning(true)}>
              <UserPlus className="size-4" aria-hidden="true" />
              {inspection.engineer ? 'Change engineer' : 'Assign engineer'}
            </Button>
          )}
          {permissions.edit && (
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <Pencil className="size-4" aria-hidden="true" />
              Edit booking
            </Button>
          )}
          {permissions.cancel && (
            <Button variant="secondary" className="text-danger-strong" onClick={() => setCancelling(true)}>
              <Ban className="size-4" aria-hidden="true" />
              Cancel inspection
            </Button>
          )}
          {permissions.requestReinspection && (
            <Button variant="secondary" onClick={() => setRequesting(true)}>
              <RefreshCcw className="size-4" aria-hidden="true" />
              Request re-inspection
            </Button>
          )}
          {permissions.restore && (
            <Button variant="secondary" onClick={() => void handleRestore(inspection)} loading={restore.isPending}>
              {!restore.isPending && <RotateCcw className="size-4" aria-hidden="true" />}
              Restore
            </Button>
          )}
        </div>
      </div>

      <ReinspectionNotice inspection={inspection} />

      {isEngineer && (
        <div className="mt-6 space-y-5">
          <ChecklistPanel inspectionId={inspection.id} />
          {reportable && <ReportCard inspectionId={inspection.id} />}
          {started && <WaterCard inspectionId={inspection.id} />}
          {inspection.kind === 'REINSPECTION' && started && <ComparisonCard inspectionId={inspection.id} />}
        </div>
      )}

      <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-2 [&>*]:min-w-0">
        <Card aria-labelledby="inspection-property-heading">
          <CardHeader headingId="inspection-property-heading" title="Property" />
          <CardBody>
            <dl className="space-y-3 text-sm">
              <Row term={b2b ? 'Project' : 'Project or society'}>{orDash(property.name)}</Row>
              <Row term="Type">{orDash(property.type)}</Row>
              <Row term={b2b ? 'Unit' : 'Flat or unit'}>{orDash(property.unitNumber)}</Row>
              <Row term="Size">{property.sizeSqft ? `${formatNumber(property.sizeSqft)} sq ft` : orDash(null)}</Row>
              <Row term="Address">{property.address}</Row>
              {!b2b && <Row term="Landmark">{orDash(property.landmark)}</Row>}
              {b2c && (
                <Row term="Floor plan">
                  <FloorPlan bookingId={b2c.bookingId} floorPlan={inspection.floorPlan} canManage={!isEngineer} />
                </Row>
              )}
              <Row term="City">
                {property.city}, {property.state} <span className="tabular">{property.pinCode}</span>
              </Row>
            </dl>
          </CardBody>
        </Card>

        <Card aria-labelledby="inspection-schedule-heading">
          <CardHeader headingId="inspection-schedule-heading" title="Schedule and engineer" />
          <CardBody>
            <dl className="space-y-3 text-sm">
              <Row term="Inspection date">
                <span className="tabular">{formatDateTime(inspection.scheduledAt, timezone)}</span>
              </Row>
              <Row term="Engineer">{inspection.engineer?.name ?? <span className="text-muted">Not assigned</span>}</Row>
              {inspection.engineerContact && (
                <Row term="Engineer contact">
                  <span className="tabular">{[inspection.engineerContact.phone, inspection.engineerContact.email].filter(Boolean).join(', ')}</span>
                </Row>
              )}
              {b2c && <Row term="Managed by">{inspection.assignedAdmin?.name ?? <span className="text-muted">Super Admin only</span>}</Row>}
              <Row term="Started">
                <span className="tabular">{inspection.startedAt ? formatDateTime(inspection.startedAt, timezone) : 'Not started'}</span>
              </Row>
              <Row term="Completed">
                <span className="tabular">{inspection.completedAt ? formatDateTime(inspection.completedAt, timezone) : 'Not completed'}</span>
              </Row>
              {inspection.cancelledAt && (
                <Row term="Cancelled">
                  <span className="tabular">{formatDateTime(inspection.cancelledAt, timezone)}</span>
                </Row>
              )}
              <Row term="Overall rating">
                <Rating value={inspection.overallRating} />
              </Row>
            </dl>
          </CardBody>
        </Card>

        {b2c && (
          <Card aria-labelledby="inspection-customer-heading">
            <CardHeader headingId="inspection-customer-heading" title="Customer" />
            <CardBody>
              <dl className="space-y-3 text-sm">
                <Row term="Name">{b2c.customerName}</Row>
                <Row term="Phone">
                  <a href={`tel:${b2c.customerPhone}`} className="tabular rounded text-brand-strong hover:underline">
                    {b2c.customerPhone}
                  </a>
                </Row>
                <Row term="Email">
                  {b2c.customerEmail ? (
                    <a href={`mailto:${b2c.customerEmail}`} className="rounded text-brand-strong hover:underline">
                      {b2c.customerEmail}
                    </a>
                  ) : (
                    orDash(null)
                  )}
                </Row>
                <Row term="Property type">{B2C_PROPERTY_TYPE_LABELS[b2c.propertyType]}</Row>
                <Row term="Booked on">
                  <span className="tabular">{formatDateTime(b2c.bookedAt, timezone)}</span>
                </Row>
              </dl>
            </CardBody>
          </Card>
        )}

        {inspection.assignments.length > 0 && (
          <Card aria-labelledby="inspection-history-heading">
            <CardHeader headingId="inspection-history-heading" title="Assignment history" description="Newest first." />
            <ul className="mt-3 divide-y divide-line border-t border-line">
              {inspection.assignments.map((entry, index) => (
                <li key={`${entry.assignedAt}-${index}`} className="flex gap-3 px-5 py-3 text-sm">
                  <CalendarClock className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-ink">
                      <span className="font-medium">{entry.engineerName}</span>
                      {entry.unassignedAt === null && (
                        <span className="ml-2 rounded-full bg-leaf-tint px-2 py-px text-xs font-medium text-leaf-strong">Current</span>
                      )}
                    </p>
                    <p className="tabular text-xs text-muted">
                      Assigned {formatDateTime(entry.assignedAt, timezone)}
                      {entry.assignedByName ? ` by ${entry.assignedByName}` : ''}
                      {entry.unassignedAt ? `, until ${formatDateTime(entry.unassignedAt, timezone)}` : ''}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      {!isEngineer && (
        <div className="mt-5 space-y-5">
          {reportable && <ReportCard inspectionId={inspection.id} approved={inspection.status === 'COMPLETED' || inspection.status === 'REINSPECTION_REQUIRED'} />}
          <ChecklistPanel inspectionId={inspection.id} />
          {inspection.kind === 'REINSPECTION' && <ComparisonCard inspectionId={inspection.id} />}
          {started && <WaterCard inspectionId={inspection.id} />}
        </div>
      )}

      <AssignDialog inspections={assigning ? [inspection] : null} onClose={() => setAssigning(false)} />
      <RequestReinspectionDialog inspection={inspection} open={requesting} onClose={() => setRequesting(false)} />
      {b2c && <BookingDialog open={editing} bookingId={b2c.bookingId} onClose={() => setEditing(false)} />}
      <ConfirmDialog
        open={cancelling}
        onClose={() => {
          cancel.reset();
          setCancelling(false);
        }}
        title={`Cancel ${inspection.code}?`}
        description={
          inspection.engineer
            ? `${inspection.engineer.name} is released from it and notified. You can restore the inspection later.`
            : 'You can restore the inspection later.'
        }
        confirmLabel="Cancel inspection"
        cancelLabel="Keep it"
        danger
        pending={cancel.isPending}
        error={cancel.error?.message ?? null}
        onConfirm={() => void handleCancel(inspection)}
      />
    </div>
  );
}
