const numberFormat = new Intl.NumberFormat('en-IN');

export function formatNumber(value: number): string {
  return numberFormat.format(value);
}

export function formatPercent(part: number, whole: number): string {
  if (whole <= 0) return '0%';
  const percent = (part / whole) * 100;
  // Small non-zero shares are shown as "<1%" rather than rounding to nothing.
  if (percent > 0 && percent < 1) return '<1%';
  return `${Math.round(percent)}%`;
}

export function formatRating(value: number | null): string {
  return value === null ? 'Not rated' : value.toFixed(1);
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${timezone}|${JSON.stringify(options)}`;
  let cached = formatterCache.get(key);
  if (!cached) {
    cached = new Intl.DateTimeFormat('en-IN', { timeZone: timezone, ...options });
    formatterCache.set(key, cached);
  }
  return cached;
}

/** "16 Dec 2026" in the business timezone, whatever the viewer's own timezone is. */
export function formatDate(iso: string | null, timezone: string): string {
  if (!iso) return 'Not scheduled';
  return formatter(timezone, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
}

/** "16 Dec 2026, 10:00 am" in the business timezone. */
export function formatDateTime(iso: string | null, timezone: string): string {
  if (!iso) return 'Not scheduled';
  return formatter(timezone, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12" becomes "Dec" (or "Dec 2026" when `withYear`). */
export function formatMonth(yearMonth: string, withYear = false): string {
  const [year, month] = yearMonth.split('-');
  const name = MONTHS[Number(month) - 1] ?? yearMonth;
  return withYear ? `${name} ${year}` : name;
}

/** Today's date as YYYY-MM-DD in the given timezone, for date inputs. */
export function todayIso(timezone: string): string {
  const parts = formatter(timezone, { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  return `${read('year')}-${read('month')}-${read('day')}`;
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? '';
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase();
}
