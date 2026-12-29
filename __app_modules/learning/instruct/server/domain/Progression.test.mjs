import { it, expect } from 'vitest';
import { createRun, editRun, freeze, schedule } from './Occurrence.mjs';
import { applyDecision, decide, humanDecision, pendingReviews } from './Progression.mjs';

const now = Date.parse('2026-11-02T11:00:00Z');
const key = 'run:2026-11-01:1';
const provider = 'instruct.prompt';
const manual = new Set([provider]);
const slotId = 'warmup';
const cursorKey = 'lesson:' + slotId;
function make(progression, edit = {}) {
  const program = { id: 'lesson', revision: 1, title: 'Music', activities: [
    { provider, progression, slotId, selection: 'next', config: { instructions: 'Scale A' },
      alternatives: [{ instructions: 'Scale B' }, { instructions: 'Scale C' }] },
  ] };
  return createRun({ program, now, runId: 'run', participantId: 'sam', term: {
    calendar: { kind: 'weekly', timezone: 'America/Los_Angeles', rollover: '03:00', meeting_day: 'sunday' },
    range: { count: 3, from: '2026-11-01' }, exceptions: [{ key: key.replace('run:', 'preview:'), ...edit }],
  } });
}
function resolve(run, action) {
  const [{ stepKey }] = pendingReviews(run, manual, now);
  const { facts } = humanDecision(run, { key, slotId, stepKey, action, expectedRevision: run.revision }, 'adult', manual, now);
  return applyDecision(run, facts, 'adult', now);
}

it('checks calendar rollover on a missed date without claiming attendance or changing a mastery cursor', () => {
  const run = make('calendar', { absent: true });
  expect(pendingReviews(run, manual, now - 1)).toEqual([]);
  expect(pendingReviews(make('mastery', { absent: true }), manual, now)).toEqual([]);
  const { receipt, next } = resolve(run, 'elapsed');
  expect(receipt).toMatchObject({ action: 'advance', credit: false });
  expect(next.completedKeys).toEqual([]);
  expect(next.frozen).toEqual({});
  expect(next.cursors[cursorKey].last).toBe(0);
  expect(run.cursors).toEqual({});
  const rescheduled = editRun(next, { key, scope: 'makeup', edit: { key, move: '2026-11-02' } }, now);
  expect(schedule(rescheduled, now)[0]).toMatchObject({ state: 'waiting', reason: 'elapsed' });
  expect(pendingReviews(rescheduled, manual, now)).toEqual([]);
  expect(() => editRun(next, { key, scope: 'one', edit: { key, absent: false } }, now)).toThrow();
});

it('requires equivalence before accepting a substitution and consumes only the original position', () => {
  const run = make('completion', { cells: [{ planId: 'lesson', slotId, kind: 'once', input: 2 }] });
  const frozen = { ...freeze(run, key, 'adult', now), revision: 2 };
  const review = resolve(frozen, 'complete');
  expect(review.receipt.reason).toBe('substitute');
  expect(review.next.cursors).toEqual({});
  const { next } = resolve(review.next, 'accept');
  expect(next.cursors[cursorKey].last).toBe(0);
  expect(next.frozen[key].rows[0].selection).toBe(2);
  expect(schedule(next, now + 86400000 * 7)[1].rows[0].selection).toBe(1);
});

it('holds mastery on a teacher decision or elapsed date and accepts only confirmed native passes', () => {
  for (const status of ['advance', 'elapsed', 'attended', 'completed']) {
    expect(decide('mastery', { status, cursorRevision: 0 }, { revision: 0 })).toMatchObject({ action: 'hold', credit: false });
  }
  expect(decide('mastery', {}, { revision: 0 }).action).toBe('review');
  expect(decide('mastery', { status: 'missing' }, { revision: 0 }).action).toBe('review');
  expect(decide('mastery', { status: 'passed', cursorRevision: 0 }, { revision: 0 }).action).toBe('advance');
});
