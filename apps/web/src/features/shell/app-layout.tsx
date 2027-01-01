import { KeyRound, LogOut, Menu, X } from 'lucide-react';
import { Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { BrandMark } from '@/components/brand-mark';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { initials } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CHANGE_PASSWORD_PATH, useAuth, useCurrentUser } from '../auth/auth-context';
import { useUnreadCount } from '../notifications/notifications-api';
import type { NavItem } from '../super-admin/nav-items';
import { OfflineBanner } from './offline-banner';

interface AreaProps {
  /** "/super-admin" or "/admin". */
  basePath: string;
  /** How the role is named under the user's name. */
  roleLabel: string;
  nav: NavItem[];
}

function NavigationLinks({ basePath, roleLabel, nav, onNavigate }: AreaProps & { onNavigate?: () => void }) {
  const unread = useUnreadCount();
  return (
    <nav aria-label={roleLabel} className="flex-1 overflow-y-auto px-3 py-2">
      <ul className="space-y-0.5">
        {nav.map((item) => (
          <li key={item.path}>
            <NavLink
              to={item.path === '' ? basePath : `${basePath}/${item.path}`}
              end={item.path === ''}
              onClick={onNavigate}
              className={({ isActive }) =>
                cn(
                  'flex h-10 items-center gap-3 rounded-lg px-3 text-sm transition-colors',
                  isActive ? 'bg-brand-tint font-medium text-brand-strong' : 'text-ink-soft hover:bg-idle-tint hover:text-ink',
                )
              }
            >
              <item.icon className="size-[18px] shrink-0" aria-hidden="true" />
              <span className="truncate">{item.label}</span>
              {item.badge === 'unread' && unread > 0 && (
                <span className="tabular ml-auto rounded-full bg-brand px-1.5 py-px text-[11px] leading-4 font-semibold text-white">
                  {unread > 99 ? '99+' : unread}
                  <span className="sr-only"> unread</span>
                </span>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function AccountPanel({ roleLabel }: { roleLabel: string }) {
  const user = useCurrentUser();
  const { signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    await signOut();
    toast.success('Signed out');
  }

  return (
    <div className="border-t border-line p-3">
      <div className="flex items-center gap-3 px-1.5 py-1.5">
        <span
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-leaf-tint text-xs font-semibold text-leaf-strong"
          aria-hidden="true"
        >
          {initials(user.name)}
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-ink">{user.name}</p>
          <p className="truncate text-xs text-muted">{roleLabel}</p>
        </div>
      </div>
      <Link
        to={CHANGE_PASSWORD_PATH}
        className="mt-1 flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium text-ink-soft hover:bg-idle-tint"
      >
        <KeyRound className="size-4" aria-hidden="true" />
        Change password
      </Link>
      <Button
        variant="ghost"
        size="sm"
        className="w-full justify-start px-3"
        loading={signingOut}
        onClick={() => void handleSignOut()}
      >
        {!signingOut && <LogOut className="size-4" aria-hidden="true" />}
        Sign out
      </Button>
    </div>
  );
}

/** The signed-in frame shared by the Super Admin and Admin areas: menu, account panel and page outlet. */
export function AppLayout(area: AreaProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();

  // Close the mobile menu after navigating, and on Escape.
  useEffect(() => setMenuOpen(false), [location.pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = '';
    };
  }, [menuOpen]);

  return (
    <div className="min-h-dvh bg-canvas">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:font-medium"
      >
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line bg-surface lg:flex">
        <div className="flex h-16 items-center px-5">
          <BrandMark />
        </div>
        <NavigationLinks {...area} />
        <AccountPanel roleLabel={area.roleLabel} />
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-surface px-4 lg:hidden">
        <BrandMark />
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setMenuOpen(true)}
          aria-label="Open menu"
          aria-expanded={menuOpen}
          aria-controls="mobile-menu"
        >
          <Menu className="size-5" aria-hidden="true" />
        </Button>
      </header>

      {/* Mobile menu */}
      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-ink/40"
            aria-label="Close menu"
            onClick={() => setMenuOpen(false)}
          />
          <div
            id="mobile-menu"
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-surface shadow-xl"
          >
            <div className="flex h-14 items-center justify-between px-4">
              <BrandMark />
              <Button variant="ghost" size="icon" onClick={() => setMenuOpen(false)} aria-label="Close menu" autoFocus>
                <X className="size-5" aria-hidden="true" />
              </Button>
            </div>
            <NavigationLinks {...area} onNavigate={() => setMenuOpen(false)} />
            <AccountPanel roleLabel={area.roleLabel} />
          </div>
        </div>
      )}

      <main id="main" className="lg:pl-60">
        {area.basePath === '/engineer' && <OfflineBanner />}
        <div className="mx-auto w-full max-w-[1360px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <Suspense fallback={<div className="min-h-[40vh]" role="status" aria-label="Loading" />}>
            <Outlet />
          </Suspense>
        </div>
      </main>
    </div>
  );
}
