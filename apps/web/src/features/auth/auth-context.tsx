import { useQueryClient } from '@tanstack/react-query';
import type { AuthUser, RoleKey } from '@hi/contracts';
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  loginRequest,
  logoutRequest,
  refreshSession,
  setAccessToken,
  setSessionEndedHandler,
} from '@/lib/api-client';
import { forgetOfflineUser, isNetworkError, rememberedOfflineUser, setOfflineUser, syncOutbox } from '@/lib/offline/outbox';
import { clearResume, setResumeUser } from '@/lib/resume';

type AuthState =
  | { status: 'loading'; user: null }
  | { status: 'signedOut'; user: null }
  | { status: 'signedIn'; user: AuthUser };

interface AuthContextValue {
  state: AuthState;
  signIn: (identifier: string, password: string) => Promise<AuthUser>;
  signOut: () => Promise<void>;
  /** Call after the user has replaced a temporary password, so the rest of the app opens. */
  markPasswordChanged: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const CHANGE_PASSWORD_PATH = '/account/password';

/** Where each role's own area lives. */
export function areaPathFor(role: RoleKey): string {
  if (role === 'SUPER_ADMIN') return '/super-admin';
  return role === 'ADMIN' ? '/admin' : '/engineer';
}

/** Where a user lands after signing in. Someone on a temporary password goes to set their own first. */
export function homePathFor(user: AuthUser): string {
  return user.mustChangePassword ? CHANGE_PASSWORD_PATH : areaPathFor(user.role);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: 'loading', user: null });

  // On first load, the refresh cookie (if any) restores the session without asking for the password.
  useEffect(() => {
    let cancelled = false;
    refreshSession()
      .then((session) => {
        if (cancelled) return;
        setOfflineUser(session.user);
        setResumeUser(session.user.id);
        setState({ status: 'signedIn', user: session.user });
        void syncOutbox();
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        // No connection is not the same as no session: an engineer who signed in on this phone
        // earlier can keep working from what the phone saved. The server still checks the
        // session on the first request that reaches it.
        const remembered = isNetworkError(error) ? rememberedOfflineUser() : null;
        if (remembered) {
          setOfflineUser(remembered);
          setState({ status: 'signedIn', user: remembered });
        } else {
          setState({ status: 'signedOut', user: null });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // When the server ends the session (expired, signed out elsewhere, account deactivated).
  useEffect(() => {
    setSessionEndedHandler(() => {
      queryClient.clear();
      void forgetOfflineUser();
      setState({ status: 'signedOut', user: null });
    });
    return () => setSessionEndedHandler(null);
  }, [queryClient]);

  const signIn = useCallback(
    async (identifier: string, password: string) => {
      const session = await loginRequest(identifier, password);
      queryClient.clear();
      setOfflineUser(session.user);
      setResumeUser(session.user.id);
      setState({ status: 'signedIn', user: session.user });
      void syncOutbox();
      return session.user;
    },
    [queryClient],
  );

  const signOut = useCallback(async () => {
    try {
      await logoutRequest();
    } finally {
      // Even if the request fails, nothing from this user stays in memory.
      setAccessToken(null);
      queryClient.clear();
      clearResume();
      await forgetOfflineUser();
      setState({ status: 'signedOut', user: null });
    }
  }, [queryClient]);

  const markPasswordChanged = useCallback(() => {
    setState((current) =>
      current.status === 'signedIn' ? { status: 'signedIn', user: { ...current.user, mustChangePassword: false } } : current,
    );
  }, []);

  const value = useMemo(
    () => ({ state, signIn, signOut, markPasswordChanged }),
    [state, signIn, signOut, markPasswordChanged],
  );
  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const context = use(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}

/** The signed-in user. Only call inside routes protected by <RequireRole>. */
export function useCurrentUser(): AuthUser {
  const { state } = useAuth();
  if (state.status !== 'signedIn') throw new Error('No signed-in user');
  return state.user;
}
