import type { ProjectDetail, ProjectMember } from '@hi/contracts';
import { HardHat, Pencil, ShieldCheck, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice } from '@/components/ui/feedback';
import { toast } from '@/components/ui/toast';
import { initials } from '@/lib/format';
import { PeoplePicker } from './people-picker';
import { useSetProjectAdmins, useSetProjectEngineers, useUserOptions } from './projects-api';

function MemberList({
  members,
  icon,
  emptyTitle,
  emptyDescription,
  showPermission,
}: {
  members: ProjectMember[];
  icon: LucideIcon;
  emptyTitle: string;
  emptyDescription: string;
  showPermission: boolean;
}) {
  if (members.length === 0) return <EmptyState icon={icon} title={emptyTitle} description={emptyDescription} />;
  return (
    <ul className="mt-3 divide-y divide-line border-t border-line">
      {members.map((member) => (
        <li key={member.userId} className="flex items-center gap-3 px-5 py-3">
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-tint text-xs font-semibold text-brand-strong"
            aria-hidden="true"
          >
            {initials(member.name)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-ink">{member.name}</p>
            <p className="tabular truncate text-xs text-muted">{[member.phone, member.email].filter(Boolean).join(', ')}</p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {member.status === 'DEACTIVATED' && (
              <span className="rounded-full bg-idle-tint px-2.5 py-0.5 text-xs font-medium text-muted">Deactivated</span>
            )}
            {showPermission && member.canManageEngineers && (
              <span className="rounded-full bg-leaf-tint px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-leaf-strong">
                Can manage engineers
              </span>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ProjectTeam({ project }: { project: ProjectDetail }) {
  const [editing, setEditing] = useState<'admins' | 'engineers' | null>(null);
  const editButton = (kind: 'admins' | 'engineers', label: string) => (
    <Button variant="secondary" size="sm" onClick={() => setEditing(kind)}>
      <Pencil className="size-3.5" aria-hidden="true" />
      {label}
    </Button>
  );

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 [&>*]:min-w-0">
      <Card aria-labelledby="team-admins-heading" className="self-start">
        <CardHeader
          headingId="team-admins-heading"
          title="Admins"
          description="They see this project, assign its inspections and follow its progress."
          action={project.permissions.manageProject && editButton('admins', 'Edit Admins')}
        />
        <MemberList
          members={project.admins}
          icon={ShieldCheck}
          emptyTitle="No Admins assigned"
          emptyDescription="Until one is assigned, only Super Admins can see this project."
          showPermission
        />
      </Card>

      <Card aria-labelledby="team-engineers-heading" className="self-start">
        <CardHeader
          headingId="team-engineers-heading"
          title="Engineers"
          description="Only these engineers can be given this project’s inspections."
          action={project.permissions.manageEngineers && editButton('engineers', 'Edit engineers')}
        />
        <MemberList
          members={project.engineers}
          icon={HardHat}
          emptyTitle="No engineers on this project"
          emptyDescription="Add engineers before assigning inspections."
          showPermission={false}
        />
      </Card>

      <Dialog
        open={editing === 'admins'}
        onClose={() => setEditing(null)}
        title="Admins on this project"
        description="Tick the Admins who manage this project. Allow one to manage engineers if they should build the team themselves."
        className="max-w-lg"
      >
        <AdminsForm project={project} onClose={() => setEditing(null)} />
      </Dialog>
      <Dialog
        open={editing === 'engineers'}
        onClose={() => setEditing(null)}
        title="Engineers on this project"
        description="An engineer with open inspections here has to be replaced on them before being removed."
        className="max-w-lg"
      >
        <EngineersForm project={project} onClose={() => setEditing(null)} />
      </Dialog>
    </div>
  );
}

function AdminsForm({ project, onClose }: { project: ProjectDetail; onClose: () => void }) {
  const options = useUserOptions('admins');
  const save = useSetProjectAdmins(project.id);
  const [selected, setSelected] = useState(() => project.admins.map((admin) => admin.userId));
  const [managers, setManagers] = useState(
    () => new Set(project.admins.filter((admin) => admin.canManageEngineers).map((admin) => admin.userId)),
  );

  // Someone already on the project stays listed even if their account was deactivated since.
  const merged = options.data && [
    ...options.data,
    ...project.admins
      .filter((admin) => !options.data.some((option) => option.id === admin.userId))
      .map((admin) => ({ id: admin.userId, name: admin.name, email: admin.email, phone: admin.phone })),
  ];

  async function handleSave() {
    try {
      await save.mutateAsync({ admins: selected.map((userId) => ({ userId, canManageEngineers: managers.has(userId) })) });
      toast.success('Admins saved');
      onClose();
    } catch {
      // Shown below.
    }
  }

  return (
    <>
      <PeoplePicker
        label="Admins"
        options={merged}
        loading={options.isPending}
        error={options.error?.message ?? null}
        selected={selected}
        onChange={setSelected}
        emptyIcon={ShieldCheck}
        emptyTitle="No active Admins"
        emptyDescription="Add Admins under Admin users first."
        renderExtra={(option) => (
          <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs text-ink-soft">
            <input
              type="checkbox"
              className="size-4 accent-brand"
              checked={managers.has(option.id)}
              onChange={() =>
                setManagers((current) => {
                  const next = new Set(current);
                  if (next.has(option.id)) next.delete(option.id);
                  else next.add(option.id);
                  return next;
                })
              }
            />
            Manage engineers
            <span className="sr-only"> ({option.name})</span>
          </label>
        )}
      />
      {save.error && <ErrorNotice className="mt-4" title="The Admins were not saved" message={save.error.message} />}
      <DialogActions>
        <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
          Cancel
        </Button>
        <Button onClick={() => void handleSave()} loading={save.isPending} disabled={options.isPending}>
          Save Admins
        </Button>
      </DialogActions>
    </>
  );
}

function EngineersForm({ project, onClose }: { project: ProjectDetail; onClose: () => void }) {
  const options = useUserOptions('engineers');
  const save = useSetProjectEngineers(project.id);
  const [selected, setSelected] = useState(() => project.engineers.map((engineer) => engineer.userId));

  const merged = options.data && [
    ...options.data,
    ...project.engineers
      .filter((engineer) => !options.data.some((option) => option.id === engineer.userId))
      .map((engineer) => ({ id: engineer.userId, name: engineer.name, email: engineer.email, phone: engineer.phone })),
  ];

  async function handleSave() {
    try {
      await save.mutateAsync(selected);
      toast.success('Engineers saved');
      onClose();
    } catch {
      // Shown below.
    }
  }

  return (
    <>
      <PeoplePicker
        label="Engineers"
        options={merged}
        loading={options.isPending}
        error={options.error?.message ?? null}
        selected={selected}
        onChange={setSelected}
        emptyIcon={HardHat}
        emptyTitle="No active engineers"
        emptyDescription="A Super Admin adds engineers under Employee users."
      />
      {save.error && <ErrorNotice className="mt-4" title="The engineers were not saved" message={save.error.message} />}
      <DialogActions>
        <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
          Cancel
        </Button>
        <Button onClick={() => void handleSave()} loading={save.isPending} disabled={options.isPending}>
          Save engineers
        </Button>
      </DialogActions>
    </>
  );
}
