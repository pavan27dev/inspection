import { changePasswordSchema, PASSWORD_MIN_LENGTH } from '@hi/contracts';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BrandMark } from '@/components/brand-mark';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/feedback';
import { PasswordField } from '@/components/ui/password-field';
import { toast } from '@/components/ui/toast';
import { changePasswordRequest, toApiError } from '@/lib/api-client';
import { APP_NAME } from '@/lib/utils';
import { areaPathFor, useAuth, useCurrentUser } from './auth-context';

type Errors = Partial<Record<'currentPassword' | 'newPassword' | 'confirm', string>>;

/**
 * Where a user sets their own password. Someone on a temporary password is sent here
 * straight after signing in and cannot open anything else until it is done.
 */
export function ChangePasswordPage() {
  const user = useCurrentUser();
  const { signOut, markPasswordChanged } = useAuth();
  const navigate = useNavigate();
  const id = useId();
  const forced = user.mustChangePassword;

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    document.title = `${forced ? 'Set your password' : 'Change password'} | ${APP_NAME}`;
  }, [forced]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const parsed = changePasswordSchema.safeParse({ currentPassword, newPassword });
    const nextErrors: Errors = {};
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === 'currentPassword' || field === 'newPassword') nextErrors[field] ??= issue.message;
      }
    }
    if (!nextErrors.newPassword && newPassword !== confirm) nextErrors.confirm = 'The two passwords do not match';
    setErrors(nextErrors);
    if (!parsed.success || Object.keys(nextErrors).length > 0) return;

    setSubmitting(true);
    try {
      await changePasswordRequest(parsed.data.currentPassword, parsed.data.newPassword);
      markPasswordChanged();
      toast.success('Password changed');
      navigate(areaPathFor(user.role), { replace: true });
    } catch (caught) {
      const error = toApiError(caught);
      const serverFieldErrors: Errors = {};
      for (const detail of error.details) {
        if (detail.path === 'currentPassword' || detail.path === 'newPassword') serverFieldErrors[detail.path] ??= detail.message;
      }
      setErrors(serverFieldErrors);
      setFormError(Object.keys(serverFieldErrors).length > 0 ? null : error.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-sm">
        <BrandMark />

        <div className="mt-6 rounded-card border border-line bg-surface p-6 sm:p-7">
          <h1 className="text-xl font-semibold text-ink">{forced ? 'Set your own password' : 'Change password'}</h1>
          <p className="mt-1 text-sm text-muted">
            {forced
              ? `Welcome, ${user.name}. Replace the temporary password you were given before you continue.`
              : 'Your other devices are signed out when the password changes.'}
          </p>

          <form className="mt-6 space-y-4" onSubmit={handleSubmit} noValidate>
            {formError && <ErrorNotice title="Your password was not changed" message={formError} />}

            <PasswordField
              id={`${id}-current`}
              label={forced ? 'Temporary password' : 'Current password'}
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              error={errors.currentPassword}
              autoComplete="current-password"
              autoFocus
            />
            <PasswordField
              id={`${id}-new`}
              label="New password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              error={errors.newPassword}
              hint={`At least ${PASSWORD_MIN_LENGTH} characters. A few unrelated words work well.`}
              autoComplete="new-password"
            />
            <PasswordField
              id={`${id}-confirm`}
              label="Confirm new password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              error={errors.confirm}
              autoComplete="new-password"
            />

            <Button type="submit" className="w-full" loading={submitting}>
              {submitting ? 'Saving' : forced ? 'Set password and continue' : 'Change password'}
            </Button>
          </form>
        </div>

        <p className="mt-4 text-center text-sm text-muted">
          {forced ? (
            <button type="button" onClick={() => void signOut()} className="rounded font-medium text-brand-strong hover:underline">
              Sign out instead
            </button>
          ) : (
            <Link to={areaPathFor(user.role)} className="rounded font-medium text-brand-strong hover:underline">
              Back without changing
            </Link>
          )}
        </p>
      </div>
    </main>
  );
}
