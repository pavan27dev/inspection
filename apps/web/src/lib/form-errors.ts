import type { ApiError } from './api-client';

/** Messages keyed by field path, for example "name" or "towers.0.floors". */
export type FieldErrors = Record<string, string>;

/** First message per field from a failed schema check. */
export function issueErrors(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of issues) {
    const field = issue.path.length > 0 ? issue.path.map(String).join('.') : 'form';
    errors[field] ??= issue.message;
  }
  return errors;
}

/**
 * Splits a server error into per-field messages for the fields this form shows and,
 * if none of them apply, one message for the whole form.
 */
export function apiErrors(
  error: ApiError,
  isField: (path: string) => boolean,
): { fieldErrors: FieldErrors; formError: string | null } {
  const fieldErrors: FieldErrors = {};
  for (const detail of error.details) {
    if (isField(detail.path)) fieldErrors[detail.path] ??= detail.message;
  }
  return { fieldErrors, formError: Object.keys(fieldErrors).length > 0 ? null : error.message };
}
