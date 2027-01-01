import { useQueryClient } from '@tanstack/react-query';
import { CloudOff, RefreshCw, TriangleAlert } from 'lucide-react';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { discardOutbox, setSyncedHandler, syncOutbox, useOfflineState } from '@/lib/offline/outbox';

/**
 * Tells an engineer when the phone has no connection and how much is waiting to be sent.
 * Nothing is shown while everything is online and saved.
 */
export function OfflineBanner() {
  const queryClient = useQueryClient();
  const { online, pendingAnswers, pendingPhotos, syncing, lastError } = useOfflineState();

  // After waiting changes reach the server, reload what is on screen to show the calculated scores.
  useEffect(() => {
    setSyncedHandler(() => {
      void queryClient.invalidateQueries({ queryKey: ['inspections'] });
      toast.success('Everything saved on this phone has been sent');
    });
    return () => setSyncedHandler(null);
  }, [queryClient]);

  const waiting = [
    pendingAnswers > 0 ? `${pendingAnswers} ${pendingAnswers === 1 ? 'answer' : 'answers'}` : null,
    pendingPhotos > 0 ? `${pendingPhotos} ${pendingPhotos === 1 ? 'photo' : 'photos'}` : null,
  ].filter(Boolean);
  const pending = waiting.length > 0;
  if (online && !pending && !lastError) return null;

  if (lastError) {
    return (
      <div className="border-b border-danger/30 bg-danger-tint px-4 py-3 sm:px-6" role="alert">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex gap-2 text-sm text-danger-strong">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              <span className="font-medium">{waiting.join(' and ')} could not be sent.</span> {lastError}
            </span>
          </p>
          <div className="flex shrink-0 gap-2">
            <Button variant="secondary" size="sm" onClick={() => void syncOutbox()} loading={syncing}>
              Try again
            </Button>
            <Button variant="ghost" size="sm" className="text-danger-strong" onClick={() => void discardOutbox().then(() => queryClient.invalidateQueries({ queryKey: ['inspections'] }))}>
              Discard them
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="border-b border-amber/40 bg-amber-tint px-4 py-2.5 sm:px-6" role="status">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm text-amber-strong">
          {online ? <RefreshCw className="size-4 shrink-0" aria-hidden="true" /> : <CloudOff className="size-4 shrink-0" aria-hidden="true" />}
          <span>
            {online ? (
              <>{waiting.join(' and ')} waiting to be sent.</>
            ) : pending ? (
              <>
                <span className="font-medium">You are offline.</span> {waiting.join(' and ')} kept on this phone.
              </>
            ) : (
              <>
                <span className="font-medium">You are offline.</span> Answers are kept on this phone and sent when you are back online.
              </>
            )}
          </span>
        </p>
        {online && pending && (
          <Button variant="secondary" size="sm" className="shrink-0" onClick={() => void syncOutbox()} loading={syncing}>
            Send now
          </Button>
        )}
      </div>
    </div>
  );
}
