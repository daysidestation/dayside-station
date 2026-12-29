import { expect, it } from 'vitest';
import { forecast } from './term.mjs';

const plan = { id: 'series', activities: [
  { slotId: 'drill', selection: 'rotate', config: {}, alternatives: [{}] },
  { slotId: 'piece', selection: 'pick', fallback: 'request', config: {}, alternatives: [{}] },
] };
const term = { calendar: { kind: 'weekly', meeting_day: 'sunday', timezone: 'America/Los_Angeles', rollover: '03:00' },
  range: { from: '2026-10-25', count: 12 } };
const now = Date.parse('2026-11-01T11:00:00Z');

it('models independent held choices without consuming another run or changing the source', () => {
  const cursors = Object.freeze({ drill: Object.freeze({ last: 0 }) });
  const a = forecast([plan], term, { now, runId: 'one', cursors });
  const b = forecast([plan], term, { now: now - 60000, runId: 'two' });
  expect(a.today).toBe('2026-11-01');
  expect(b.today).toBe('2026-10-31');
  expect(a.occurrences[0].rows.map(item => item.selection)).toEqual([1, null]);
  expect(b.occurrences[0].rows.map(item => item.selection)).toEqual([0, null]);
  expect(a.occurrences[0].key).not.toBe(b.occurrences[0].key);
  expect(cursors.drill.last).toBe(0);
});

it('walks lessons once in effective order or repeats the selected lesson', () => {
  const plans = [plan, { id: 'second', activities: [{ slotId: 'other', config: {} }] }];
  const exceptions = [{ key: 'preview:2026-10-25:1', skipped: true }];
  expect(forecast(plans, { ...term, exceptions }, { now }).occurrences.slice(0, 4).map(item => item.planId))
    .toEqual([null, 'series', 'second', null]);
  expect(forecast(plans, { ...term, planId: 'second' }, { now }).occurrences[11].planId).toBe('second');
});

it('starts each ordered lesson at its own pinned choices even when slot IDs continue', () => {
  const plans = ['circle', 'square', 'triangle'].map(id => ({
    id, activities: [{ slotId: 'drawing', selection: 'next', config: { instructions: id } }],
  }));
  const preview = forecast(plans, term, { now });
  expect(preview.occurrences.slice(0, 3).map(item => item.rows[0].selection)).toEqual([0, 0, 0]);
});

it('holds a missed ordered lesson without replaying its elapsed calendar activities', () => {
  const attendance = { slotId: 'attendance', progression: 'attendance', config: {} };
  const elapsed = { slotId: 'calendar', progression: 'calendar', config: {} };
  const plans = [{ id: 'start', activities: [elapsed, attendance] }, { id: 'end', activities: [elapsed] }];
  const exceptions = ['2026-10-25', '2026-11-08'].map(date => ({ key: 'preview:' + date + ':1', absent: true }));
  const { occurrences } = forecast(plans, { ...term, exceptions }, { now });
  expect(occurrences.slice(0, 4).map(item => item.planId)).toEqual(['start', 'start', 'end', null]);
  expect(occurrences[0].rows.map(row => row.reason)).toEqual(['repeat', 'absent']);
  expect(occurrences[1].rows.map(row => row.reason)).toEqual(['elapsed', 'repeat']);
});

it('retains a skipped carry edit for restoration and distinguishes once from carry on a pick', () => {
  const first = { key: 'preview:2026-10-25:1', cells: [{ planId: 'series', slotId: 'piece', kind: 'carry', input: 1 }] };
  const second = { key: 'preview:2026-11-01:1', cells: [{ planId: 'series', slotId: 'piece', kind: 'once', input: 0 }] };
  const picks = skipped => forecast([plan], { ...term, exceptions: [{ ...first, skipped }, second] }, { now })
    .occurrences.slice(0, 3).map(item => item.rows[1]?.selection);
  expect(picks(true)).toEqual([undefined, 0, null]);
  expect(picks(false)).toEqual([1, 0, 1]);
});

it('rejects a reordered choice when another lesson has the same slot and alternative index', () => {
  const plans = ['line', 'shade'].map(id => ({
    id, activities: [{ slotId: 'drawing', config: {}, alternatives: [{ material: { owner: 'school', id, revision: '1' } }] }],
  }));
  const edited = { key: 'preview:2026-11-01:1', cells: [{ planId: 'shade', slotId: 'drawing', kind: 'once', input: 1 }] };
  const preview = (...others) => forecast(plans, { ...term, exceptions: [edited, ...others] }, { now });
  expect(preview().occurrences[1]).toMatchObject({ planId: 'shade', rows: [{ selection: 1, reason: 'once' }] });
  const key = 'preview:2026-10-25:1';
  for (const change of [{ move: '2026-11-02' }, { skipped: true }, { absent: true }]) {
    expect(() => preview({ key, ...change })).toThrow(/no longer matches its lesson/);
  }
});

it('ignores obsolete Pick fallback on previously published Next activities', () => {
  const legacy = { id: 'scale', activities: [{ slotId: 'practice', selection: 'next', fallback: 'hold', config: {} }] };
  expect(forecast([legacy], term, { now }).occurrences[1].rows[0]).toMatchObject({ selection: null, reason: 'exhausted' });
});

it('rejects a two-step on-demand preview whose first activity needs an elapsed date', () => {
  const onDemand = { calendar: { kind: 'on-demand', timezone: 'UTC', rollover: '03:00' }, range: { count: 2 } };
  const dated = { id: 'dated', activities: [{ slotId: 'intro', progression: 'calendar', config: {} }] };
  expect(() => forecast([dated, plan], onDemand, { now })).toThrow(/dated schedule/);
  expect(forecast([dated, plan], { ...onDemand, planId: plan.id }, { now }).occurrences).toHaveLength(2);
});
