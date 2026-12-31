import { describe, expect, it } from 'vitest';
import { arrange, closeActivity, follow, handOver, nothingOpen, visitRules } from './visit.mjs';

// Two made-up activities: one with pages, and one whose items carry a plan. Instruct knows no real one.
const activities = new Map([
  ['sample.pages', { start: () => ({ page: 1 }), readPlace: raw => (raw?.page > 0 ? { page: raw.page } : null) }],
  ['sample.steps', { readPlan: raw => (raw?.steps > 0 ? { steps: raw.steps } : null), start: ({ plan }) => ({ left: plan.steps }), readPlace: (raw, { plan }) => (raw?.left <= plan.steps ? { left: raw.left } : null) }],
]);
const { move, openActivity, readItem, readVisitMessage } = visitRules(activities);
const book = { kind: 'sample.pages', id: 'komga:1', title: 'A Book' };
const open = openActivity(nothingOpen, book, 'k1');

describe('what a visit shares', () => {
  it('opens material at its start, beside the faces, with the teacher leading', () => {
    expect(open).toEqual({ activity: { ...book, key: 'k1' }, at: { page: 1 }, lead: 'teacher', layout: 'beside' });
    expect(openActivity(arrange(open, 'full'), book, 'k2').layout).toBe('full');
    expect(closeActivity(open)).toEqual(nothingOpen);
  });
  it('is moved only by whoever leads, and only in the material that is open', () => {
    expect(move(open, 'learner', 'k1', { page: 3 })).toBe(open);
    expect(move(open, 'teacher', 'old', { page: 3 })).toBe(open);
    expect(move(open, 'teacher', 'k1', { page: 0 })).toBe(open);
    expect(move(open, 'teacher', 'k1', { page: 3 }).at).toEqual({ page: 3 });
    expect(move(handOver(open, 'learner'), 'learner', 'k1', { page: 4 }).at).toEqual({ page: 4 });
  });
  it('has only faces while nothing is open', () => {
    expect(arrange(nothingOpen, 'full')).toBe(nothingOpen);
    expect(arrange(open, 'sideways')).toBe(open);
  });
  it('never pulls a leading learner back to a page they have left', () => {
    const led = handOver(open, 'learner'), ahead = { ...led, at: { page: 6 } };
    expect(follow(ahead, { ...led, at: { page: 5 } }).at).toEqual({ page: 6 });
    expect(follow(ahead, { ...open, at: { page: 5 } }).at).toEqual({ page: 5 }); // taken back
    expect(follow(open, { ...led, at: { page: 5 } }).at).toEqual({ page: 5 }); // just handed over
    expect(follow(ahead, openActivity(led, book, 'k2')).at).toEqual({ page: 1 });
  });
});

describe('an activity with a plan', () => {
  const steps = { kind: 'sample.steps', id: 's', title: 'Steps', plan: { steps: 3, extra: 'dropped' } };
  it('starts from its plan, and a place outside the plan is refused', () => {
    const now = openActivity(nothingOpen, steps, 'k');
    expect(now).toMatchObject({ activity: { plan: { steps: 3 } }, at: { left: 3 } });
    expect(now.activity.plan).toEqual({ steps: 3 });
    expect(move(now, 'teacher', 'k', { left: 9 })).toBe(now);
  });
  it('keeps a saved item only while something on offer can open it', () => {
    expect(readItem(steps)).toBe(steps);
    expect(readItem({ ...steps, plan: {} })).toBeNull();
    expect(readItem({ ...steps, kind: 'gone' })).toBeNull();
    expect(openActivity(nothingOpen, { ...steps, kind: 'gone' }, 'k')).toBe(nothingOpen);
  });
});

describe('visit messages', () => {
  it('round trip', () => {
    const shared = { type: 'shared', shared: move(open, 'teacher', 'k1', { page: 9 }), camera: true };
    expect(readVisitMessage(JSON.parse(JSON.stringify(shared)))).toEqual(shared);
    expect(readVisitMessage({ type: 'shared', shared: nothingOpen })).toEqual({ type: 'shared', shared: nothingOpen, camera: false });
    expect(readVisitMessage({ type: 'here', answered: true, voice: 40 })).toEqual({ type: 'here', answered: true, camera: false, mic: false, cameraFailed: false, voice: 40 });
    expect(readVisitMessage({ type: 'ask', layout: 'full', at: 1 })).toEqual({ type: 'ask', layout: 'full' });
  });
  it('drop what they do not know', () => {
    for (const raw of [null, {}, { type: 'set', voice: 101 }, { type: 'ask' }, { type: 'shared', shared: { activity: { kind: 'game', id: 'x', title: 'x', key: 'k' } } }])
      expect(readVisitMessage(raw)).toBeNull();
  });
});

it('checks provider data and places on either end of a station stage', () => {
  const { stageItem, readStage } = visitRules(activities);
  const item = stageItem({ kind: 'sample.steps', id: 'steps', title: 'Steps', plan: { steps: 3, ignore: true } }, 'new');
  expect(item).toEqual({ provider: 'sample.steps', id: 'steps', title: 'Steps', opening: 'new', data: { steps: 3 } });
  const stage = { item, place: { left: 1 }, lead: 'called', size: 'away' };
  expect(readStage(stage)).toEqual({
    activity: { kind: 'sample.steps', id: 'steps', title: 'Steps', key: 'new', plan: { steps: 3 } },
    at: { left: 1 }, lead: 'learner', layout: 'faces',
  });
  expect(readStage({ ...stage, place: { left: 4 } }).at).toEqual({ left: 3 });
  expect(readStage({ ...stage, item: { ...item, data: {} } })).toEqual(nothingOpen);
  expect(readStage({ ...stage, item: { ...item, provider: 'gone' } })).toEqual(nothingOpen);
});
