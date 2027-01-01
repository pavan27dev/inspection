import { Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { Input } from './input';

interface SearchInputProps {
  /** The value currently applied to the list. */
  value: string;
  /** Called a short pause after typing stops. */
  onSearch: (value: string) => void;
  placeholder: string;
  label: string;
  className?: string;
}

/** A search box that applies itself as you type, after a short pause. */
export function SearchInput({ value, onSearch, placeholder, label, className }: SearchInputProps) {
  const [text, setText] = useState(value);

  // Follow the applied value when it changes from outside (back button, cleared filters).
  useEffect(() => setText(value), [value]);

  useEffect(() => {
    const trimmed = text.trim();
    if (trimmed === value) return;
    const timer = setTimeout(() => onSearch(trimmed), 300);
    return () => clearTimeout(timer);
  }, [text, value, onSearch]);

  return (
    <div className={cn('relative w-full', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
      <Input
        type="search"
        className="h-10 pr-9 pl-9"
        placeholder={placeholder}
        aria-label={label}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {text && (
        <button
          type="button"
          onClick={() => setText('')}
          className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-muted hover:text-ink"
          aria-label="Clear search"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
