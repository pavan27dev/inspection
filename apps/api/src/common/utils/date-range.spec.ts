import { calendarDateIn, monthStartIso, resolveRange, startOfDayIn } from './date-range.js';

const IST = 'Asia/Kolkata';

describe('resolveRange', () => {
  // Sunday 6 December 2026, 19:30 IST
  const now = new Date('2026-12-06T14:00:00.000Z');

  it('returns no bounds for "all"', () => {
    expect(resolveRange({ range: 'all' }, now, IST)).toEqual({ key: 'all', from: null, to: null });
  });

  it('uses the business-timezone day for "today"', () => {
    const range = resolveRange({ range: 'today' }, now, IST);
    expect(range.from?.toISOString()).toBe('2026-12-05T18:30:00.000Z'); // 6 Dec 00:00 IST
    expect(range.to?.toISOString()).toBe('2026-12-06T18:30:00.000Z');
  });

  it('rolls to the next local day before UTC does', () => {
    // 20:00 UTC on 6 Dec is already 01:30 on 7 Dec in India.
    const lateEvening = new Date('2026-12-06T20:00:00.000Z');
    const range = resolveRange({ range: 'today' }, lateEvening, IST);
    expect(range.from?.toISOString()).toBe('2026-12-06T18:30:00.000Z');
  });

  it('starts the week on Monday', () => {
    const range = resolveRange({ range: 'week' }, now, IST);
    expect(range.from?.toISOString()).toBe('2026-11-29T18:30:00.000Z'); // Mon 30 Nov 00:00 IST
    expect(range.to?.toISOString()).toBe('2026-12-06T18:30:00.000Z'); // Mon 7 Dec 00:00 IST
  });

  it('covers the whole calendar month and crosses the year end', () => {
    const range = resolveRange({ range: 'month' }, now, IST);
    expect(range.from?.toISOString()).toBe('2026-11-30T18:30:00.000Z'); // 1 Dec 00:00 IST
    expect(range.to?.toISOString()).toBe('2026-12-31T18:30:00.000Z'); // 1 Jan 00:00 IST
  });

  it('treats the custom end date as inclusive', () => {
    const range = resolveRange({ range: 'custom', from: '2026-11-01', to: '2026-11-30' }, now, IST);
    expect(range.from?.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(range.to?.toISOString()).toBe('2026-11-30T18:30:00.000Z');
  });

  it('rejects impossible dates', () => {
    expect(() => resolveRange({ range: 'custom', from: '2026-02-30', to: '2026-03-01' }, now, IST)).toThrow(RangeError);
  });
});

describe('timezone helpers', () => {
  it('handles a daylight-saving zone on the day the clocks change', () => {
    // US clocks go forward on 8 March 2026: midnight is still UTC-5, the next midnight is UTC-4.
    const start = startOfDayIn({ year: 2026, month: 3, day: 8 }, 'America/New_York');
    const next = startOfDayIn({ year: 2026, month: 3, day: 9 }, 'America/New_York');
    expect(start.toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(next.toISOString()).toBe('2026-03-09T04:00:00.000Z');
  });

  it('reads the local calendar date', () => {
    expect(calendarDateIn(new Date('2026-12-31T19:00:00.000Z'), IST)).toEqual({ year: 2027, month: 1, day: 1 });
  });

  it('finds month starts across a year boundary', () => {
    const now = new Date('2026-02-10T06:00:00.000Z');
    expect(monthStartIso(now, IST, 0)).toBe('2026-02-01');
    expect(monthStartIso(now, IST, 11)).toBe('2025-03-01');
  });
});

describe('zonedTimeToInstant', () => {
  it('reads a wall-clock time in the business timezone', async () => {
    const { zonedTimeToInstant, todayIsoIn } = await import('./date-range.js');
    expect(zonedTimeToInstant('2026-12-16', '10:30', 'Asia/Kolkata').toISOString()).toBe('2026-12-16T05:00:00.000Z');
    expect(zonedTimeToInstant('2026-07-01', '09:00', 'America/New_York').toISOString()).toBe('2026-07-01T13:00:00.000Z');
    expect(todayIsoIn(new Date('2026-12-15T19:00:00Z'), 'Asia/Kolkata')).toBe('2026-12-16');
  });

  it('rejects a date that does not exist', async () => {
    const { zonedTimeToInstant } = await import('./date-range.js');
    expect(() => zonedTimeToInstant('2026-02-30', '10:00', 'Asia/Kolkata')).toThrow(RangeError);
  });
});
