import {
  PROJECT_STATUS_LABELS,
  PROJECT_STATUSES,
  PROJECT_TYPE_LABELS,
  PROJECT_TYPES,
  updateProjectSchema,
  type ProjectDetail,
} from '@hi/contracts';
import { ArrowLeft, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/fields';
import { toast } from '@/components/ui/toast';
import type { ApiError } from '@/lib/api-client';
import { apiErrors, issueErrors, type FieldErrors } from '@/lib/form-errors';
import { APP_NAME, cn } from '@/lib/utils';
import { useAreaPath } from '../shell/area';
import { ProjectStatusBadge } from './project-bits';
import { ProjectInspections } from './project-inspections';
import { ProjectLogo } from './project-logo';
import { ProjectOverview } from './project-overview';
import { ProjectStructure } from './project-structure';
import { ProjectTeam } from './project-team';
import { useDeleteProject, useProject, useUpdateProject } from './projects-api';

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'inspections', label: 'Inspection status' },
  { key: 'structure', label: 'Towers and units' },
  { key: 'team', label: 'Team' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

export function ProjectPage() {
  const { projectId = '' } = useParams();
  const area = useAreaPath();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('tab');
  const tab: TabKey = TABS.some((item) => item.key === requested) ? (requested as TabKey) : 'overview';

  const { data: project, error, isPending, isFetching, refetch } = useProject(projectId);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const remove = useDeleteProject(projectId);

  useEffect(() => {
    document.title = `${project?.name ?? 'Project'} | ${APP_NAME}`;
  }, [project?.name]);

  const back = (
    <Link to={`${area}/b2b-projects`} className="inline-flex items-center gap-1.5 rounded text-sm font-medium text-ink-soft hover:text-ink">
      <ArrowLeft className="size-4" aria-hidden="true" />
      B2B projects
    </Link>
  );

  if (isPending) {
    return (
      <div role="status" aria-label="Loading project">
        {back}
        <Skeleton className="mt-4 h-8 w-72 max-w-full" />
        <Skeleton className="mt-3 h-4 w-48" />
        <Skeleton className="mt-8 h-64 w-full rounded-card" />
      </div>
    );
  }
  if (!project) {
    const missing = (error as ApiError | null)?.status === 404;
    return (
      <div>
        {back}
        <ErrorNotice
          className="mt-4 max-w-xl"
          title={missing ? 'This project is not available' : 'The project could not be loaded'}
          message={
            missing
              ? 'It may have been deleted, or it is not assigned to you.'
              : (error?.message ?? 'Try again in a moment.')
          }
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

  async function handleDelete() {
    try {
      await remove.mutateAsync();
      toast.success(`${project?.name ?? 'Project'} deleted`);
      navigate(`${area}/b2b-projects`, { replace: true });
    } catch {
      // The reason is shown in the dialog.
    }
  }

  return (
    <div>
      {back}
      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-center gap-4">
          <ProjectLogo project={project} className="size-14" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-semibold break-words text-ink">{project.name}</h1>
              <ProjectStatusBadge status={project.status} />
            </div>
            <p className="mt-1 text-sm text-muted">
              <span className="tabular">{project.code}</span>, {PROJECT_TYPE_LABELS[project.type]}, {project.city}
            </p>
          </div>
        </div>
        {project.permissions.manageProject && (
          <div className="flex shrink-0 gap-2">
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <Pencil className="size-4" aria-hidden="true" />
              Edit details
            </Button>
            <Button variant="secondary" className="text-danger-strong" onClick={() => setDeleting(true)}>
              <Trash2 className="size-4" aria-hidden="true" />
              Delete
            </Button>
          </div>
        )}
      </div>

      <div className="mt-6 overflow-x-auto border-b border-line">
        <div role="tablist" aria-label="Project sections" className="flex gap-1">
          {TABS.map((item) => {
            const active = item.key === tab;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                id={`project-tab-${item.key}`}
                aria-selected={active}
                aria-controls="project-panel"
                onClick={() => setSearchParams(item.key === 'overview' ? {} : { tab: item.key }, { replace: true })}
                className={cn(
                  '-mb-px h-10 border-b-2 px-3 text-sm whitespace-nowrap transition-colors',
                  active ? 'border-brand font-medium text-brand-strong' : 'border-transparent text-ink-soft hover:text-ink',
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <div id="project-panel" role="tabpanel" aria-labelledby={`project-tab-${tab}`} className="mt-5">
        {tab === 'overview' && <ProjectOverview project={project} />}
        {tab === 'inspections' && <ProjectInspections project={project} />}
        {tab === 'structure' && <ProjectStructure project={project} />}
        {tab === 'team' && <ProjectTeam project={project} />}
      </div>

      <Dialog open={editing} onClose={() => setEditing(false)} title="Edit project details" className="max-w-xl">
        <EditProjectForm project={project} onClose={() => setEditing(false)} />
      </Dialog>
      <ConfirmDialog
        open={deleting}
        onClose={() => {
          remove.reset();
          setDeleting(false);
        }}
        title={`Delete ${project.name}?`}
        description="The project, its towers, units and unassigned inspections are removed for good. A project with assigned or started inspections cannot be deleted: set its status to Archived instead."
        confirmLabel="Delete project"
        danger
        pending={remove.isPending}
        error={remove.error?.message ?? null}
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}

const EDIT_FIELDS = ['name', 'type', 'location', 'address', 'pinCode', 'city', 'state', 'country', 'status'] as const;
type EditField = (typeof EDIT_FIELDS)[number];

function EditProjectForm({ project, onClose }: { project: ProjectDetail; onClose: () => void }) {
  const id = useId();
  const update = useUpdateProject(project.id);
  const [form, setForm] = useState<Record<EditField, string>>({
    name: project.name,
    type: project.type,
    location: project.location ?? '',
    address: project.address,
    pinCode: project.pinCode,
    city: project.city,
    state: project.state,
    country: project.country,
    status: project.status,
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const set = (field: EditField) => (value: string) => setForm((current) => ({ ...current, [field]: value }));

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const parsed = updateProjectSchema.safeParse(form);
    if (!parsed.success) {
      setErrors(issueErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    try {
      await update.mutateAsync(parsed.data);
      toast.success('Project details saved');
      onClose();
    } catch (caught) {
      const failed = apiErrors(caught as ApiError, (path) => (EDIT_FIELDS as readonly string[]).includes(path));
      setErrors(failed.fieldErrors);
      setFormError(failed.formError);
    }
  }

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)}>
      {formError && <ErrorNotice className="mb-4" title="The details were not saved" message={formError} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField id={`${id}-name`} label="Project name" value={form.name} onChange={set('name')} error={errors.name} className="sm:col-span-2" />
        <SelectField
          id={`${id}-type`}
          label="Project type"
          value={form.type}
          onChange={set('type')}
          options={PROJECT_TYPES.map((type) => ({ value: type, label: PROJECT_TYPE_LABELS[type] }))}
          error={errors.type}
        />
        <SelectField
          id={`${id}-status`}
          label="Status"
          value={form.status}
          onChange={set('status')}
          options={PROJECT_STATUSES.map((status) => ({ value: status, label: PROJECT_STATUS_LABELS[status] }))}
          error={errors.status}
        />
        <TextField id={`${id}-location`} label="Location" optional value={form.location} onChange={set('location')} error={errors.location} className="sm:col-span-2" />
        <TextField id={`${id}-address`} label="Address" value={form.address} onChange={set('address')} error={errors.address} className="sm:col-span-2" />
        <TextField id={`${id}-pin`} label="PIN code" value={form.pinCode} onChange={set('pinCode')} error={errors.pinCode} inputMode="numeric" maxLength={6} />
        <TextField id={`${id}-city`} label="City" value={form.city} onChange={set('city')} error={errors.city} />
        <TextField id={`${id}-state`} label="State" value={form.state} onChange={set('state')} error={errors.state} />
        <TextField id={`${id}-country`} label="Country" value={form.country} onChange={set('country')} error={errors.country} />
      </div>
      <DialogActions>
        <Button variant="secondary" onClick={onClose} disabled={update.isPending}>
          Cancel
        </Button>
        <Button type="submit" loading={update.isPending}>
          Save details
        </Button>
      </DialogActions>
    </form>
  );
}
