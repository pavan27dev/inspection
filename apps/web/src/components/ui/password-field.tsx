import { Eye, EyeOff } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { FieldError, Input, Label, type InputProps } from './input';

interface PasswordFieldProps extends Omit<InputProps, 'type' | 'invalid'> {
  id: string;
  label: string;
  error?: string;
  /** Shown under the field when there is no error. */
  hint?: string;
  /** Extra control placed beside the label, for example a "Generate" button. */
  labelAction?: ReactNode;
  /** Lets the parent show or hide several password fields together. */
  shown?: boolean;
  onShownChange?: (shown: boolean) => void;
}

/** A password input with a show/hide button, a label, and an error or hint line. */
export function PasswordField({
  id,
  label,
  error,
  hint,
  labelAction,
  shown,
  onShownChange,
  className,
  ...props
}: PasswordFieldProps) {
  const [localShown, setLocalShown] = useState(false);
  const visible = shown ?? localShown;
  const toggle = () => (onShownChange ? onShownChange(!visible) : setLocalShown(!visible));
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={id}>{label}</Label>
        {labelAction}
      </div>
      <div className="relative mt-1.5">
        <Input
          id={id}
          type={visible ? 'text' : 'password'}
          className="pr-11"
          invalid={Boolean(error)}
          aria-describedby={describedBy}
          autoCapitalize="none"
          spellCheck={false}
          {...props}
        />
        <button
          type="button"
          onClick={toggle}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-muted hover:text-ink"
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          aria-pressed={visible}
        >
          {visible ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
        </button>
      </div>
      <FieldError id={`${id}-error`} message={error} />
      {!error && hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}
