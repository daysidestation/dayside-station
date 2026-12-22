import { describe, expect, it } from 'vitest';
import { createRecentFiles } from './recentFiles.mjs';

const WEEK = { from: '2026-11-01', to: '2026-11-09' };
const NEXT = { from: '2026-11-08', to: '2026-11-16' };
const HOUR = 3_600_000;
const clock = (iso) => { const at = { ms: Date.parse(iso) }; return { at, now: () => at.ms }; };
const { now } = clock('2026-11-30T12:00:00Z');
const file = (name, ...days) => ({ name, days });

describe('createRecentFiles', () => {
  it('names a file of the range that was there and is gone, until it is back', () => {
    const recent = createRecentFiles({ now });
    const all = [file('a', '2026-11-03'), file('b', '2026-11-04')];
    expect(recent.gone('runs', WEEK, all).gone).toEqual([]);
    expect(recent.gone('runs', WEEK, [all[0]]).gone).toEqual(['b']);
    expect(recent.gone('runs', WEEK, []).gone).toEqual(['a', 'b']);
    expect(recent.gone('other', WEEK, []).gone).toEqual([]);
    expect(recent.gone('runs', WEEK, all).gone).toEqual([]);
  });

  it('still knows the week before the newest one, and forgets anything older once nobody has asked for a day', () => {
    const { at, now } = clock('2026-11-30T12:00:00Z');
    const recent = createRecentFiles({ now });
    recent.gone('runs', WEEK, [file('old', '2026-10-01'), file('a', '2026-11-03')]);
    expect(recent.gone('runs', { from: '2026-09-30', to: '2026-10-05' }, []).gone).toEqual([]);
    expect(recent.gone('runs', NEXT, []).gone).toEqual([]);
    expect(recent.gone('runs', WEEK, []).gone).toEqual(['a']);
    recent.gone('runs', { from: '2026-11-15', to: '2026-11-23' }, []);
    expect(recent.gone('runs', WEEK, []).gone).toEqual(['a']);
    at.ms += 24 * HOUR;
    recent.gone('runs', { from: '2026-11-15', to: '2026-11-23' }, []);
    expect(recent.gone('runs', WEEK, []).gone).toEqual([]);
  });

  it('a file with more than one possible day is gone from each of them', () => {
    const recent = createRecentFiles({ now });
    recent.gone('runs', WEEK, [file('resumed', '2026-10-20', '2026-11-04')]);
    expect(recent.gone('runs', WEEK, []).gone).toEqual(['resumed']);
  });

  it('a range is fresh for an hour after its first read, however often it is read again', () => {
    const { at, now: later } = clock('2026-11-09T05:00:00Z');
    const recent = createRecentFiles({ now: later });
    expect(recent.gone('runs', WEEK, []).fresh).toBe(true);
    at.ms += HOUR - 1;
    expect(recent.gone('runs', WEEK, []).fresh).toBe(true);
    expect(recent.gone('other', WEEK, []).fresh).toBe(true);
    at.ms += 1;
    expect(recent.gone('runs', WEEK, []).fresh).toBe(false);
    expect(recent.gone('other', WEEK, []).fresh).toBe(true);
    // Reading the new week says nothing about the one before it.
    expect(recent.gone('runs', NEXT, []).fresh).toBe(true);
    expect(recent.gone('runs', { from: '2026-10-25', to: '2026-11-02' }, []).fresh).toBe(true);
  });

  it('a week from long ago is fresh for an hour too, and its files are known from then on', () => {
    const { at, now: later } = clock('2026-12-20T12:00:00Z');
    const recent = createRecentFiles({ now: later });
    recent.gone('runs', { from: '2026-12-13', to: '2026-12-21' }, []);
    expect(recent.gone('runs', WEEK, [file('a', '2026-11-03')])).toEqual({ gone: [], fresh: true });
    at.ms += HOUR;
    recent.gone('runs', { from: '2026-12-13', to: '2026-12-21' }, []);
    expect(recent.gone('runs', WEEK, [])).toEqual({ gone: ['a'], fresh: false });
    // Forgotten after a day without a read, so the next look is a first one again.
    at.ms += 24 * HOUR;
    recent.gone('runs', { from: '2026-12-13', to: '2026-12-21' }, []);
    expect(recent.gone('runs', WEEK, [])).toEqual({ gone: [], fresh: true });
  });

  it('a week still to come does not push the present one out', () => {
    const { now: today } = clock('2026-11-09T12:00:00Z');
    for (const first of [true, false]) {
      const recent = createRecentFiles({ now: today });
      if (!first) recent.gone('runs', WEEK, [file('a', '2026-11-03')]);
      recent.gone('runs', { from: '2027-05-01', to: '2027-05-09' }, []);
      if (first) recent.gone('runs', WEEK, [file('a', '2026-11-03')]);
      expect(recent.gone('runs', WEEK, []).gone).toEqual(['a']);
    }
  });
});
