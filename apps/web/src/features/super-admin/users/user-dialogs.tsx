import {
  createUserSchema,
  PASSWORD_MIN_LENGTH,
  resetUserPasswordSchema,
  userProfileSchema,
  type ManagedUser,
} from '@hi/contracts';
import { useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { ErrorNotice } from '@/components/ui/feedback';
import { FieldError, Input, Label } from '@/components/ui/input';
import { PasswordField } from '@/components/ui/password-field';
import { toast } from '@/components/ui/toast';
import type { ApiError } from '@/lib/api-client';
import { CredentialsHandover, generateTemporaryPassword } from './temporary-password';
import {
  useCreateUser,
  useResetUserPassword,
  useSetUserStatus,
  useUpdateUser,
  type UserKind,
} from './users-api';

type FieldErrors = Record<string, string>;

/** First message per field from a failed schema check. */
function schemaErrors(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of issues) {
    const field = String(issue.path[0] ?? 'form');
    errors[field] ??= issue.message;
  }
  return errors;
}

/** Splits a server error into per-field messages and, if none apply, one message for the whole form. */
function serverErrors(error: ApiError, fields: string[]): { fieldErrors: FieldErrors; formError: string | null } {
  const fieldErrors: FieldErrors = {};
  for (const detail of error.details) {
    if (fields.includes(detail.path)) fieldErrors[detail.path] ??= detail.message;
  }
  return { fieldErrors, formError: Object.keys(fieldErrors).length > 0 ? null : error.message };
}

interface TextFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  type?: 'text' | 'email' | 'tel';
  autoComplete?: string;
  inputMode?: 'text' | 'email' | 'tel';
  hint?: string;
  autoFocus?: boolean;
}

function TextField({ id, label, value, onChange, error, hint, type = 'text', ...props }: TextFieldProps) {
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type={type}
        className="mt-1.5"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        {...props}
      />
      <FieldError id={`${id}-error`} message={error} />
      {!error && hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

const GenerateButton = ({ onClick }: { onClick: () => void }) => (
  <button type="button" onClick={onClick} className="rounded text-sm font-medium text-brand-strong hover:underline">
    Generate
  </button>
);

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

interface CreateUserDialogProps {
  kind: UserKind;
  /** "Admin" or "engineer": how the account is named in sentences. */
  noun: string;
  open: boolean;
  onClose: () => void;
}

export function CreateUserDialog({ kind, noun, open, onClose }: CreateUserDialogProps) {
  const [created, setCreated] = useState<{ user: ManagedUser; password: string } | null>(null);
  const create = useCreateUser(kind);

  function close() {
    setCreated(null);
    create.reset();
    onClose();
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      dismissible={!create.isPending}
      title={created ? `${created.user.name} can now sign in` : `Add ${noun === 'Admin' ? 'an Admin' : 'an engineer'}`}
      description={
        created ? undefined : 'They sign in with the email or mobile number below and a temporary password you set.'
      }
    >
      {created ? (
        <CredentialsHandover user={created.user} password={created.password} onDone={close} />
      ) : (
        <CreateUserForm
          pending={create.isPending}
          onCancel={close}
          onSubmit={async (input) => {
            const user = await create.mutateAsync(input);
            setCreated({ user, password: input.password });
          }}
        />
      )}
    </Dialog>
  );
}

interface CreateUserFormProps {
  pending: boolean;
  onCancel: () => void;
  onSubmit: (input: { name: string; email: string; phone: string; password: string }) => Promise<void>;
}

function CreateUserForm({ pending, onCancel, onSubmit }: CreateUserFormProps) {
  const id = useId();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  function generate() {
    const generated = generateTemporaryPassword();
    setPassword(generated);
    setConfirm(generated);
    setShowPasswords(true);
    setErrors((current) => ({ ...current, password: '', confirm: '' }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const parsed = createUserSchema.safeParse({ name, email, phone, password });
    const nextErrors = parsed.success ? {} : schemaErrors(parsed.error.issues);
    if (!nextErrors.password && password !== confirm) nextErrors.confirm = 'The two passwords do not match';
    setErrors(nextErrors);
    if (!parsed.success || Object.values(nextErrors).some(Boolean)) return;

    try {
      await onSubmit(parsed.data);
    } catch (error) {
      const mapped = serverErrors(error as ApiError, ['name', 'email', 'phone', 'password']);
      setErrors(mapped.fieldErrors);
      setFormError(mapped.formError);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {formError && <ErrorNotice title="The account was not created" message={formError} />}
      <TextField id={`${id}-name`} label="Full name" value={name} onChange={setName} error={errors.name} autoComplete="off" autoFocus />
      <TextField
        id={`${id}-email`}
        label="Email address"
        type="email"
        inputMode="email"
        value={email}
        onChange={setEmail}
        error={errors.email}
        autoComplete="off"
      />
      <TextField
        id={`${id}-phone`}
        label="Mobile number"
        type="tel"
        inputMode="tel"
        value={phone}
        onChange={setPhone}
        error={errors.phone}
        hint="A 10-digit number is saved with the +91 country code."
        autoComplete="off"
      />
      <PasswordField
        id={`${id}-password`}
        label="Temporary password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={errors.password || undefined}
        hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
        labelAction={<GenerateButton onClick={generate} />}
        shown={showPasswords}
        onShownChange={setShowPasswords}
        autoComplete="new-password"
      />
      <PasswordField
        id={`${id}-confirm`}
        label="Confirm password"
        value={confirm}
        onChange={(event) => setConfirm(event.target.value)}
        error={errors.confirm || undefined}
        shown={showPasswords}
        onShownChange={setShowPasswords}
        autoComplete="new-password"
      />
      <DialogActions>
        <Button variant="secondary" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" loading={pending}>
          {pending ? 'Creating account' : 'Create account'}
        </Button>
      </DialogActions>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Edit
// ---------------------------------------------------------------------------

interface UserActionDialogProps {
  kind: UserKind;
  user: ManagedUser | null;
  onClose: () => void;
}

export function EditUserDialog({ kind, user, onClose }: UserActionDialogProps) {
  const update = useUpdateUser(kind);

  function close() {
    update.reset();
    onClose();
  }

  return (
    <Dialog open={Boolean(user)} onClose={close} dismissible={!update.isPending} title={user ? `Edit ${user.name}` : 'Edit'}>
      {user && (
        <EditUserForm
          user={user}
          pending={update.isPending}
          onCancel={close}
          onSubmit={async (input) => {
            const saved = await update.mutateAsync({ id: user.id, input });
            toast.success(`Saved changes to ${saved.name}`);
            close();
          }}
        />
      )}
    </Dialog>
  );
}

interface EditUserFormProps {
  user: ManagedUser;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (input: { name: string; email: string; phone: string }) => Promise<void>;
}

function EditUserForm({ user, pending, onCancel, onSubmit }: EditUserFormProps) {
  const id = useId();
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [phone, setPhone] = useState(user.phone ?? '');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const parsed = userProfileSchema.safeParse({ name, email, phone });
    if (!parsed.success) {
      setErrors(schemaErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    try {
      await onSubmit(parsed.data);
    } catch (error) {
      const mapped = serverErrors(error as ApiError, ['name', 'email', 'phone']);
      setErrors(mapped.fieldErrors);
      setFormError(mapped.formError);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {formError && <ErrorNotice title="The changes were not saved" message={formError} />}
      <TextField id={`${id}-name`} label="Full name" value={name} onChange={setName} error={errors.name} autoComplete="off" autoFocus />
      <TextField
        id={`${id}-email`}
        label="Email address"
        type="email"
        inputMode="email"
        value={email}
        onChange={setEmail}
        error={errors.email}
        hint="Changing this changes what they sign in with."
        autoComplete="off"
      />
      <TextField
        id={`${id}-phone`}
        label="Mobile number"
        type="tel"
        inputMode="tel"
        value={phone}
        onChange={setPhone}
        error={errors.phone}
        autoComplete="off"
      />
      <DialogActions>
        <Button variant="secondary" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" loading={pending}>
          {pending ? 'Saving' : 'Save changes'}
        </Button>
      </DialogActions>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Reset password
// ---------------------------------------------------------------------------

export function ResetPasswordDialog({ kind, user, onClose }: UserActionDialogProps) {
  const reset = useResetUserPassword(kind);
  const id = useId();
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  function close() {
    setPassword('');
    setShown(false);
    setError(null);
    setFormError(null);
    setDone(null);
    reset.reset();
    onClose();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    setFormError(null);
    const parsed = resetUserPasswordSchema.safeParse({ password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter a password');
      return;
    }
    setError(null);
    try {
      await reset.mutateAsync({ id: user.id, password: parsed.data.password });
      setDone(parsed.data.password);
    } catch (caught) {
      const mapped = serverErrors(caught as ApiError, ['password']);
      setError(mapped.fieldErrors.password ?? null);
      setFormError(mapped.formError);
    }
  }

  return (
    <Dialog
      open={Boolean(user)}
      onClose={close}
      dismissible={!reset.isPending}
      title={user ? (done ? `New password set for ${user.name}` : `Reset password for ${user.name}`) : 'Reset password'}
      description={
        done ? undefined : 'They are signed out on every device and must set their own password at the next sign-in.'
      }
    >
      {user && done ? (
        <CredentialsHandover user={user} password={done} onDone={close} />
      ) : (
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {formError && <ErrorNotice title="The password was not reset" message={formError} />}
          <PasswordField
            id={`${id}-password`}
            label="New temporary password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            error={error ?? undefined}
            hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
            labelAction={
              <GenerateButton
                onClick={() => {
                  setPassword(generateTemporaryPassword());
                  setShown(true);
                  setError(null);
                }}
              />
            }
            shown={shown}
            onShownChange={setShown}
            autoComplete="new-password"
            autoFocus
          />
          <DialogActions>
            <Button variant="secondary" onClick={close} disabled={reset.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={reset.isPending}>
              {reset.isPending ? 'Resetting' : 'Reset password'}
            </Button>
          </DialogActions>
        </form>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Deactivate
// ---------------------------------------------------------------------------

export function DeactivateUserDialog({ kind, user, onClose }: UserActionDialogProps) {
  const setStatus = useSetUserStatus(kind);

  function close() {
    setStatus.reset();
    onClose();
  }

  async function confirm() {
    if (!user) return;
    try {
      await setStatus.mutateAsync({ id: user.id, status: 'DEACTIVATED' });
      toast.success(`Deactivated ${user.name}`);
      close();
    } catch {
      // The error is shown inside the dialog.
    }
  }

  return (
    <Dialog
      open={Boolean(user)}
      onClose={close}
      dismissible={!setStatus.isPending}
      title={user ? `Deactivate ${user.name}?` : 'Deactivate'}
    >
      <p className="text-sm text-ink-soft">
        They are signed out on every device straight away and cannot sign in until you activate the account again.
        Their records and history are kept.
      </p>
      {setStatus.error && (
        <ErrorNotice className="mt-4" title="The account was not deactivated" message={setStatus.error.message} />
      )}
      <DialogActions>
        <Button variant="secondary" onClick={close} disabled={setStatus.isPending}>
          Cancel
        </Button>
        <Button variant="danger" onClick={() => void confirm()} loading={setStatus.isPending}>
          {setStatus.isPending ? 'Deactivating' : 'Deactivate'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
