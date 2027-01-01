import { sendReportSchema, type ReportDelivery } from '@hi/contracts';
import { CircleAlert, CircleCheckBig, LoaderCircle } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/fields';
import { FieldError, Label } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import type { ApiError } from '@/lib/api-client';
import { apiErrors, issueErrors, type FieldErrors } from '@/lib/form-errors';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useTimezone } from '../shell/area';
import { useReportDeliveries, useSendReport } from './reports-api';

function DeliveryLine({ delivery, timezone }: { delivery: ReportDelivery; timezone: string }) {
  const sending = delivery.status === 'QUEUED' || delivery.status === 'SENDING';
  const Icon = sending ? LoaderCircle : delivery.status === 'SENT' ? CircleCheckBig : CircleAlert;
  return (
    <li className="flex items-start gap-2.5 py-2.5 text-sm">
      <Icon
        className={cn('mt-0.5 size-4 shrink-0', sending ? 'animate-spin text-brand-strong motion-reduce:animate-none' : delivery.status === 'SENT' ? 'text-leaf-strong' : 'text-danger-strong')}
        aria-hidden="true"
      />
      <div className="min-w-0">
        <p className="truncate font-medium text-ink">{delivery.to}</p>
        <p className="text-xs text-muted">
          {sending ? 'Sending now' : delivery.status === 'SENT' ? `Sent ${formatDateTime(delivery.sentAt, timezone)}` : delivery.error}
          {delivery.versionNo ? `, version ${delivery.versionNo}` : ''}
          {delivery.sentBy ? `, by ${delivery.sentBy}` : ''}
        </p>
      </div>
    </li>
  );
}

interface SendReportDialogProps {
  /** Null keeps the dialog closed. */
  inspection: { id: string; code: string } | null;
  onClose: () => void;
}

/** Emails the newest report of an approved inspection as a PDF attachment, and shows who it went to before. */
export function SendReportDialog({ inspection, onClose }: SendReportDialogProps) {
  return (
    <Dialog
      open={inspection !== null}
      onClose={onClose}
      title="Email the report"
      description={inspection ? `The newest report of ${inspection.code} is sent as a PDF attachment.` : ''}
    >
      {inspection && <SendReportForm key={inspection.id} inspectionId={inspection.id} onClose={onClose} />}
    </Dialog>
  );
}

function SendReportForm({ inspectionId, onClose }: { inspectionId: string; onClose: () => void }) {
  const id = useId();
  const timezone = useTimezone();
  const { data, error, isPending } = useReportDeliveries(inspectionId);
  const send = useSendReport(inspectionId);
  const [to, setTo] = useState('');
  const [message, setMessage] = useState('');
  const [touched, setTouched] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  // The customer's address from the booking is offered once, until the person types their own.
  useEffect(() => {
    if (!touched && data?.suggestedTo) setTo(data.suggestedTo);
  }, [data?.suggestedTo, touched]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const parsed = sendReportSchema.safeParse({ to: to.trim(), message });
    if (!parsed.success) return setErrors(issueErrors(parsed.error.issues));
    setErrors({});
    try {
      await send.mutateAsync(parsed.data);
      toast.success(`The report is on its way to ${parsed.data.to}`);
      setMessage('');
    } catch (caught) {
      const result = apiErrors(caught as ApiError, (path) => path === 'to' || path === 'message');
      setErrors(result.fieldErrors);
      setFormError(result.formError);
    }
  }

  if (isPending) return <Skeleton className="h-40 w-full" role="status" aria-label="Loading" />;
  if (!data) return <ErrorNotice title="This could not be loaded" message={error?.message ?? 'Try again in a moment.'} />;

  return (
    <form onSubmit={(event) => void handleSubmit(event)} noValidate className="space-y-4">
      {!data.emailConnected && (
        <p className="rounded-lg bg-amber-tint px-4 py-3 text-sm text-amber-strong">
          Email is not connected yet. Reports can be emailed once an email service is connected on the server. Until then, download the report and share it yourself.
        </p>
      )}
      <TextField
        id={`${id}-to`}
        label="Send to"
        type="email"
        inputMode="email"
        autoComplete="off"
        value={to}
        onChange={(value) => {
          setTouched(true);
          setTo(value);
        }}
        error={errors.to}
        hint={data.suggestedTo && to === data.suggestedTo ? "The customer's address from the booking." : undefined}
        disabled={!data.emailConnected}
      />
      <div>
        <Label htmlFor={`${id}-message`}>
          Message <span className="font-normal text-muted">Optional</span>
        </Label>
        <textarea
          id={`${id}-message`}
          rows={3}
          maxLength={1000}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          disabled={!data.emailConnected}
          className="mt-1.5 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-base text-ink hover:border-muted disabled:cursor-not-allowed disabled:bg-sunken sm:text-sm"
          aria-describedby={errors.message ? `${id}-message-error` : `${id}-message-hint`}
        />
        <FieldError id={`${id}-message-error`} message={errors.message} />
        {!errors.message && (
          <p id={`${id}-message-hint`} className="mt-1.5 text-xs text-muted">
            Added to the email above your company name and contact details.
          </p>
        )}
      </div>
      {formError && <ErrorNotice title="The report was not sent" message={formError} />}

      {data.deliveries.length > 0 && (
        <section aria-label="Sent before">
          <h3 className="text-sm font-semibold text-ink">Sent before</h3>
          <ul className="mt-1 max-h-44 divide-y divide-line overflow-y-auto">
            {data.deliveries.map((delivery) => (
              <DeliveryLine key={delivery.id} delivery={delivery} timezone={timezone} />
            ))}
          </ul>
        </section>
      )}

      <DialogActions>
        <Button variant="secondary" onClick={onClose} disabled={send.isPending}>
          Done
        </Button>
        <Button type="submit" loading={send.isPending} disabled={!data.emailConnected}>
          Send report
        </Button>
      </DialogActions>
    </form>
  );
}
