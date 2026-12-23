import { describe, expect, it } from 'vitest';
import { HISTORY_DAYS, dDay, historyDates, scriptDay } from '../../../tools/config/demo/script.mjs';

describe('the demo script', () => {
  it('gives a date the same script day forever and keeps weekdays aligned', () => {
    expect(scriptDay('2026-12-21') % 7).toBe(0); // a Monday
    expect(scriptDay('2026-12-27') % 7).toBe(6); // a Sunday
    expect(scriptDay('2027-01-18')).toBe(scriptDay('2026-12-21'));
    expect(new Set(historyDates('2026-12-22').map(scriptDay)).size).toBe(28);
  });

  it('counts back from today, across a year end', () => {
    expect(dDay('2027-01-01', 0)).toBe('2027-01-01');
    expect(dDay('2027-01-01', 1)).toBe('2026-12-31');
    expect(historyDates('2027-01-01')).toHaveLength(HISTORY_DAYS);
    expect(historyDates('2027-01-01').at(-1)).toBe('2027-01-01');
  });
});
