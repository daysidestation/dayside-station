import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { usePianoGamesAccess } from './pianoGamesAccess.js';

const CHECKING = { allowed: false, checking: true, reason: 'Checking...' };
const OPEN = { allowed: true, checking: false, reason: null };
const SCHOOL = { allowed: false, checking: false, reason: "Finish today's school work first." };
const UNKNOWN = { allowed: false, checking: false, reason: "Can't check right now. Try again soon." };

let answers, asked;
const REFUSED = { allowed: false, checking: false, reason: "This account can't play here. Ask whoever set it up." };
const json = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });
const decision = (over = {}) => ({ items: [{
  capabilityId: 'piano.games', subject: { kind: 'learner', id: 'robin' }, decision: 'granted', degraded: false, basisState: 'satisfied',
  period: { kind: 'interval', id: 'school-day:2026-12-15', startsAt: Date.now() - 1000, endsAt: Date.now() + 3_600_000 }, ...over,
}] });
const fetchImpl = async (url) => {
  const which = url.startsWith('/api/v1/piano/users') ? 'people' : 'school';
  asked.push(which);
  const answer = answers[which];
  if (answer instanceof Error) throw answer;
  return answer;
};
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const friends = { fetchImpl, adults: true, recheckMs: 15_000 };
const show = async (id, options = friends) => {
  const view = renderHook(({ who }) => usePianoGamesAccess(who, options), { initialProps: { who: id } });
  await settle();
  return view;
};

beforeEach(() => {
  vi.useFakeTimers();
  asked = [];
  answers = { people: json({ users: [{ id: 'robin', schoolLearner: true }, { id: 'pat', schoolLearner: false }] }), school: json(decision()) };
});
afterEach(() => vi.useRealTimers());

it('is closed until the school day has answered, and open once it is done', async () => {
  const { result } = renderHook(() => usePianoGamesAccess('robin', { fetchImpl }));
  expect(result.current).toEqual(CHECKING);
  await settle();
  expect(result.current).toEqual(OPEN);
  expect(asked).toEqual(['school']);
});

it.each([null, undefined])('asks nothing for nobody (%s)', async (nobody) => {
  const { result } = await show(nobody);
  expect(result.current.allowed).toBe(false);
  expect(asked).toEqual([]);
});

// The station answers 200 with no items for somebody without a school day, so their closed answer has to come from elsewhere.
it('opens for an adult whom School does not track, and does not ask about their school day', async () => {
  answers.school = json({ items: [] });
  expect((await show('pat')).result.current).toEqual(OPEN);
  expect(asked).toEqual(['people']);
});

it.each([
  ['work left', () => { answers.school = json(decision({ decision: 'denied', basisState: 'unsatisfied' })); }, SCHOOL],
  ['no decision', () => { answers.school = json({ items: [] }); }, UNKNOWN],
  ['an undecided decision', () => { answers.school = json(decision({ decision: 'denied', basisState: 'indeterminate' })); }, UNKNOWN],
  ['a degraded decision', () => { answers.school = json(decision({ degraded: true })); }, UNKNOWN],
  ['a broken read', () => { answers.school = json({}, 500); }, UNKNOWN],
  ['a refused read', () => { answers.school = json({}, 403); }, REFUSED],
  ['a failed read', () => { answers.school = new TypeError('down'); }, UNKNOWN],
])('stays closed for a child with %s', async (_what, become, expected) => {
  become();
  expect((await show('robin')).result.current).toEqual(expected);
});

it.each([
  ['cannot be read', () => new TypeError('down')],
  ['does not have them', () => json({ users: [] })],
])('stays closed without a decision when the list of people %s', async (_why, people) => {
  answers.people = people();
  answers.school = json({ items: [] });
  expect((await show('pat')).result.current).toEqual(UNKNOWN);
});

it.each([401, 403])('tells somebody who may not read the list of people that they cannot play, until they may (%s)', async (status) => {
  answers.people = json({}, status);
  answers.school = json({ items: [] });
  const { result } = await show('pat');
  expect(result.current).toEqual(REFUSED);
  answers.people = json({ users: [{ id: 'pat', schoolLearner: false }] });
  await settle(15_000);
  expect(result.current).toEqual(OPEN);
});

it.each([
  ['work left', () => decision({ decision: 'denied', basisState: 'unsatisfied' }), SCHOOL],
  ['an undecided day', () => decision({ decision: 'denied', basisState: 'indeterminate' }), UNKNOWN],
  ['school done', () => decision(), OPEN],
])('goes by the school day of a child who may not read the list of people: %s', async (_what, day, expected) => {
  answers.people = json({}, 403);
  answers.school = json(day());
  expect((await show('robin')).result.current).toEqual(expected);
});

it('asks again while it is closed, and stops once it is open', async () => {
  answers.school = json(decision({ decision: 'denied', basisState: 'unsatisfied' }));
  const { result } = await show('robin');
  answers.school = json(decision());
  await settle(15_000);
  expect(result.current).toEqual(OPEN);
  const count = asked.length;
  await settle(60_000);
  expect(asked).toHaveLength(count);
});

it('never lends one person another one\'s answer', async () => {
  const { result, rerender } = await show('pat');
  expect(result.current).toEqual(OPEN);
  answers.school = json(decision({ decision: 'denied', basisState: 'unsatisfied' }));
  rerender({ who: 'robin' });
  expect(result.current).toEqual(CHECKING);
  await settle();
  expect(result.current).toEqual(SCHOOL);
});
