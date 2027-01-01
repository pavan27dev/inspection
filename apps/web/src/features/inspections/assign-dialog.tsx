import { assignInspectionsSchema, type InspectionListItem } from '@hi/contracts';
import { useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/fields';
import { toast } from '@/components/ui/toast';
import type { ApiError } from '@/lib/api-client';
import { apiErrors, issueErrors, type FieldErrors } from '@/lib/form-errors';
import { formatDateTime, todayIso } from '@/lib/format';
import { useTimezone } from '../shell/area';
import { useAssignableEngineers, useAssignInspections } from './inspections-api';

interface AssignDialogProps {
  /** The inspections to assign. Null keeps the dialog closed. */
  inspections: InspectionListItem[] | null;
  onClose: () => void;
  onAssigned?: () => void;
}

const FIELDS = ['engineerId', 'date', 'time'];

/** One project, or B2C only: the list of engineers who can take the work depends on it. */
function scopeOf(inspections: InspectionListItem[]): { projectId?: string; mixed: boolean } {
  const projects = new Set(inspections.map((item) => item.b2b?.projectId ?? ''));
  if (projects.size > 1) return { mixed: true };
  const [only] = [...projects];
  return { projectId: only || undefined, mixed: false };
}

export function AssignDialog({ inspections, onClose, onAssigned }: AssignDialogProps) {
  const open = inspections !== null && inspections.length > 0;
  const single = inspections?.length === 1 ? inspections[0] : undefined;
  const title = !inspections
    ? ''
    : single
      ? `${single.engineer ? 'Change the engineer on' : 'Assign'} ${single.code}`
      : `Assign ${inspections.length} inspections`;

  return (
    <Dialog open={open} onClose={onClose} title={title}>
      {inspections && <AssignForm inspections={inspections} onClose={onClose} onAssigned={onAssigned} />}
    </Dialog>
  );
}

function AssignForm({ inspections, onClose, onAssigned }: { inspections: InspectionListItem[] } & Omit<AssignDialogProps, 'inspections'>) {
  const id = useId();
  const timezone = useTimezone();
  const scope = scopeOf(inspections);
  const engineers = useAssignableEngineers(scope.projectId, !scope.mixed);
  const assign = useAssignInspections();
  const single = inspections.length === 1 ? inspections[0] : undefined;

  const [engineerId, setEngineerId] = useState(single?.engineer?.id ?? '');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  if (scope.mixed) {
    return (
      <>
        <ErrorNotice
          title="These inspections belong to different projects"
          message="Each project has its own team of engineers. Select inspections from one project, or B2C bookings only, and assign them together."
        />
        <DialogActions>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </DialogActions>
      </>
    );
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const parsed = assignInspectionsSchema.safeParse({
      inspectionIds: inspections.map((item) => item.id),
      engineerId: engineerId || undefined,
      date: date || undefined,
      time: time || undefined,
    });
    if (!parsed.success) {
      setErrors(issueErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    try {
      const result = await assign.mutateAsync(parsed.data);
      const name = engineers.data?.find((engineer) => engineer.id === parsed.data.engineerId)?.name ?? 'the engineer';
      toast.success(
        inspections.length === 1
          ? `${inspections[0]?.code} assigned to ${name}`
          : `${result.inspections.length} inspections assigned to ${name}`,
      );
      onAssigned?.();
      onClose();
    } catch (caught) {
      const failed = apiErrors(caught as ApiError, (path) => FIELDS.includes(path));
      setErrors(failed.fieldErrors);
      setFormError(failed.formError);
    }
  }

  const noEngineers = engineers.data?.length === 0;

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)}>
      {formError && <ErrorNotice className="mb-4" title="Nothing was assigned" message={formError} />}

      {engineers.isPending ? (
        <Skeleton className="h-[4.25rem] w-full rounded-lg" />
      ) : engineers.error ? (
        <ErrorNotice title="The engineers could not be loaded" message={engineers.error.message} />
      ) : noEngineers ? (
        <ErrorNotice
          title={scope.projectId ? 'This project has no engineers yet' : 'There are no active engineers'}
          message={
            scope.projectId
              ? 'Add engineers on the project’s Team tab, then assign its inspections.'
              : 'Add an engineer under Employee users first.'
          }
        />
      ) : (
        <SelectField
          id={`${id}-engineer`}
          label="Engineer"
          value={engineerId}
          onChange={(value) => {
            setEngineerId(value);
            setErrors(({ engineerId: _removed, ...rest }) => rest);
          }}
          placeholder="Choose an engineer"
          options={(engineers.data ?? []).map((engineer) => ({
            value: engineer.id,
            label: `${engineer.name} (${engineer.openInspections} open)`,
          }))}
          error={errors.engineerId}
          hint={scope.projectId ? 'Engineers on this project’s team, with the inspections each has open.' : 'Every active engineer, with the inspections each has open.'}
        />
      )}

      <div className="mt-4 grid grid-cols-2 gap-3">
        <TextField
          id={`${id}-date`}
          type="date"
          label="Inspection date"
          optional
          value={date}
          min={todayIso(timezone)}
          onChange={(value) => {
            setDate(value);
            setErrors(({ date: _removed, ...rest }) => rest);
          }}
          error={errors.date}
        />
        <TextField
          id={`${id}-time`}
          type="time"
          label="Time"
          optional
          value={time}
          onChange={(value) => {
            setTime(value);
            setErrors(({ time: _removed, ...rest }) => rest);
          }}
          error={errors.time}
        />
      </div>
      <p className="mt-2 text-xs text-muted">
        {single?.scheduledAt
          ? `Currently ${formatDateTime(single.scheduledAt, timezone)}. Leave both empty to keep it.`
          : 'Leave both empty to keep the dates as they are.'}
      </p>

      <DialogActions>
        <Button variant="secondary" onClick={onClose} disabled={assign.isPending}>
          Cancel
        </Button>
        <Button type="submit" loading={assign.isPending} disabled={noEngineers || engineers.isPending}>
          {inspections.length === 1 ? 'Assign inspection' : `Assign ${inspections.length} inspections`}
        </Button>
      </DialogActions>
    </form>
  );
}
