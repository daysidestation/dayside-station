import { describe, expect, it } from 'vitest';
import { OLD_SILVER_POLICY } from './__fixtures__/oldSilverPolicy.mjs';
import { applyCoachEvent as applyCoachEventRaw, createCoachPlan, DRILL_TAKE_CAP, LISTENED_MISSES, coachTaskKey, wantsListenFirst } from './learnCoach.mjs';
import { withNoteLog } from './__fixtures__/withNoteLog.mjs';
const applyCoachEvent = withNoteLog(applyCoachEventRaw);

// Hands before bars, one bar with its lead-in, the drill cap, and the wider listen-first (2026-12-17).
const DAY = '2026-12-17';
const plan = createCoachPlan({ scoreId: 'files:s.mxl', fingerprint: 's', certification: OLD_SILVER_POLICY, tempoMap: [{ onsetQuarter: 0, bpm: 80 }],
  segments: [{ id: 'tail', inMeasure: 0, outMeasure: 7, playableParts: ['rh', 'lh'] }] });
const step = (skill) => plan.tasks.find((task) => task.passageId === 'tail' && task.skill === skill && !task.assist && task.mode === 'free');
const part = (expected, missed) => ({ diagnostics: { expected_notes: expected, missed_notes: missed, wrong_notes: 0 } });
const bars = (...ids) => Object.fromEntries(ids.map(([bar, missed]) => [`measure:${bar}`, part(4, missed)]));
const miss = ({ rh, lh, spans }) => ({ status: 'completed', inputContractVersion: 'onsets-v1', criteria: { completeness: 1, cleanliness: 0.5, placement: 0.9 },
  diagnostics: { expected_notes: 16, matched_notes: 10, wrong_notes: 0, missed_notes: rh + lh },
  parts: { rh: part(8, rh), lh: part(8, lh) }, spans });
const one = (skill, missed, spans) => ({ ...miss({ rh: 0, lh: 0, spans }), parts: { [skill === 'right' ? 'rh' : 'lh']: part(8, missed) } });
let n = 0;
const play = (state, task, result, dayKey = DAY) => applyCoachEvent(state, { id: `h${n += 1}`, type: 'outcome', task, result }, { plan, now: `${dayKey}T12:00:00Z`, dayKey });
const slot = (state) => state.resume ?? state.goldResume;
const twice = (state, task, result) => play(play(state, task, result), task, result);

describe('both hands missed', () => {
  it('a hand gap of 0.25 or more: the same bars, the heavier hand, even when that hand\'s step is earned', () => {
    const together = step('together');
    let state = ['right', 'left'].reduce((acc, skill) => play(acc, step(skill), { ...one(skill, 0, {}), criteria: { completeness: 1, cleanliness: 0.95, placement: 0.9 }, diagnostics: { expected_notes: 8, matched_notes: 8, wrong_notes: 0, missed_notes: 0 } }), undefined);
    expect(state.achievements[step('left').key]).toBeTruthy();
    state = twice(state, together, miss({ rh: 1, lh: 5, spans: bars([1, 2], [5, 3]) }));
    expect(slot(state)).toMatchObject({ reason: 'one-hand', parts: ['lh'], range: { start: 0, end: 7 }, depth: 1 });
  });

  it('no hand gap over several bars: the worst bar alone, both hands, with one bar of lead-in', () => {
    const state = twice(undefined, step('together'), miss({ rh: 3, lh: 3, spans: bars([1, 1], [5, 4]) }));
    expect(slot(state)).toMatchObject({ reason: 'focus-bars', parts: ['rh', 'lh'], range: { start: 5, end: 5 }, leadInBars: 1, depth: 1 });
    expect(slot(state).leadIn).toBeUndefined();
  });

  it('a one-hand miss over several bars: the worst bar alone with its lead-in, not the bar before it too', () => {
    const state = twice(undefined, step('right'), one('right', 4, bars([2, 1], [6, 3])));
    expect(slot(state)).toMatchObject({ parts: ['rh'], range: { start: 6, end: 6 }, leadInBars: 1 });
  });

  it('back-chain still grows one bar toward the parent\'s start', () => {
    let state = twice(undefined, step('right'), one('right', 4, bars([2, 1], [7, 3])));
    const drill = slot(state);
    expect(drill.range).toEqual({ start: 7, end: 7 });
    state = twice(state, drill, { ...one('right', 0, {}), criteria: { completeness: 1, cleanliness: 0.95, placement: 0.9 }, diagnostics: { expected_notes: 4, matched_notes: 4, wrong_notes: 0, missed_notes: 0 } });
    expect(slot(state)).toMatchObject({ reason: 'back-chain', range: { start: 6, end: 7 }, leadInBars: 1 });
  });
});

describe('the drill cap', () => {
  it('is five takes', () => expect(DRILL_TAKE_CAP).toBe(5));

  // Four shifted starts are excused (never a miss), so a pass after them is the fifth take of a visit that has not climbed.
  const timed = plan.tasks.find((t) => t.passageId === 'tail' && t.track === 'gold' && t.mode === 'cued' && !t.rhythm);
  const drillSpec = { ...timed, range: { start: 7, end: 7 }, depth: 1, reason: 'focus-bars', parent: timed };
  const drill = { ...drillSpec, key: coachTaskKey(drillSpec) };
  const late = { ...miss({ rh: 0, lh: 0, spans: {} }), criteria: { completeness: 1, cleanliness: 1, placement: 0.2 } };
  const passed = { ...late, criteria: { completeness: 1, cleanliness: 0.95, placement: 0.9 }, diagnostics: { expected_notes: 8, matched_notes: 8, wrong_notes: 0, missed_notes: 0 } };

  it('five takes in a drill visit without climbing set the listen flag; two more misses exit', () => {
    let state = applyCoachEvent(undefined, { id: 'sel', type: 'selection', task: drill }, { plan, now: `${DAY}T12:00:00Z`, dayKey: DAY });
    for (let i = 0; i < DRILL_TAKE_CAP - 1; i += 1) state = play(state, drill, { ...late, entryShift: { beats: 1 } });
    expect(state.listened?.tail).toBeUndefined();
    state = play(state, drill, passed);
    expect(state.listened?.tail).toEqual({ dayKey: DAY, key: drill.key, misses: 0 });
    expect(state.exits?.tail).toBeUndefined();
    for (let i = 0; i < LISTENED_MISSES; i += 1) state = play(state, drill, late);
    expect(state.exits?.tail).toBeTruthy();
  });

  it('assisted takes do not count toward the cap', () => {
    let state = applyCoachEvent(undefined, { id: 'sel2', type: 'selection', task: drill }, { plan, now: `${DAY}T12:00:00Z`, dayKey: DAY });
    for (let i = 0; i < DRILL_TAKE_CAP; i += 1) state = play(state, drill, { ...passed, assisted: true });
    expect(state.listened?.tail).toBeUndefined();
  });
});

describe('listen first', () => {
  const task = (skill, extra = {}) => ({ passageId: 'tail', skill, depth: 0, track: 'silver', parts: ['rh', 'lh'], key: `k-${skill}`, ...extra });
  it('true on the first take of a drill and of right/left steps this sitting', () => {
    expect(wantsListenFirst([], task('right'), null, null, DAY)).toBe(true);
    expect(wantsListenFirst([], task('left'), null, null, DAY)).toBe(true);
    expect(wantsListenFirst([], task('right', { depth: 1, reason: 'focus-bars' }), null, null, DAY)).toBe(true);
    const played = [{ task: task('right'), dayKey: DAY }];
    expect(wantsListenFirst(played, task('right'), null, null, DAY)).toBe(false);
    expect(wantsListenFirst(played, task('right'), null, null, '2026-12-18')).toBe(true);
  });
  it('false on a review and on a held certificate', () => {
    expect(wantsListenFirst([], task('right', { review: true }), null, null, DAY)).toBe(false);
    expect(wantsListenFirst([], task('right', { depth: 1 }), { certification: { silver: { at: 'x' }, gold: null } }, null, DAY)).toBe(false);
  });
});
