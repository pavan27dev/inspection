import type { RoleKey } from '@hi/contracts';
import { LoaderCircle } from 'lucide-react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { CHANGE_PASSWORD_PATH, homePathFor, useAuth } from './auth-context';

export function FullPageLoader({ label }: { label: string }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas" role="status">
      <LoaderCircle className="size-6 animate-spin text-brand" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </div>
  );
}

/**
 * Keeps a set of routes to the listed roles. This only decides what the browser shows:
 * the API checks the role again on every request.
 */
export function RequireRole({ roles }: { roles: RoleKey[] }) {
  const { state } = useAuth();
  const location = useLocation();

  if (state.status === 'loading') return <FullPageLoader label="Checking your session" />;
  if (state.status === 'signedOut') {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }
  // A temporary password opens nothing but the page for replacing it.
  if (state.user.mustChangePassword) return <Navigate to={CHANGE_PASSWORD_PATH} replace />;
  if (!roles.includes(state.user.role)) return <Navigate to={homePathFor(state.user)} replace />;
  return <Outlet />;
}

/** For pages every signed-in user may open, whatever their role. */
export function RequireSignedIn() {
  const { state } = useAuth();
  const location = useLocation();

  if (state.status === 'loading') return <FullPageLoader label="Checking your session" />;
  if (state.status === 'signedOut') {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }
  return <Outlet />;
}

/** Sends "/" to the right home for whoever is signed in. */
export function HomeRedirect() {
  const { state } = useAuth();
  if (state.status === 'loading') return <FullPageLoader label="Checking your session" />;
  if (state.status === 'signedOut') return <Navigate to="/login" replace />;
  return <Navigate to={homePathFor(state.user)} replace />;
}
