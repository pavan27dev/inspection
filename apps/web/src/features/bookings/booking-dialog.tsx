import {
  B2C_PROPERTY_TYPE_LABELS,
  B2C_PROPERTY_TYPES,
  bookingSchema,
  type BookingDetail,
  type InspectionDetail,
} from '@hi/contracts';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/fields';
import { toast } from '@/components/ui/toast';
import type { ApiError } from '@/lib/api-client';
import { apiErrors, issueErrors, type FieldErrors } from '@/lib/form-errors';
import { todayIso } from '@/lib/format';
import { useCurrentUser } from '../auth/auth-context';
import { useUserOptions } from '../projects/projects-api';
import { useTimezone } from '../shell/area';
import { useBooking, useCreateBooking, useUpdateBooking } from './bookings-api';

interface BookingDialogProps {
  open: boolean;
  /** Edits this booking. Leave out to create a new one. */
  bookingId?: string;
  onClose: () => void;
  onCreated?: (inspection: InspectionDetail) => void;
}

const FIELDS = [
  'customerName',
  'customerPhone',
  'customerEmail',
  'address',
  'unitNumber',
  'projectName',
  'locality',
  'landmark',
  'state',
  'city',
  'pinCode',
  'propertyType',
  'sizeSqft',
  'inspectionDate',
  'inspectionTime',
  'assignedAdminId',
] as const;
type Field = (typeof FIELDS)[number];
type FormState = Record<Field, string>;

const EMPTY: FormState = Object.fromEntries(FIELDS.map((field) => [field, ''])) as FormState;

function fromBooking(booking: BookingDetail): FormState {
  return {
    customerName: booking.customerName,
    customerPhone: booking.customerPhone,
    customerEmail: booking.customerEmail ?? '',
    address: booking.address,
    unitNumber: booking.unitNumber ?? '',
    projectName: booking.projectName ?? '',
    locality: booking.locality ?? '',
    landmark: booking.landmark ?? '',
    state: booking.state,
    city: booking.city,
    pinCode: booking.pinCode,
    propertyType: booking.propertyType,
    sizeSqft: booking.sizeSqft > 0 ? String(booking.sizeSqft) : '',
    inspectionDate: booking.inspectionDate,
    inspectionTime: booking.inspectionTime,
    assignedAdminId: booking.assignedAdminId ?? '',
  };
}

export function BookingDialog({ open, bookingId, onClose, onCreated }: BookingDialogProps) {
  const booking = useBooking(open && bookingId ? bookingId : null);
  const editing = Boolean(bookingId);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editing ? `Edit booking ${booking.data?.bookingCode ?? ''}` : 'New B2C booking'}
      description={editing ? undefined : 'The booking gets the next B2C number when you save it.'}
      className="max-w-2xl"
    >
      {!editing ? (
        <BookingForm initial={EMPTY} onClose={onClose} onCreated={onCreated} />
      ) : booking.isPending ? (
        <div className="space-y-3" role="status" aria-label="Loading booking">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      ) : !booking.data ? (
        <ErrorNotice title="The booking could not be loaded" message={booking.error?.message ?? 'Try again in a moment.'} />
      ) : !booking.data.editable ? (
        <>
          <ErrorNotice
            title="This booking can no longer be edited"
            message="The inspection has started or is closed. Its details are kept as they were when the work began."
          />
          <DialogActions>
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </DialogActions>
        </>
      ) : (
        <BookingForm initial={fromBooking(booking.data)} booking={booking.data} onClose={onClose} />
      )}
    </Dialog>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="text-sm font-semibold text-ink">{title}</legend>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

function BookingForm({
  initial,
  booking,
  onClose,
  onCreated,
}: {
  initial: FormState;
  booking?: BookingDetail;
  onClose: () => void;
  onCreated?: (inspection: InspectionDetail) => void;
}) {
  const id = useId();
  const user = useCurrentUser();
  const timezone = useTimezone();
  const isSuperAdmin = user.role === 'SUPER_ADMIN';
  const admins = useUserOptions('admins', isSuperAdmin);
  const create = useCreateBooking();
  const update = useUpdateBooking();
  const pending = create.isPending || update.isPending;

  const [form, setForm] = useState<FormState>(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  const set = (field: Field, clean?: (value: string) => string) => (value: string) => {
    setForm((current) => ({ ...current, [field]: clean ? clean(value) : value }));
    setErrors(({ [field]: _removed, ...rest }) => rest);
  };
  const field = (name: Field) => ({ id: `${id}-${name}`, value: form[name], error: errors[name] });

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const { assignedAdminId, ...values } = form;
    const parsed = bookingSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(issueErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    const input = { ...parsed.data, ...(isSuperAdmin ? { assignedAdminId: assignedAdminId || null } : {}) };
    try {
      if (booking) {
        await update.mutateAsync({ id: booking.id, input });
        toast.success(`Booking ${booking.bookingCode} saved`);
      } else {
        const inspection = await create.mutateAsync(input);
        toast.success(`Booked as ${inspection.code}`);
        onCreated?.(inspection);
      }
      onClose();
    } catch (caught) {
      const failed = apiErrors(caught as ApiError, (path) => (FIELDS as readonly string[]).includes(path));
      setErrors(failed.fieldErrors);
      // A duplicate is reported against the date and also deserves the full sentence.
      setFormError(failed.formError ?? ((caught as ApiError).status === 409 ? (caught as ApiError).message : null));
    }
  }

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(event)} className="space-y-6">
      {formError && <ErrorNotice title={booking ? 'The booking was not saved' : 'The booking was not made'} message={formError} />}

      <Section title="Customer">
        <TextField {...field('customerName')} label="Customer name" onChange={set('customerName')} autoComplete="off" autoFocus={!booking} />
        <TextField
          {...field('customerPhone')}
          label="Phone number"
          type="tel"
          inputMode="tel"
          onChange={set('customerPhone')}
          autoComplete="off"
          hint="A returning customer is recognised by this number."
        />
        <TextField {...field('customerEmail')} label="Email address" optional type="email" onChange={set('customerEmail')} autoComplete="off" className="sm:col-span-2" />
      </Section>

      <Section title="Property">
        <TextField {...field('address')} label="Address" onChange={set('address')} autoComplete="off" className="sm:col-span-2" />
        <TextField {...field('unitNumber')} label="Flat or unit number" optional onChange={set('unitNumber')} autoComplete="off" />
        <TextField {...field('projectName')} label="Project or society" optional onChange={set('projectName')} autoComplete="off" />
        <TextField {...field('locality')} label="Locality" optional onChange={set('locality')} autoComplete="off" />
        <TextField {...field('landmark')} label="Landmark" optional onChange={set('landmark')} autoComplete="off" />
        <TextField {...field('city')} label="City" onChange={set('city')} autoComplete="off" />
        <TextField {...field('state')} label="State" onChange={set('state')} autoComplete="off" />
        <TextField {...field('pinCode')} label="PIN code" inputMode="numeric" maxLength={6} onChange={set('pinCode', (value) => value.replace(/\D/g, ''))} autoComplete="off" />
        <SelectField
          {...field('propertyType')}
          label="Property type"
          onChange={set('propertyType')}
          placeholder="Choose a type"
          options={B2C_PROPERTY_TYPES.map((type) => ({ value: type, label: B2C_PROPERTY_TYPE_LABELS[type] }))}
        />
        <TextField {...field('sizeSqft')} label="Size in sq ft" inputMode="numeric" onChange={set('sizeSqft', (value) => value.replace(/\D/g, ''))} autoComplete="off" />
      </Section>

      <Section title="Inspection">
        <TextField {...field('inspectionDate')} label="Inspection date" type="date" min={booking ? undefined : todayIso(timezone)} onChange={set('inspectionDate')} />
        <TextField {...field('inspectionTime')} label="Time" type="time" onChange={set('inspectionTime')} />
        {isSuperAdmin && (
          <SelectField
            {...field('assignedAdminId')}
            label="Managed by"
            optional
            onChange={set('assignedAdminId')}
            placeholder="Super Admins only"
            options={(admins.data ?? []).map((admin) => ({ value: admin.id, label: admin.name }))}
            disabled={admins.isPending}
            hint="The Admin who can see this booking and assign its engineer."
            className="sm:col-span-2"
          />
        )}
      </Section>

      <DialogActions>
        <Button variant="secondary" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" loading={pending}>
          {booking ? 'Save booking' : 'Create booking'}
        </Button>
      </DialogActions>
    </form>
  );
}
