import { appSettingsSchema, type AppSettings, type ChannelState, type SettingsView } from '@hi/contracts';
import { CircleAlert, CircleCheckBig } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/fields';
import { toast } from '@/components/ui/toast';
import type { ApiError } from '@/lib/api-client';
import { apiErrors, issueErrors, type FieldErrors } from '@/lib/form-errors';
import { formatDateTime } from '@/lib/format';
import { APP_NAME } from '@/lib/utils';
import { useCurrentUser } from '../auth/auth-context';
import { ChecklistVersionsCard } from './checklist-versions-card';
import { useSaveSettings, useSettings, useTestEmail } from './settings-api';

type Draft = { [Key in keyof AppSettings]: AppSettings[Key] extends boolean ? boolean : string };

const toDraft = (settings: AppSettings): Draft => ({
  ...settings,
  contactEmail: settings.contactEmail ?? '',
  contactPhone: settings.contactPhone ?? '',
  website: settings.website ?? '',
});

function ChannelStatus({ name, state, how }: { name: string; state: ChannelState; how: string }) {
  const Icon = state.connected ? CircleCheckBig : CircleAlert;
  return (
    <div className="flex items-start gap-2.5 text-sm">
      <Icon className={state.connected ? 'mt-0.5 size-4 shrink-0 text-leaf-strong' : 'mt-0.5 size-4 shrink-0 text-amber-strong'} aria-hidden="true" />
      <p className="text-ink-soft">
        <span className="font-medium text-ink">{name}: </span>
        {state.connected ? `connected, sending from ${state.sender ?? 'the configured sender'}.` : `not connected. ${how}`}
      </p>
    </div>
  );
}

function Toggle({ id, label, hint, checked, onChange, disabled }: { id: string; label: string; hint: string; checked: boolean; onChange: (next: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-start gap-3">
      <input id={id} type="checkbox" className="mt-0.5 size-4 shrink-0 accent-brand" checked={checked} onChange={(event) => onChange(event.target.checked)} disabled={disabled} aria-describedby={`${id}-hint`} />
      <div>
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
        </label>
        <p id={`${id}-hint`} className="mt-0.5 text-xs text-muted">
          {hint}
        </p>
      </div>
    </div>
  );
}

function SettingsForm({ view }: { view: SettingsView }) {
  const id = useId();
  const user = useCurrentUser();
  const save = useSaveSettings();
  const test = useTestEmail();
  const [draft, setDraft] = useState<Draft>(() => toDraft(view.settings));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [testTo, setTestTo] = useState(user.email);
  const set = <Key extends keyof Draft>(key: Key, value: Draft[Key]) => setDraft((current) => ({ ...current, [key]: value }));
  const changed = JSON.stringify(draft) !== JSON.stringify(toDraft(view.settings));

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const parsed = appSettingsSchema.safeParse(draft);
    if (!parsed.success) return setErrors(issueErrors(parsed.error.issues));
    setErrors({});
    try {
      const saved = await save.mutateAsync(parsed.data);
      setDraft(toDraft(saved.settings));
      toast.success('Settings saved');
    } catch (caught) {
      const result = apiErrors(caught as ApiError, (path) => path in draft);
      setErrors(result.fieldErrors);
      setFormError(result.formError);
    }
  }

  async function handleTest() {
    try {
      await test.mutateAsync(testTo.trim());
      toast.success(`Test email sent to ${testTo.trim()}. Check the inbox, and the spam folder.`);
    } catch (caught) {
      toast.error((caught as Error).message);
    }
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} noValidate className="space-y-5">
      <Card aria-labelledby={`${id}-company`}>
        <CardHeader headingId={`${id}-company`} title="Company" description="Printed on the cover and the last page of every new report, and at the end of every email." />
        <CardBody className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField id={`${id}-name`} label="Company name" value={draft.companyName} onChange={(value) => set('companyName', value)} error={errors.companyName} maxLength={80} className="sm:col-span-2" />
          <TextField id={`${id}-phone`} label="Phone" type="tel" value={draft.contactPhone} onChange={(value) => set('contactPhone', value)} error={errors.contactPhone} optional maxLength={30} />
          <TextField id={`${id}-email`} label="Email" type="email" value={draft.contactEmail} onChange={(value) => set('contactEmail', value)} error={errors.contactEmail} optional maxLength={120} />
          <TextField id={`${id}-website`} label="Website" value={draft.website} onChange={(value) => set('website', value)} error={errors.website} optional maxLength={120} className="sm:col-span-2" />
        </CardBody>
      </Card>

      <Card aria-labelledby={`${id}-reminders`}>
        <CardHeader headingId={`${id}-reminders`} title="Inspection reminders" description={`Each engineer is reminded on the morning of an inspection that has not been started. Times are in ${view.timezone}.`} />
        <CardBody className="space-y-4">
          <Toggle id={`${id}-reminders-on`} label="Send reminders" hint="One reminder per inspection, on the day it is planned for." checked={draft.remindersEnabled} onChange={(next) => set('remindersEnabled', next)} />
          <TextField id={`${id}-time`} label="Time of the reminder" type="time" value={draft.reminderTime} onChange={(value) => set('reminderTime', value)} error={errors.reminderTime} disabled={!draft.remindersEnabled} className="max-w-40" />
        </CardBody>
      </Card>

      <Card aria-labelledby={`${id}-channels`}>
        <CardHeader headingId={`${id}-channels`} title="Email and SMS" description="Every notification appears in the app. These switches add a copy by email or SMS." />
        <CardBody className="space-y-4">
          <ChannelStatus name="Email" state={view.email} how="Your server administrator connects it by adding the email service's details to the server configuration." />
          <Toggle id={`${id}-email-on`} label="Email a copy of each notification" hint="Sent to the address the person signs in with." checked={draft.emailNotifications} onChange={(next) => set('emailNotifications', next)} />
          {view.email.connected && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <TextField id={`${id}-test`} label="Send a test email to" type="email" value={testTo} onChange={setTestTo} className="sm:w-80" />
              <Button variant="secondary" onClick={() => void handleTest()} loading={test.isPending} disabled={testTo.trim() === ''}>
                Send test email
              </Button>
            </div>
          )}
          <div className="border-t border-line pt-4">
            <ChannelStatus name="SMS" state={view.sms} how="No SMS service has been chosen yet. Once one is connected, this switch takes effect without any other change." />
          </div>
          <Toggle id={`${id}-sms-on`} label="Send a copy of each notification by SMS" hint="Sent to the person's mobile number, when they have one." checked={draft.smsNotifications} onChange={(next) => set('smsNotifications', next)} />
        </CardBody>
      </Card>

      {formError && <ErrorNotice title="The settings were not saved" message={formError} />}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={save.isPending} disabled={!changed}>
          Save settings
        </Button>
        <p className="text-xs text-muted">
          {view.updatedAt ? `Last saved ${formatDateTime(view.updatedAt, view.timezone)}${view.updatedBy ? ` by ${view.updatedBy}` : ''}.` : 'These are the starting values. Nothing has been saved yet.'}
        </p>
      </div>
    </form>
  );
}

export function SettingsPage() {
  const { data, error, isPending, isFetching, refetch } = useSettings();

  useEffect(() => {
    document.title = `Settings | ${APP_NAME}`;
  }, []);

  return (
    <div className="max-w-3xl">
      <h1 className="text-2xl font-semibold text-ink">Settings</h1>
      <p className="mt-1 text-sm text-muted">Company details, reminders, email and SMS, and the inspection checklist.</p>
      <div className="mt-6 space-y-5">
        {isPending ? (
          <Skeleton className="h-96 w-full" role="status" aria-label="Loading settings" />
        ) : !data ? (
          <ErrorNotice
            title="The settings could not be loaded"
            message={error?.message ?? 'Try again in a moment.'}
            action={
              <Button variant="secondary" size="sm" onClick={() => void refetch()} loading={isFetching}>
                Try again
              </Button>
            }
          />
        ) : (
          <SettingsForm view={data} />
        )}
        <ChecklistVersionsCard />
      </div>
    </div>
  );
}
