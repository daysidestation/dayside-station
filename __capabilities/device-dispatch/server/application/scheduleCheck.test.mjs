import { describe, expect, it } from 'vitest';
import { checkSchedule } from './scheduleCheck.mjs';

const schedule = { monday: [{ start: '15:00', end: '17:00' }], tuesday: [{ start: '20:00', end: '24:00' }] };
// Monday 22:30 UTC is Monday 15:30 in Los Angeles.
const now = new Date('2026-06-01T22:30:00Z');

describe('checkSchedule', () => {
  it('uses the household time zone, not the server clock', () => {
    expect(checkSchedule(schedule, { timezone: 'America/Los_Angeles', now }).available).toBe(true);
    expect(checkSchedule(schedule, { timezone: 'UTC', now })).toEqual({ available: false, nextWindow: { day: 'tuesday', start: '20:00' } });
  });

  it('accepts a window that ends at midnight', () => {
    expect(checkSchedule(schedule, { timezone: 'UTC', now: new Date('2026-06-02T23:59:00Z') }).available).toBe(true);
  });

  it('finds the same day next week once this week is over', () => {
    expect(checkSchedule({ monday: schedule.monday }, { timezone: 'UTC', now }).nextWindow).toEqual({ day: 'monday', start: '15:00' });
  });

  it('leaves access open with no schedule and closed with a broken one', () => {
    expect(checkSchedule(null).available).toBe(true);
    for (const broken of ['always', [], { monday: 'all' }, { monday: [{ start: '15:00' }] }, { monday: [{ start: '17:00', end: '15:00' }] }]) {
      expect(checkSchedule(broken, { timezone: 'UTC', now })).toEqual({ available: false, nextWindow: null });
    }
  });
});
