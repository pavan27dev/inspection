import type { DashboardQuery, DashboardRangeKey } from '@hi/contracts';

export interface ResolvedRange {
  key: DashboardRangeKey;
  /** Inclusive start. Null for "all". */
  from: Date | null;
  /** Exclusive end. Null for "all". */
  to: Date | null;
}

interface CalendarDate {
  year: number;
  month: number; // 1-12
  day: number;
}

const DAY_MS = 86_400_000;

/** Offset of `timezone` from UTC at `instant`, in milliseconds (positive east of Greenwich). */
function timezoneOffsetMs(instant: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  const wallClockAsUtc = Date.UTC(
    read('year'),
    read('month') - 1,
    read('day'),
    read('hour'),
    read('minute'),
    read('second'),
  );
  return wallClockAsUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The calendar date it is in `timezone` at `instant`. */
export function calendarDateIn(instant: Date, timezone: string): CalendarDate {
  const shifted = new Date(instant.getTime() + timezoneOffsetMs(instant, timezone));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

/** The instant at which the given calendar date starts (00:00) in `timezone`. */
export function startOfDayIn(date: CalendarDate, timezone: string): Date {
  const midnightAsUtc = Date.UTC(date.year, date.month - 1, date.day);
  // Two passes so the offset is the one in force at local midnight, not at UTC midnight (DST zones).
  let instant = new Date(midnightAsUtc - timezoneOffsetMs(new Date(midnightAsUtc), timezone));
  instant = new Date(midnightAsUtc - timezoneOffsetMs(instant, timezone));
  return instant;
}

export function addDays(date: CalendarDate, days: number): CalendarDate {
  const moved = new Date(Date.UTC(date.year, date.month - 1, date.day) + days * DAY_MS);
  return { year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1, day: moved.getUTCDate() };
}

export function parseIsoDate(value: string): CalendarDate {
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new RangeError(`"${value}" is not a real calendar date`);
  }
  return { year, month, day };
}

/**
 * Converts the dashboard filter into a half-open [from, to) window in the business timezone.
 * Weeks start on Monday.
 */
export function resolveRange(query: DashboardQuery, now: Date, timezone: string): ResolvedRange {
  const today = calendarDateIn(now, timezone);

  switch (query.range) {
    case 'all':
      return { key: 'all', from: null, to: null };

    case 'today':
      return {
        key: 'today',
        from: startOfDayIn(today, timezone),
        to: startOfDayIn(addDays(today, 1), timezone),
      };

    case 'week': {
      const weekday = new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay(); // 0 = Sunday
      const monday = addDays(today, -((weekday + 6) % 7));
      return {
        key: 'week',
        from: startOfDayIn(monday, timezone),
        to: startOfDayIn(addDays(monday, 7), timezone),
      };
    }

    case 'month': {
      const first: CalendarDate = { year: today.year, month: today.month, day: 1 };
      const nextFirst: CalendarDate =
        today.month === 12
          ? { year: today.year + 1, month: 1, day: 1 }
          : { year: today.year, month: today.month + 1, day: 1 };
      return { key: 'month', from: startOfDayIn(first, timezone), to: startOfDayIn(nextFirst, timezone) };
    }

    case 'custom': {
      // The schema guarantees both dates are present and ordered.
      const from = parseIsoDate(query.from as string);
      const to = parseIsoDate(query.to as string);
      return {
        key: 'custom',
        from: startOfDayIn(from, timezone),
        to: startOfDayIn(addDays(to, 1), timezone),
      };
    }
  }
}

/** The first day of the month `monthsBack` months before the month containing `now`, as YYYY-MM-01. */
export function monthStartIso(now: Date, timezone: string, monthsBack: number): string {
  const today = calendarDateIn(now, timezone);
  const index = today.year * 12 + (today.month - 1) - monthsBack;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

/** The instant at which the wall clock in `timezone` reads `isoDate` `time` (HH:mm). */
export function zonedTimeToInstant(isoDate: string, time: string, timezone: string): Date {
  const date = parseIsoDate(isoDate);
  const [hour, minute] = time.split(':').map(Number) as [number, number];
  const wallClockAsUtc = Date.UTC(date.year, date.month - 1, date.day, hour, minute);
  // Two passes so the offset is the one in force at that local time (DST zones).
  let instant = new Date(wallClockAsUtc - timezoneOffsetMs(new Date(wallClockAsUtc), timezone));
  instant = new Date(wallClockAsUtc - timezoneOffsetMs(instant, timezone));
  return instant;
}

/** Today's date in `timezone` as YYYY-MM-DD. */
export function todayIsoIn(now: Date, timezone: string): string {
  const today = calendarDateIn(now, timezone);
  return `${today.year}-${String(today.month).padStart(2, '0')}-${String(today.day).padStart(2, '0')}`;
}
