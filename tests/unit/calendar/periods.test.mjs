import { describe, it, expect } from 'vitest';
import { dateOfDay, dayStart, periodOf } from '#shared/calendar/periods.mjs';
import { localDay } from '#shared/calendar/seasonCalendar.mjs';

const ZONE = 'America/Los_Angeles';
const day = (iso) => localDay(new Date(iso), ZONE).num;
const span = (per, iso) => { const { first, next } = periodOf(per, day(iso)); return [dateOfDay(first), dateOfDay(next)]; };

describe('periods', () => {
  it('a day, a week from Monday, a month', () => {
    expect(span('day', '2026-12-30T20:00:00Z')).toEqual(['2026-12-30', '2026-12-31']);
    expect(span('week', '2026-12-30T20:00:00Z')).toEqual(['2026-12-28', '2027-01-04']);
    expect(span('month', '2026-12-30T20:00:00Z')).toEqual(['2026-12-01', '2027-01-01']);
    expect(span('month', '2027-01-31T20:00:00Z')).toEqual(['2027-01-01', '2027-02-01']);
    expect(periodOf('ask', 5)).toBeNull();
    expect(periodOf(undefined, 5)).toBeNull();
  });

  it('a day begins at midnight of its zone, also when the clocks change', () => {
    expect(dayStart(day('2026-12-30T20:00:00Z'), ZONE).toISOString()).toBe('2026-12-30T08:00:00.000Z');
    expect(dayStart(day('2026-03-08T20:00:00Z'), ZONE).toISOString()).toBe('2026-03-08T08:00:00.000Z');
    expect(dayStart(day('2026-03-09T20:00:00Z'), ZONE).toISOString()).toBe('2026-03-09T07:00:00.000Z');
    expect(dayStart(day('2026-12-30T20:00:00Z'), 'UTC').toISOString()).toBe('2026-12-30T00:00:00.000Z');
    expect(dayStart(20000, 'Pacific/Auckland').toISOString()).toBe('2024-10-03T11:00:00.000Z');
  });
});
