import type { ManagedUser } from '@hi/contracts';
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { DialogActions } from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast';

// No 0/O, 1/l/I: the password is often read out or retyped from a message.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

/** A random temporary password in three groups of four, for example "Kf7m-Rq2x-Hd9p". */
export function generateTemporaryPassword(): string {
  const characters: string[] = [];
  // Rejection sampling: discard bytes that would favour the start of the alphabet.
  const limit = 256 - (256 % ALPHABET.length);
  while (characters.length < 12) {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    for (const byte of bytes) {
      if (byte < limit && characters.length < 12) characters.push(ALPHABET[byte % ALPHABET.length] as string);
    }
  }
  return [characters.slice(0, 4), characters.slice(4, 8), characters.slice(8, 12)].map((group) => group.join('')).join('-');
}

interface CredentialsHandoverProps {
  user: Pick<ManagedUser, 'name' | 'email' | 'phone'>;
  password: string;
  onDone: () => void;
}

/**
 * Shown once, straight after an account is created or its password is reset.
 * The temporary password is not stored anywhere readable, so this is the only chance to copy it.
 */
export function CredentialsHandover({ user, password, onDone }: CredentialsHandoverProps) {
  const [copied, setCopied] = useState(false);

  const details = [
    `Sign-in for ${user.name}`,
    `Email: ${user.email}`,
    ...(user.phone ? [`Mobile: ${user.phone}`] : []),
    `Temporary password: ${password}`,
    'You will be asked to set your own password the first time you sign in.',
  ].join('\n');

  async function copy() {
    try {
      await navigator.clipboard.writeText(details);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error('Could not copy. Select the details and copy them by hand.');
    }
  }

  return (
    <div>
      <dl className="divide-y divide-line rounded-lg border border-line bg-sunken text-sm">
        <div className="flex justify-between gap-4 px-4 py-2.5">
          <dt className="text-muted">Email</dt>
          <dd className="min-w-0 truncate text-ink">{user.email}</dd>
        </div>
        {user.phone && (
          <div className="flex justify-between gap-4 px-4 py-2.5">
            <dt className="text-muted">Mobile</dt>
            <dd className="tabular text-ink">{user.phone}</dd>
          </div>
        )}
        <div className="flex justify-between gap-4 px-4 py-2.5">
          <dt className="text-muted">Temporary password</dt>
          <dd className="font-mono text-ink select-all">{password}</dd>
        </div>
      </dl>
      <p className="mt-3 text-sm text-ink-soft">
        Send these to {user.name} now. The password is not shown again, and they must replace it with their own the
        first time they sign in.
      </p>
      <DialogActions>
        <Button variant="secondary" onClick={() => void copy()}>
          {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
          {copied ? 'Copied' : 'Copy sign-in details'}
        </Button>
        <Button onClick={onDone}>Done</Button>
      </DialogActions>
    </div>
  );
}
