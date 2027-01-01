import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { APP_NAME } from '@/lib/utils';
import type { NavItem } from './nav-items';

/**
 * Stands in for a screen whose module has not been built. It states plainly what is missing,
 * so no menu item leads to a blank or broken page.
 */
export function ModulePendingPage({ item }: { item: NavItem }) {
  useEffect(() => {
    document.title = `${item.label} | ${APP_NAME}`;
  }, [item.label]);

  if (!item.pending) return null;

  return (
    <div>
      <h1 className="text-2xl font-semibold text-ink">{item.label}</h1>

      <div className="mt-6 max-w-2xl rounded-card border border-line bg-surface p-6">
        <span className="flex size-10 items-center justify-center rounded-full bg-idle-tint text-muted">
          <item.icon className="size-5" aria-hidden="true" />
        </span>
        <h2 className="mt-4 text-base font-semibold text-ink">This screen is not built yet</h2>
        <p className="mt-2 text-sm text-ink-soft">{item.pending.summary}</p>
        <p className="mt-2 text-sm text-muted">It is delivered with the {item.pending.module} module.</p>
        <Link
          to="/super-admin"
          className="mt-5 inline-flex h-9 items-center rounded-lg border border-line-strong px-3 text-sm font-medium text-ink hover:bg-sunken"
        >
          Back to Home
        </Link>
      </div>
    </div>
  );
}
