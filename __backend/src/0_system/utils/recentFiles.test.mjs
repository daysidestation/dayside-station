import { describe, expect, it } from 'vitest';
import { createRecentFiles } from './recentFiles.mjs';

const WEEK = { from: '2026-11-01', to: '2026-11-09' };
const NEXT = { from: '2026-11-08', to: '2026-11-16' };
const file = (name, ...days) => ({ name, days });

describe('createRecentFiles', () => {
  it('names a file of the range that was there and is gone, until it is back', () => {
    const recent = createRecentFiles();
    const all = [file('a', '2026-11-03'), file('b', '2026-11-04')];
    expect(recent.gone('runs', WEEK, all)).toEqual([]);
    expect(recent.gone('runs', WEEK, [all[0]])).toEqual(['b']);
    expect(recent.gone('runs', WEEK, [])).toEqual(['a', 'b']);
    expect(recent.gone('other', WEEK, [])).toEqual([]);
    expect(recent.gone('runs', WEEK, all)).toEqual([]);
  });

  it('still knows the week before the newest one, and forgets anything older', () => {
    const recent = createRecentFiles();
    recent.gone('runs', WEEK, [file('old', '2026-10-01'), file('a', '2026-11-03')]);
    expect(recent.gone('runs', { from: '2026-09-30', to: '2026-10-05' }, [])).toEqual([]);
    expect(recent.gone('runs', NEXT, [])).toEqual([]);
    expect(recent.gone('runs', WEEK, [])).toEqual(['a']);
    recent.gone('runs', { from: '2026-11-15', to: '2026-11-23' }, []);
    expect(recent.gone('runs', WEEK, [])).toEqual([]);
  });

  it('a file with more than one possible day is gone from each of them', () => {
    const recent = createRecentFiles();
    recent.gone('runs', WEEK, [file('resumed', '2026-10-20', '2026-11-04')]);
    expect(recent.gone('runs', WEEK, [])).toEqual(['resumed']);
  });
});
