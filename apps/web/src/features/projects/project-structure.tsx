import {
  addFloorSchema,
  INSPECTION_STATUS_LABELS,
  renameTowerSchema,
  STATUS_TO_BUCKET,
  towerInputSchema,
  updateUnitSchema,
  type FloorNode,
  type ProjectDetail,
  type TowerNode,
  type UnitNode,
} from '@hi/contracts';
import { Building, Pencil, Plus, Trash2 } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { BUCKET_STYLE } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/fields';
import { toast } from '@/components/ui/toast';
import type { ApiError } from '@/lib/api-client';
import { apiErrors, issueErrors, type FieldErrors } from '@/lib/form-errors';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  useAddFloor,
  useAddTower,
  useAddUnit,
  useDeleteFloor,
  useDeleteTower,
  useDeleteUnit,
  useProjectStructure,
  useRenameTower,
  useUpdateUnit,
} from './projects-api';

type Removal =
  | { kind: 'tower'; id: string; label: string; units: number }
  | { kind: 'floor'; id: string; label: string; units: number }
  | { kind: 'unit'; id: string; label: string; units: 1 };

const digits = (value: string) => value.replace(/\D/g, '');

/** Towers, floors and units. Read-only unless the viewer may manage the project. */
export function ProjectStructure({ project }: { project: ProjectDetail }) {
  const editable = project.permissions.manageProject;
  const { data, error, isPending, isFetching, refetch } = useProjectStructure(project.id);
  const addUnit = useAddUnit();

  const [addingTower, setAddingTower] = useState(false);
  const [renaming, setRenaming] = useState<TowerNode | null>(null);
  const [addingFloor, setAddingFloor] = useState<TowerNode | null>(null);
  const [editingUnit, setEditingUnit] = useState<{ unit: UnitNode; tower: string } | null>(null);
  const [removing, setRemoving] = useState<Removal | null>(null);

  async function handleAddUnit(floor: FloorNode) {
    try {
      await addUnit.mutateAsync({ floorId: floor.id });
      toast.success(`Unit added to floor ${floor.floorNumber}`);
    } catch (caught) {
      toast.error((caught as Error).message);
    }
  }

  if (isPending) {
    return (
      <Card className="space-y-3 p-5" role="status" aria-label="Loading towers">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </Card>
    );
  }
  if (!data) {
    return (
      <ErrorNotice
        title="The towers could not be loaded"
        message={error?.message ?? 'Try again in a moment.'}
        action={
          <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
            Try again
          </Button>
        }
      />
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Key">
          {(['pending', 'inProgress', 'completed', 'reinspection', 'cancelled'] as const).map((bucket) => (
            <li key={bucket} className="flex items-center gap-1.5">
              <span className={cn('size-2 rounded-full', BUCKET_STYLE[bucket].dot)} aria-hidden="true" />
              {BUCKET_STYLE[bucket].label}
            </li>
          ))}
        </ul>
        {editable && (
          <Button size="sm" onClick={() => setAddingTower(true)}>
            <Plus className="size-4" aria-hidden="true" />
            Add tower
          </Button>
        )}
      </div>

      {data.towers.length === 0 ? (
        <Card className="mt-4">
          <EmptyState
            icon={Building}
            title="No towers yet"
            description={editable ? 'Add the first tower with its floors and units.' : 'A Super Admin has not added towers to this project yet.'}
          />
        </Card>
      ) : (
        <div className="mt-4 space-y-4">
          {data.towers.map((tower, towerIndex) => {
            const unitCount = tower.floors.reduce((sum, floor) => sum + floor.units.length, 0);
            return (
              <Card key={tower.id}>
                <details open={towerIndex === 0 || data.towers.length <= 3} className="group">
                  <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
                    <div>
                      <h3 className="text-base font-semibold text-ink">{tower.name}</h3>
                      <p className="tabular text-sm text-muted">
                        {formatNumber(tower.floors.length)} {tower.floors.length === 1 ? 'floor' : 'floors'},{' '}
                        {formatNumber(unitCount)} {unitCount === 1 ? 'unit' : 'units'}
                      </p>
                    </div>
                    <span className="text-sm font-medium text-brand-strong group-open:hidden">Show units</span>
                    <span className="hidden text-sm font-medium text-brand-strong group-open:inline">Hide units</span>
                  </summary>

                  {editable && (
                    <div className="flex flex-wrap gap-1 border-t border-line px-3 py-2">
                      <Button variant="ghost" size="sm" onClick={() => setRenaming(tower)}>
                        <Pencil className="size-3.5" aria-hidden="true" />
                        Rename
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setAddingFloor(tower)}>
                        <Plus className="size-3.5" aria-hidden="true" />
                        Add floor
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-danger-strong"
                        onClick={() => setRemoving({ kind: 'tower', id: tower.id, label: tower.name, units: unitCount })}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        Delete tower
                      </Button>
                    </div>
                  )}

                  <ul className="divide-y divide-line border-t border-line">
                    {/* Top floor first, the way a building is drawn. */}
                    {[...tower.floors].reverse().map((floor) => (
                      <li key={floor.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-start sm:gap-4">
                        <p className="tabular w-20 shrink-0 pt-1 text-sm font-medium text-ink-soft">Floor {floor.floorNumber}</p>
                        <ul className="flex min-w-0 flex-1 flex-wrap gap-1.5" aria-label={`Units on floor ${floor.floorNumber} of ${tower.name}`}>
                          {floor.units.map((unit) => {
                            const bucket = unit.inspectionStatus ? STATUS_TO_BUCKET[unit.inspectionStatus] : 'cancelled';
                            const status = unit.inspectionStatus ? INSPECTION_STATUS_LABELS[unit.inspectionStatus] : 'No inspection';
                            const chip = (
                              <>
                                <span className={cn('size-1.5 rounded-full', BUCKET_STYLE[bucket].dot)} aria-hidden="true" />
                                {unit.unitNumber}
                                <span className="sr-only">, {status}</span>
                              </>
                            );
                            const chipClass = 'tabular inline-flex h-8 items-center gap-1.5 rounded-md border border-line px-2 text-[13px] text-ink';
                            return (
                              <li key={unit.id}>
                                {editable ? (
                                  <button
                                    type="button"
                                    title={`${status}. Edit unit ${unit.unitNumber}`}
                                    aria-label={`Edit unit ${unit.unitNumber}, ${status}`}
                                    onClick={() => setEditingUnit({ unit, tower: tower.name })}
                                    className={cn(chipClass, 'hover:border-brand hover:bg-brand-tint')}
                                  >
                                    {chip}
                                  </button>
                                ) : (
                                  <span title={status} className={chipClass}>
                                    {chip}
                                  </span>
                                )}
                              </li>
                            );
                          })}
                          {floor.units.length === 0 && <li className="pt-1 text-sm text-muted">No units</li>}
                        </ul>
                        {editable && (
                          <div className="flex shrink-0 gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 px-2 text-[13px]"
                              onClick={() => void handleAddUnit(floor)}
                              loading={addUnit.isPending && addUnit.variables?.floorId === floor.id}
                            >
                              Add unit<span className="sr-only"> to floor {floor.floorNumber}</span>
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 px-2 text-[13px] text-danger-strong"
                              onClick={() =>
                                setRemoving({ kind: 'floor', id: floor.id, label: `Floor ${floor.floorNumber} of ${tower.name}`, units: floor.units.length })
                              }
                            >
                              Delete floor<span className="sr-only"> {floor.floorNumber}</span>
                            </Button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              </Card>
            );
          })}
        </div>
      )}

      <AddTowerDialog projectId={project.id} open={addingTower} onClose={() => setAddingTower(false)} />
      <RenameTowerDialog tower={renaming} onClose={() => setRenaming(null)} />
      <AddFloorDialog tower={addingFloor} onClose={() => setAddingFloor(null)} />
      <EditUnitDialog
        target={editingUnit}
        onClose={() => setEditingUnit(null)}
        onDelete={(unit) => {
          setEditingUnit(null);
          setRemoving({ kind: 'unit', id: unit.id, label: `Unit ${unit.unitNumber}`, units: 1 });
        }}
      />
      <RemoveDialog removal={removing} onClose={() => setRemoving(null)} />
    </div>
  );
}

function AddTowerDialog({ projectId, open, onClose }: { projectId: string; open: boolean; onClose: () => void }) {
  const addTower = useAddTower(projectId);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!addTower.isPending}
      title="Add a tower"
      description="Units are numbered by floor: 101, 102 on floor 1. Each unit gets its inspection automatically."
    >
      <AddTowerForm
        pending={addTower.isPending}
        onCancel={onClose}
        onSubmit={async (input) => {
          await addTower.mutateAsync(input);
          toast.success(`${input.name} added with ${formatNumber(input.floors * input.unitsPerFloor)} units`);
          onClose();
        }}
      />
    </Dialog>
  );
}

function AddTowerForm({
  pending,
  onCancel,
  onSubmit,
}: {
  pending: boolean;
  onCancel: () => void;
  onSubmit: (input: { name: string; floors: number; unitsPerFloor: number }) => Promise<void>;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [floors, setFloors] = useState('');
  const [unitsPerFloor, setUnitsPerFloor] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const parsed = towerInputSchema.safeParse({ name, floors, unitsPerFloor });
    if (!parsed.success) {
      setErrors(issueErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    try {
      await onSubmit(parsed.data);
    } catch (caught) {
      const failed = apiErrors(caught as ApiError, (path) => ['name', 'floors', 'unitsPerFloor'].includes(path));
      setErrors(failed.fieldErrors);
      setFormError(failed.formError);
    }
  }

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
      {formError && <ErrorNotice title="The tower was not added" message={formError} />}
      <TextField id={`${id}-name`} label="Tower name" value={name} onChange={setName} error={errors.name} autoComplete="off" autoFocus />
      <div className="grid grid-cols-2 gap-3">
        <TextField id={`${id}-floors`} label="Floors" value={floors} onChange={(value) => setFloors(digits(value))} error={errors.floors} inputMode="numeric" />
        <TextField
          id={`${id}-units`}
          label="Units per floor"
          value={unitsPerFloor}
          onChange={(value) => setUnitsPerFloor(digits(value))}
          error={errors.unitsPerFloor}
          inputMode="numeric"
        />
      </div>
      <DialogActions>
        <Button variant="secondary" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" loading={pending}>
          Add tower
        </Button>
      </DialogActions>
    </form>
  );
}

function RenameTowerDialog({ tower, onClose }: { tower: TowerNode | null; onClose: () => void }) {
  const rename = useRenameTower();
  return (
    <Dialog open={tower !== null} onClose={onClose} dismissible={!rename.isPending} title={`Rename ${tower?.name ?? ''}`}>
      {tower && (
        <SingleFieldForm
          label="Tower name"
          initial={tower.name}
          submitLabel="Save name"
          pending={rename.isPending}
          onCancel={onClose}
          validate={(value) => {
            const parsed = renameTowerSchema.safeParse({ name: value });
            return parsed.success ? null : (parsed.error.issues[0]?.message ?? 'Enter the tower name');
          }}
          onSubmit={async (value) => {
            await rename.mutateAsync({ towerId: tower.id, name: value.trim() });
            toast.success('Tower renamed');
            onClose();
          }}
        />
      )}
    </Dialog>
  );
}

function AddFloorDialog({ tower, onClose }: { tower: TowerNode | null; onClose: () => void }) {
  const addFloor = useAddFloor();
  const nextFloor = (tower?.floors.at(-1)?.floorNumber ?? 0) + 1;
  const typical = tower?.floors.at(-1)?.units.length ?? 0;
  return (
    <Dialog
      open={tower !== null}
      onClose={onClose}
      dismissible={!addFloor.isPending}
      title={`Add floor ${nextFloor} to ${tower?.name ?? ''}`}
      description="The new floor goes on top of the tower."
    >
      {tower && (
        <SingleFieldForm
          label="Units on this floor"
          initial={typical > 0 ? String(typical) : ''}
          numeric
          submitLabel="Add floor"
          pending={addFloor.isPending}
          onCancel={onClose}
          validate={(value) => {
            const parsed = addFloorSchema.safeParse({ units: value });
            return parsed.success ? null : (parsed.error.issues[0]?.message ?? 'Enter the number of units');
          }}
          onSubmit={async (value) => {
            await addFloor.mutateAsync({ towerId: tower.id, units: Number(value) });
            toast.success(`Floor ${nextFloor} added to ${tower.name}`);
            onClose();
          }}
        />
      )}
    </Dialog>
  );
}

function SingleFieldForm({
  label,
  initial,
  numeric = false,
  submitLabel,
  pending,
  onCancel,
  validate,
  onSubmit,
}: {
  label: string;
  initial: string;
  numeric?: boolean;
  submitLabel: string;
  pending: boolean;
  onCancel: () => void;
  validate: (value: string) => string | null;
  onSubmit: (value: string) => Promise<void>;
}) {
  const id = useId();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const problem = validate(value);
    if (problem) {
      setError(problem);
      return;
    }
    try {
      await onSubmit(value);
    } catch (caught) {
      setError((caught as Error).message);
    }
  }

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)}>
      <TextField
        id={id}
        label={label}
        value={value}
        onChange={(next) => {
          setValue(numeric ? digits(next) : next);
          setError(null);
        }}
        error={error ?? undefined}
        inputMode={numeric ? 'numeric' : undefined}
        autoComplete="off"
        autoFocus
      />
      <DialogActions>
        <Button variant="secondary" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" loading={pending}>
          {submitLabel}
        </Button>
      </DialogActions>
    </form>
  );
}

function EditUnitDialog({
  target,
  onClose,
  onDelete,
}: {
  target: { unit: UnitNode; tower: string } | null;
  onClose: () => void;
  onDelete: (unit: UnitNode) => void;
}) {
  const update = useUpdateUnit();
  return (
    <Dialog
      open={target !== null}
      onClose={onClose}
      dismissible={!update.isPending}
      title={target ? `Unit ${target.unit.unitNumber}, ${target.tower}` : ''}
      description={target?.unit.inspectionStatus ? `Inspection: ${INSPECTION_STATUS_LABELS[target.unit.inspectionStatus]}` : undefined}
    >
      {target && (
        <EditUnitForm
          unit={target.unit}
          pending={update.isPending}
          onCancel={onClose}
          onDelete={() => onDelete(target.unit)}
          onSubmit={async (input) => {
            await update.mutateAsync({ unitId: target.unit.id, input });
            toast.success('Unit saved');
            onClose();
          }}
        />
      )}
    </Dialog>
  );
}

const UNIT_FIELDS = ['unitNumber', 'unitType', 'bedrooms', 'bathrooms', 'sizeSqft'];

function EditUnitForm({
  unit,
  pending,
  onCancel,
  onDelete,
  onSubmit,
}: {
  unit: UnitNode;
  pending: boolean;
  onCancel: () => void;
  onDelete: () => void;
  onSubmit: (input: ReturnType<typeof updateUnitSchema.parse>) => Promise<void>;
}) {
  const id = useId();
  const [form, setForm] = useState({
    unitNumber: unit.unitNumber,
    unitType: unit.unitType ?? '',
    bedrooms: unit.bedrooms?.toString() ?? '',
    bathrooms: unit.bathrooms?.toString() ?? '',
    sizeSqft: unit.sizeSqft?.toString() ?? '',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const set = (field: keyof typeof form, numeric = false) => (value: string) =>
    setForm((current) => ({ ...current, [field]: numeric ? digits(value) : value }));

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const numberOrNull = (value: string) => (value === '' ? null : value);
    const parsed = updateUnitSchema.safeParse({
      unitNumber: form.unitNumber,
      unitType: form.unitType.trim() === '' ? null : form.unitType,
      bedrooms: numberOrNull(form.bedrooms),
      bathrooms: numberOrNull(form.bathrooms),
      sizeSqft: numberOrNull(form.sizeSqft),
    });
    if (!parsed.success) {
      setErrors(issueErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    try {
      await onSubmit(parsed.data);
    } catch (caught) {
      const failed = apiErrors(caught as ApiError, (path) => UNIT_FIELDS.includes(path));
      setErrors(failed.fieldErrors);
      setFormError(failed.formError);
    }
  }

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
      {formError && <ErrorNotice title="The unit was not saved" message={formError} />}
      <div className="grid grid-cols-2 gap-3">
        <TextField id={`${id}-number`} label="Unit number" value={form.unitNumber} onChange={set('unitNumber')} error={errors.unitNumber} autoComplete="off" />
        <TextField
          id={`${id}-type`}
          label="Type"
          optional
          value={form.unitType}
          onChange={set('unitType')}
          error={errors.unitType}
          placeholder="2 BHK"
          autoComplete="off"
        />
        <TextField id={`${id}-bed`} label="Bedrooms" optional value={form.bedrooms} onChange={set('bedrooms', true)} error={errors.bedrooms} inputMode="numeric" />
        <TextField id={`${id}-bath`} label="Bathrooms" optional value={form.bathrooms} onChange={set('bathrooms', true)} error={errors.bathrooms} inputMode="numeric" />
        <TextField
          id={`${id}-size`}
          label="Size in sq ft"
          optional
          value={form.sizeSqft}
          onChange={set('sizeSqft', true)}
          error={errors.sizeSqft}
          inputMode="numeric"
          className="col-span-2"
        />
      </div>
      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <Button variant="ghost" className="text-danger-strong" onClick={onDelete} disabled={pending}>
          <Trash2 className="size-4" aria-hidden="true" />
          Delete unit
        </Button>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button variant="secondary" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" loading={pending}>
            Save unit
          </Button>
        </div>
      </div>
    </form>
  );
}

function RemoveDialog({ removal, onClose }: { removal: Removal | null; onClose: () => void }) {
  const deleteTower = useDeleteTower();
  const deleteFloor = useDeleteFloor();
  const deleteUnit = useDeleteUnit();
  const mutation = removal?.kind === 'tower' ? deleteTower : removal?.kind === 'floor' ? deleteFloor : deleteUnit;
  const noun = removal?.kind ?? 'unit';

  function close() {
    deleteTower.reset();
    deleteFloor.reset();
    deleteUnit.reset();
    onClose();
  }

  async function confirm() {
    if (!removal) return;
    try {
      await mutation.mutateAsync(removal.id);
      toast.success(`${removal.label} deleted`);
      close();
    } catch {
      // The reason is shown in the dialog.
    }
  }

  return (
    <ConfirmDialog
      open={removal !== null}
      onClose={close}
      title={`Delete ${removal?.label ?? ''}?`}
      description={
        removal?.kind === 'unit'
          ? 'The unit and its unassigned inspection are removed. A unit whose inspection has been assigned or worked on cannot be deleted.'
          : `This removes ${formatNumber(removal?.units ?? 0)} ${removal?.units === 1 ? 'unit' : 'units'} and their unassigned inspections. It is refused if any of those inspections has been assigned or worked on.`
      }
      confirmLabel={`Delete ${noun}`}
      danger
      pending={mutation.isPending}
      error={mutation.error?.message ?? null}
      onConfirm={() => void confirm()}
    />
  );
}
