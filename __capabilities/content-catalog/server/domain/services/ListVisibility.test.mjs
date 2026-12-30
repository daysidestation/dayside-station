import { describe, it, expect, vi } from 'vitest';
import { isShownNow } from './ListVisibility.mjs';

const TZ = 'America/Los_Angeles';
const at = (iso, warn) => ({ now: new Date(iso), timeZone: TZ, warn });
// 2026-12-05 is a Saturday, 12-06 Sunday, 12-07 Monday, 12-08 Tuesday (Pacific noon)
const SAT = '2026-12-05T12:00:00-08:00';
const SUN = '2026-12-06T12:00:00-08:00';
const MON = '2026-12-07T12:00:00-08:00';
const TUE = '2026-12-08T12:00:00-08:00';

describe('isShownNow', () => {
  it('shows items without show_when', () => {
    expect(isShownNow({}, at(SAT))).toBe(true);
    expect(isShownNow({ show_when: null }, at(SAT))).toBe(true);
  });

  it('filters by weekday', () => {
    const item = { show_when: { days: ['Saturday'] } };
    expect(isShownNow(item, at(SAT))).toBe(true);
    expect(isShownNow(item, at(SUN))).toBe(false);
  });

  it('accepts several days', () => {
    const item = { show_when: { days: ['Sunday', 'M'] } };
    expect(isShownNow(item, at(SUN))).toBe(true);
    expect(isShownNow(item, at(MON))).toBe(true);
    expect(isShownNow(item, at(TUE))).toBe(false);
  });

  it('accepts presets and bullet strings', () => {
    expect(isShownNow({ show_when: { days: 'weekend' } }, at(SUN))).toBe(true);
    expect(isShownNow({ show_when: { days: 'M•W•F' } }, at(TUE))).toBe(false);
  });

  it('evaluates Saturday 11:30 pm Pacific as Saturday', () => {
    const item = { show_when: { days: ['Saturday'] } };
    expect(isShownNow(item, at('2026-12-05T23:30:00-08:00'))).toBe(true);
  });

  it('christmas season edges', () => {
    const item = { show_when: { season: 'christmas' } };
    expect(isShownNow(item, at('2026-11-26T20:00:00-08:00'))).toBe(false);
    expect(isShownNow(item, at('2026-11-27T08:00:00-08:00'))).toBe(true);
    expect(isShownNow(item, at('2027-01-06T12:00:00-08:00'))).toBe(true);
    expect(isShownNow(item, at('2027-01-07T12:00:00-08:00'))).toBe(false);
  });

  it('requires both days and season', () => {
    const item = { show_when: { days: ['Saturday'], season: 'christmas' } };
    expect(isShownNow(item, at(SAT))).toBe(true);   // Dec 5 is in season
    expect(isShownNow(item, at(SUN))).toBe(false);
    expect(isShownNow(item, at('2026-10-03T12:00:00-07:00'))).toBe(false); // Saturday, off season
  });

  it('treats an inherited Object key as an unknown season', () => {
    const warn = vi.fn();
    expect(isShownNow({ show_when: { season: 'constructor' } }, at(SAT, warn))).toBe(true);
    expect(warn).toHaveBeenCalledWith('list.show_when.unknown_season', expect.any(Object));
  });

  it('fails open and warns on an unknown season', () => {
    const warn = vi.fn();
    expect(isShownNow({ show_when: { season: 'nope' } }, at(SAT, warn))).toBe(true);
    expect(warn).toHaveBeenCalledWith('list.show_when.unknown_season', expect.any(Object));
  });

  it('fails open and warns on malformed days', () => {
    const warn = vi.fn();
    expect(isShownNow({ show_when: { days: 5 } }, at(SAT, warn))).toBe(true);
    expect(warn).toHaveBeenCalledWith('list.show_when.invalid', expect.any(Object));
  });

  it('goes by the days it knows when another word is none, and warns', () => {
    const warn = vi.fn();
    const item = { show_when: { days: ['Saturday', 'Someday'] } };
    expect(isShownNow(item, at(SAT, warn))).toBe(true);
    expect(isShownNow(item, at(SUN, warn))).toBe(false);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(isShownNow({ show_when: { days: ['Someday'] } }, at(SUN))).toBe(true);
    expect(isShownNow({ show_when: { days: [''] } }, at(SUN))).toBe(true);
  });

  it('fails open without a warn callback', () => {
    expect(isShownNow({ show_when: 'garbage' }, at(SAT))).toBe(true);
  });
});
