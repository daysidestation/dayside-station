import { describe, it, expect } from 'vitest';
import { inSeason, onDate, onWeekday } from '#shared/calendar/calendarConditions.mjs';
import { anchorDay, localDay } from '#shared/calendar/seasonCalendar.mjs';

const today = (date) => localDay(new Date(`${date}T20:00:00Z`), 'America/Los_Angeles');
const num = (year, day) => anchorDay(day, year);

describe('conditions of the calendar: what holds, and the last day of that answer', () => {
  it('weekdays', () => {
    expect(onWeekday(['mon', 'tue', 'wed', 'thu', 'fri'], today('2026-12-30'))).toEqual({ holds: true, last: num(2027, '01-01') });
    expect(onWeekday(['sun'], today('2026-12-30'))).toEqual({ holds: false, last: num(2027, '01-02') });
    expect(onWeekday(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], today('2026-12-30'))).toEqual({ holds: true, last: null });
    expect(onWeekday([], today('2026-12-30'))).toEqual({ holds: false, last: null });
  });
  it('dates, over the end of a year', () => {
    expect(onDate(['12-31', '01-01'], today('2026-12-31'))).toEqual({ holds: true, last: num(2027, '01-01') });
    expect(onDate(['12-25'], today('2026-12-30'))).toEqual({ holds: false, last: num(2027, '12-24') });
  });
  it('dates of the years the caller names', () => {
    expect(onDate(['epiphany'], today('2027-01-06'), [2026, 2027]).holds).toBe(true);
    expect(onDate(['epiphany'], today('2027-01-06'), [2025, 2026]).holds).toBe(false);
  });
  it('a season that begins in one year and ends in the next', () => {
    const winter = [{ from: 'thanksgiving+1', to: 'epiphany' }];
    expect(inSeason(winter, today('2027-01-06'))).toEqual({ holds: true, last: num(2027, '01-06') });
    expect(inSeason(winter, today('2027-01-07'))).toEqual({ holds: false, last: num(2027, 'thanksgiving') });
    expect(inSeason(winter, today('2026-11-26'))).toEqual({ holds: false, last: num(2026, 'thanksgiving') });
  });
});
