import { expect, it } from 'vitest';
import { expand, rolloverDate, select } from './planner.mjs';

const calendar = { kind: 'weekly', meeting_day: 'sunday', timezone: 'America/Los_Angeles', rollover: '03:00' };
const range = { runId: 'sample', from: '2026-10-25', count: 12 };

it('keeps stable keys across DST and moves', () => {
  const [first, original, skip] = expand(calendar, range);
  const changes = [{ key: original.key, move: '2026-11-03' }, { key: skip.key, skipped: true }];
  const preview = expand(calendar, range, changes);
  expect(preview.length).toBe(12);
  const moved = preview[1];
  expect(moved.key).toBe(original.key);
  expect(moved.effectiveDate).toBe('2026-11-03');
  expect(preview[3].effectiveDate).toBe('2026-11-15');
  const source = Object.freeze(['A', 'B', 'C']);
  const cursor = Object.freeze({});
  const a = select({ kind: 'next' }, source, cursor);
  const once = select({ kind: 'next' }, source, a.cursor, { kind: 'once', input: 'C' });
  expect(first.key).toBe('sample:2026-10-25:1');
  expect(once.selection).toBe('C');
  expect(preview[2].skipped).toBe(true);
  const afterSkip = select({ kind: 'next' }, source, once.cursor);
  expect(afterSkip.selection).toBe('B');
  expect(cursor).toEqual({});
});

it('rolls over exactly once between 02:59 and 03:00 after the November Los Angeles clock change', () => {
  expect(['08:59', '09:00', '10:59', '11:00'].map(time =>
    rolloverDate({ calendar, now: '2026-11-01T' + time + ':00Z' })))
    .toEqual(['2026-10-31', '2026-10-31', '2026-10-31', '2026-11-01']);
});

it('sorts effective opportunities, flags collisions, and bounds undated and weekly series', () => {
  const dates = ['2026-11-02', '2026-11-01', '2026-11-01'];
  const explicit = { kind: 'explicit', dates };
  const [a, b, c] = expand(explicit, range);
  expect(a.key).not.toBe(b.key);
  expect(b.collision).toBe(true);
  expect(expand(explicit, range, [{ key: a.key, move: '2026-11-04' }]).map(item => item.key))
    .toEqual([b.key, c.key, a.key]);
  expect(expand({ kind: 'on-demand' }, range)[1]).toMatchObject({ effectiveDate: null, key: 'sample:step:2' });
  expect(expand(calendar, { ...range, count: undefined })).toHaveLength(12);
  expect(() => expand(calendar, { ...range, count: 100000 })).toThrow();
  expect(() => expand(calendar, range, [{ key: a.key, move: '2026-02-30' }])).toThrow();
  expect(() => expand(calendar, range, [{ key: 'missing' }])).toThrow();
});

it('separates proposed progress from substitutions and refuses to wrap finite sources', () => {
  const held = Object.freeze({ last: 'C' });
  const values = ['A', 'B', 'C'];
  const next = (kind, fallback) => select({ kind, fallback }, values, held);
  expect(next('next')).toMatchObject({ reason: 'exhausted', selection: undefined, cursor: held });
  expect(next('rotate').selection).toBe('A');
  expect(select({ kind: 'rotate', eligible: [false, true, true] }, values, held).selection).toBe('B');
  expect(next('pick', 'hold').selection).toBe('C');
  expect(next('pick', 'omit').reason).toBe('omit');
  expect(next('pick', 'request').reason).toBe('request');
  const carried = select({ kind: 'repeat' }, values, held, { kind: 'carry', input: 'B' });
  expect(select({ kind: 'repeat' }, values, carried.cursor).selection).toBe('B');
  expect(select({ kind: 'next' }, values, { last: 'missing' }).reason).toBe('missing');
});
