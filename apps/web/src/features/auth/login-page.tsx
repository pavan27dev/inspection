import { loginRequestSchema } from '@hi/contracts';
import { Eye, EyeOff } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { BrandMark } from '@/components/brand-mark';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/feedback';
import { FieldError, Input, Label } from '@/components/ui/input';
import { toApiError } from '@/lib/api-client';
import { APP_NAME } from '@/lib/utils';
import { areaPathFor, homePathFor, useAuth } from './auth-context';
import { FullPageLoader } from './route-guards';

type FieldErrors = Partial<Record<'identifier' | 'password', string>>;

export function LoginPage() {
  const { state, signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const formId = useId();
  const identifierRef = useRef<HTMLInputElement>(null);

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    document.title = `Sign in | ${APP_NAME}`;
  }, []);

  if (state.status === 'loading') return <FullPageLoader label="Checking your session" />;
  if (state.status === 'signedIn') return <Navigate to={homePathFor(state.user)} replace />;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const parsed = loginRequestSchema.safeParse({ identifier, password });
    if (!parsed.success) {
      const errors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if ((field === 'identifier' || field === 'password') && !errors[field]) errors[field] = issue.message;
      }
      setFieldErrors(errors);
      if (errors.identifier) identifierRef.current?.focus();
      return;
    }
    setFieldErrors({});

    setSubmitting(true);
    try {
      const user = await signIn(parsed.data.identifier, parsed.data.password);
      const from = (location.state as { from?: string } | null)?.from;
      const area = areaPathFor(user.role);
      // Return to the page they were on only if it belongs to their own area, and never past a temporary password.
      const destination = user.mustChangePassword || !from?.startsWith(area) ? homePathFor(user) : from;
      navigate(destination, { replace: true });
    } catch (error) {
      setFormError(toApiError(error).message);
      setPassword('');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-sm">
        <BrandMark />

        <div className="mt-6 rounded-card border border-line bg-surface p-6 sm:p-7">
          <h1 className="text-xl font-semibold text-ink">Sign in</h1>
          <p className="mt-1 text-sm text-muted">Use the email address or mobile number your administrator registered.</p>

          <form className="mt-6 space-y-4" onSubmit={handleSubmit} noValidate>
            {formError && <ErrorNotice title="Could not sign you in" message={formError} />}

            <div>
              <Label htmlFor={`${formId}-identifier`}>Email or mobile number</Label>
              <Input
                ref={identifierRef}
                id={`${formId}-identifier`}
                className="mt-1.5"
                type="text"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                invalid={Boolean(fieldErrors.identifier)}
                aria-describedby={fieldErrors.identifier ? `${formId}-identifier-error` : undefined}
              />
              <FieldError id={`${formId}-identifier-error`} message={fieldErrors.identifier} />
            </div>

            <div>
              <Label htmlFor={`${formId}-password`}>Password</Label>
              <div className="relative mt-1.5">
                <Input
                  id={`${formId}-password`}
                  className="pr-11"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  invalid={Boolean(fieldErrors.password)}
                  aria-describedby={fieldErrors.password ? `${formId}-password-error` : undefined}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((shown) => !shown)}
                  className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-muted hover:text-ink"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                >
                  {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                </button>
              </div>
              <FieldError id={`${formId}-password-error`} message={fieldErrors.password} />
            </div>

            <Button type="submit" className="w-full" loading={submitting}>
              {submitting ? 'Signing in' : 'Sign in'}
            </Button>
          </form>
        </div>

        <p className="mt-4 text-center text-sm text-muted">Forgot your password? Ask your administrator to reset it.</p>
      </div>
    </main>
  );
}
