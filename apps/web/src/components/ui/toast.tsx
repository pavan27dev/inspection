import { CircleAlert, CircleCheck, X } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { cn } from '@/lib/utils';

type ToastTone = 'success' | 'error';

interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
}

const DISMISS_AFTER_MS = 5000;

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function dismiss(id: number): void {
  items = items.filter((item) => item.id !== id);
  emit();
}

function show(tone: ToastTone, message: string): void {
  const id = nextId++;
  items = [...items.slice(-2), { id, tone, message }];
  emit();
  setTimeout(() => dismiss(id), DISMISS_AFTER_MS);
}

/** Short confirmations and failures that do not belong to one place on the page. */
export const toast = {
  success: (message: string) => show('success', message),
  error: (message: string) => show('error', message),
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function Toaster() {
  const current = useSyncExternalStore(subscribe, () => items);

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 p-4 sm:items-end"
      aria-live="polite"
    >
      {current.map((item) => (
        <div
          key={item.id}
          role={item.tone === 'error' ? 'alert' : 'status'}
          className={cn(
            'pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-lg border bg-surface px-4 py-3 text-sm shadow-lg',
            item.tone === 'error' ? 'border-danger/40' : 'border-line-strong',
          )}
        >
          {item.tone === 'error' ? (
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger-strong" aria-hidden="true" />
          ) : (
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-leaf-strong" aria-hidden="true" />
          )}
          <p className="min-w-0 flex-1 text-ink">{item.message}</p>
          <button
            type="button"
            onClick={() => dismiss(item.id)}
            className="-m-1 rounded p-1 text-muted hover:text-ink"
            aria-label="Dismiss"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
