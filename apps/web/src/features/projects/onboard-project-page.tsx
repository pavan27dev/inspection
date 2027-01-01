import {
  createProjectSchema,
  MAX_UNITS_PER_REQUEST,
  PROJECT_TYPE_LABELS,
  PROJECT_TYPES,
  projectDetailsSchema,
  type ProjectType,
} from '@hi/contracts';
import { ArrowLeft, Check, HardHat, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ErrorNotice } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/fields';
import { FieldError, Input, Label } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import type { ApiError } from '@/lib/api-client';
import { issueErrors, type FieldErrors } from '@/lib/form-errors';
import { formatNumber } from '@/lib/format';
import { APP_NAME, cn } from '@/lib/utils';
import { useAreaPath } from '../shell/area';
import { PeoplePicker } from './people-picker';
import { useCreateProject, useUserOptions } from './projects-api';

const STEPS = ['Project details', 'Admins', 'Towers and units', 'Engineers'] as const;
const DETAIL_FIELDS = ['name', 'type', 'location', 'address', 'pinCode', 'city', 'state', 'country'] as const;
type DetailField = (typeof DETAIL_FIELDS)[number];

interface TowerRow {
  key: number;
  name: string;
  floors: string;
  unitsPerFloor: string;
}

const towersSchema = createProjectSchema.shape.towers;

/** Which step shows the field a server message is about. */
function stepForPath(path: string): number {
  if (path.startsWith('towers')) return 2;
  if (path === 'adminIds') return 1;
  if (path === 'engineerIds') return 3;
  return 0;
}

export function OnboardProjectPage() {
  const area = useAreaPath();
  const navigate = useNavigate();
  const create = useCreateProject();
  const formId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nextKey = useRef(2);

  const [step, setStep] = useState(0);
  const [details, setDetails] = useState<Record<DetailField, string>>({
    name: '',
    type: '',
    location: '',
    address: '',
    pinCode: '',
    city: '',
    state: '',
    country: 'India',
  });
  const [adminIds, setAdminIds] = useState<string[]>([]);
  const [towers, setTowers] = useState<TowerRow[]>([{ key: 1, name: 'Tower A', floors: '', unitsPerFloor: '' }]);
  const [engineerIds, setEngineerIds] = useState<string[]>([]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  const admins = useUserOptions('admins', step === 1);
  const engineers = useUserOptions('engineers', step === 3);

  useEffect(() => {
    document.title = `Onboard project | ${APP_NAME}`;
  }, []);

  // Moving between steps puts keyboard and screen-reader users at the top of the new step.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [step]);

  const totalUnits = towers.reduce((sum, tower) => {
    const floors = Number(tower.floors);
    const perFloor = Number(tower.unitsPerFloor);
    return sum + (Number.isInteger(floors) && Number.isInteger(perFloor) && floors > 0 && perFloor > 0 ? floors * perFloor : 0);
  }, 0);

  const setDetail = (field: DetailField) => (value: string) => {
    setDetails((current) => ({ ...current, [field]: value }));
    setErrors(({ [field]: _removed, ...rest }) => rest);
  };

  function setTower(key: number, patch: Partial<TowerRow>) {
    setTowers((current) => current.map((tower) => (tower.key === key ? { ...tower, ...patch } : tower)));
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([path]) => !path.startsWith('towers'))));
  }

  /** Checks the step being left. Returns true when it may be left. */
  function validateStep(index: number): boolean {
    if (index === 0) {
      const parsed = projectDetailsSchema.safeParse(details);
      if (!parsed.success) {
        setErrors(issueErrors(parsed.error.issues));
        return false;
      }
    }
    if (index === 2) {
      const parsed = towersSchema.safeParse(towers.map(({ name, floors, unitsPerFloor }) => ({ name, floors, unitsPerFloor })));
      if (!parsed.success) {
        const found = issueErrors(parsed.error.issues);
        setErrors(Object.fromEntries(Object.entries(found).map(([path, message]) => [path === 'form' ? 'towers' : `towers.${path}`, message])));
        return false;
      }
    }
    setErrors({});
    return true;
  }

  function goTo(target: number) {
    setFormError(null);
    if (target > step) {
      for (let index = step; index < target; index++) {
        if (!validateStep(index)) {
          setStep(index);
          return;
        }
      }
    }
    setStep(target);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (step < STEPS.length - 1) {
      goTo(step + 1);
      return;
    }
    setFormError(null);
    const parsed = createProjectSchema.safeParse({
      ...details,
      adminIds,
      engineerIds,
      towers: towers.map(({ name, floors, unitsPerFloor }) => ({ name, floors, unitsPerFloor })),
    });
    if (!parsed.success) {
      const found = issueErrors(parsed.error.issues);
      setErrors(found);
      setStep(Math.min(...Object.keys(found).map(stepForPath)));
      return;
    }
    try {
      const project = await create.mutateAsync(parsed.data);
      toast.success(`${project.name} onboarded as ${project.code}`);
      navigate(`${area}/b2b-projects/${project.id}`, { replace: true });
    } catch (caught) {
      const error = caught as ApiError;
      if (error.details.length > 0) {
        const found: FieldErrors = {};
        for (const detail of error.details) found[detail.path] ??= detail.message;
        setErrors(found);
        setStep(Math.min(...Object.keys(found).map(stepForPath)));
        // A message about the whole team has no field of its own on those steps.
        if (found.adminIds ?? found.engineerIds) setFormError(found.adminIds ?? found.engineerIds ?? null);
      } else {
        setFormError(error.message);
      }
    }
  }

  const last = step === STEPS.length - 1;

  return (
    <div className="mx-auto max-w-3xl">
      <Link to={`${area}/b2b-projects`} className="inline-flex items-center gap-1.5 rounded text-sm font-medium text-ink-soft hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden="true" />
        B2B projects
      </Link>
      <h1 className="mt-3 text-2xl font-semibold text-ink">Onboard a project</h1>
      <p className="mt-1 text-sm text-muted">Nothing is saved until you create the project on the last step.</p>

      <ol className="mt-6 grid grid-cols-4 gap-2" aria-label="Steps">
        {STEPS.map((label, index) => {
          const state = index < step ? 'done' : index === step ? 'current' : 'todo';
          return (
            <li key={label}>
              <button
                type="button"
                onClick={() => goTo(index)}
                disabled={create.isPending}
                aria-current={state === 'current' ? 'step' : undefined}
                className="group flex w-full flex-col gap-2 rounded-lg text-left"
              >
                <span className={cn('h-1 rounded-full', state === 'todo' ? 'bg-line-strong' : 'bg-brand')} aria-hidden="true" />
                <span className="flex items-center gap-2">
                  <span
                    className={cn(
                      'tabular flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                      state === 'done' && 'bg-brand text-white',
                      state === 'current' && 'bg-brand-tint text-brand-strong ring-1 ring-brand',
                      state === 'todo' && 'bg-idle-tint text-muted',
                    )}
                  >
                    {state === 'done' ? <Check className="size-3.5" aria-hidden="true" /> : index + 1}
                  </span>
                  <span
                    className={cn(
                      'hidden text-sm sm:block',
                      state === 'current' ? 'font-medium text-ink' : 'text-muted group-hover:text-ink',
                    )}
                  >
                    {label}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <form id={formId} noValidate onSubmit={(event) => void handleSubmit(event)}>
        <Card className="mt-6 p-5 sm:p-6">
          <h2 ref={headingRef} tabIndex={-1} className="text-lg font-semibold text-ink outline-none">
            {STEPS[step]}
          </h2>

          {formError && <ErrorNotice className="mt-4" title="The project was not created" message={formError} />}

          {step === 0 && (
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <TextField
                id={`${formId}-name`}
                label="Project name"
                value={details.name}
                onChange={setDetail('name')}
                error={errors.name}
                autoComplete="off"
                autoFocus
                className="sm:col-span-2"
              />
              <SelectField
                id={`${formId}-type`}
                label="Project type"
                value={details.type}
                onChange={setDetail('type')}
                placeholder="Choose a type"
                options={PROJECT_TYPES.map((type: ProjectType) => ({ value: type, label: PROJECT_TYPE_LABELS[type] }))}
                error={errors.type}
              />
              <TextField
                id={`${formId}-location`}
                label="Location"
                optional
                value={details.location}
                onChange={setDetail('location')}
                error={errors.location}
                hint="The area people know it by, for example Whitefield."
              />
              <TextField
                id={`${formId}-address`}
                label="Address"
                value={details.address}
                onChange={setDetail('address')}
                error={errors.address}
                autoComplete="off"
                className="sm:col-span-2"
              />
              <TextField
                id={`${formId}-pin`}
                label="PIN code"
                value={details.pinCode}
                onChange={setDetail('pinCode')}
                error={errors.pinCode}
                inputMode="numeric"
                maxLength={6}
              />
              <TextField id={`${formId}-city`} label="City" value={details.city} onChange={setDetail('city')} error={errors.city} />
              <TextField id={`${formId}-state`} label="State" value={details.state} onChange={setDetail('state')} error={errors.state} />
              <TextField
                id={`${formId}-country`}
                label="Country"
                value={details.country}
                onChange={setDetail('country')}
                error={errors.country}
              />
            </div>
          )}

          {step === 1 && (
            <>
              <p className="mt-1 text-sm text-muted">
                Admins see and manage only the projects they are assigned to. You can change this later.
              </p>
              <PeoplePicker
                className="mt-5"
                label="Admins"
                options={admins.data}
                loading={admins.isPending}
                error={admins.error?.message ?? null}
                selected={adminIds}
                onChange={setAdminIds}
                emptyIcon={ShieldCheck}
                emptyTitle="No active Admins"
                emptyDescription="Add Admins under Admin users. You can assign them to this project afterwards."
              />
            </>
          )}

          {step === 2 && (
            <>
              <p className="mt-1 text-sm text-muted">
                Units are numbered by floor: 101, 102 on floor 1; 201, 202 on floor 2. You can rename any unit and add or
                remove floors afterwards.
              </p>
              <ul className="mt-5 space-y-3">
                {towers.map((tower, index) => (
                  <li key={tower.key} className="rounded-lg border border-line p-4">
                    <div className="grid gap-3 sm:grid-cols-[1fr_8rem_8rem_auto] sm:items-start">
                      <div>
                        <Label htmlFor={`${formId}-tower-${tower.key}-name`}>Tower name</Label>
                        <Input
                          id={`${formId}-tower-${tower.key}-name`}
                          className="mt-1.5"
                          value={tower.name}
                          onChange={(event) => setTower(tower.key, { name: event.target.value })}
                          invalid={Boolean(errors[`towers.${index}.name`])}
                          autoComplete="off"
                        />
                        <FieldError id={`${formId}-tower-${tower.key}-name-error`} message={errors[`towers.${index}.name`]} />
                      </div>
                      <div>
                        <Label htmlFor={`${formId}-tower-${tower.key}-floors`}>Floors</Label>
                        <Input
                          id={`${formId}-tower-${tower.key}-floors`}
                          className="tabular mt-1.5"
                          inputMode="numeric"
                          value={tower.floors}
                          onChange={(event) => setTower(tower.key, { floors: event.target.value.replace(/\D/g, '') })}
                          invalid={Boolean(errors[`towers.${index}.floors`])}
                        />
                        <FieldError id={`${formId}-tower-${tower.key}-floors-error`} message={errors[`towers.${index}.floors`]} />
                      </div>
                      <div>
                        <Label htmlFor={`${formId}-tower-${tower.key}-units`}>Units per floor</Label>
                        <Input
                          id={`${formId}-tower-${tower.key}-units`}
                          className="tabular mt-1.5"
                          inputMode="numeric"
                          value={tower.unitsPerFloor}
                          onChange={(event) => setTower(tower.key, { unitsPerFloor: event.target.value.replace(/\D/g, '') })}
                          invalid={Boolean(errors[`towers.${index}.unitsPerFloor`])}
                        />
                        <FieldError
                          id={`${formId}-tower-${tower.key}-units-error`}
                          message={errors[`towers.${index}.unitsPerFloor`]}
                        />
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="sm:mt-7"
                        onClick={() => setTowers((current) => current.filter((item) => item.key !== tower.key))}
                        aria-label={`Remove ${tower.name || `tower ${index + 1}`}`}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
              {towers.length === 0 && (
                <p className="mt-5 rounded-lg border border-dashed border-line-strong px-4 py-6 text-center text-sm text-muted">
                  No towers. The project will be created empty and you can add towers from its page.
                </p>
              )}
              <FieldError id={`${formId}-towers-error`} message={errors.towers} />
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setTowers((current) => [...current, { key: nextKey.current++, name: '', floors: '', unitsPerFloor: '' }])
                  }
                >
                  <Plus className="size-4" aria-hidden="true" />
                  Add tower
                </Button>
                <p className={cn('tabular text-sm', totalUnits > MAX_UNITS_PER_REQUEST ? 'text-danger-strong' : 'text-muted')} aria-live="polite">
                  {formatNumber(totalUnits)} {totalUnits === 1 ? 'unit' : 'units'} in total
                </p>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <p className="mt-1 text-sm text-muted">
                Only engineers on the project team can be given its inspections. You can change the team later.
              </p>
              <PeoplePicker
                className="mt-5"
                label="Engineers"
                options={engineers.data}
                loading={engineers.isPending}
                error={engineers.error?.message ?? null}
                selected={engineerIds}
                onChange={setEngineerIds}
                emptyIcon={HardHat}
                emptyTitle="No active engineers"
                emptyDescription="Add engineers under Employee users. You can add them to this project afterwards."
              />
              <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg bg-sunken p-4 text-sm sm:grid-cols-4">
                {[
                  ['Project', details.name || 'Unnamed'],
                  ['Admins', String(adminIds.length)],
                  ['Towers', String(towers.length)],
                  ['Units', formatNumber(totalUnits)],
                ].map(([term, value]) => (
                  <div key={term} className="min-w-0">
                    <dt className="text-xs text-muted">{term}</dt>
                    <dd className="tabular mt-0.5 truncate font-medium text-ink">{value}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </Card>

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          <Button variant="secondary" onClick={() => goTo(step - 1)} disabled={step === 0 || create.isPending}>
            Back
          </Button>
          <Button type="submit" loading={create.isPending}>
            {last ? 'Create project' : 'Continue'}
          </Button>
        </div>
      </form>
    </div>
  );
}
