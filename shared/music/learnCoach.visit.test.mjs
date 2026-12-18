import { describe, expect, it } from 'vitest';
import { OLD_SILVER_POLICY } from './__fixtures__/oldSilverPolicy.mjs';
import { applyCoachEvent as applyCoachEventRaw, createCoachPlan, projectCoach, MAX_DRILL_DEPTH } from './learnCoach.mjs';
import { withNoteLog } from './__fixtures__/withNoteLog.mjs';
const applyCoachEvent = withNoteLog(applyCoachEventRaw);

// "Two misses" and "two of the last three passes" are judged within one visit to a step: the unbroken run of its
// takes today, on this unit and lane. Takes from before a drill, or from another day, do not count.
const DAY = '2026-12-04';
const NEXT = '2026-12-05';
const segments = [{ id: 'tail', inMeasure: 5, outMeasure: 8, playableParts: ['rh', 'lh'] }];
const planOf = () => createCoachPlan({ scoreId: 'files:t.mxl', fingerprint: 'c', segments, tempoMap: [{ onsetQuarter: 0, bpm: 50 }], certification: OLD_SILVER_POLICY });
const span = (expected, missed = 0, wrong = 0) => ({ diagnostics: { expected_notes: expected, missed_notes: missed, wrong_notes: wrong } });
const good = { status: 'completed', inputContractVersion: 'onsets-v1', criteria: { completeness: 1, cleanliness: 0.95, placement: 0.9 },
  diagnostics: { expected_notes: 12, matched_notes: 12, wrong_notes: 0, missed_notes: 0 }, spans: {} };
const bad = { ...good, criteria: { completeness: 0.9, cleanliness: 0.4, placement: 0.3 },
  diagnostics: { expected_notes: 43, matched_notes: 40, wrong_notes: 20, missed_notes: 3 },
  parts: { rh: { diagnostics: { expected_notes: 32, missed_notes: 2, wrong_notes: 8 } }, lh: { diagnostics: { expected_notes: 11, missed_notes: 1, wrong_notes: 12 } } },
  spans: { 'measure:5': span(12), 'measure:6': span(12), 'measure:7': span(12, 0, 2), 'measure:8': span(7, 3, 18) } };

let n = 0;
const event = (state, plan, payload, dayKey = DAY) => applyCoachEvent(state, { id: `v${n += 1}`, ...payload }, { plan, now: `${dayKey}T12:00:00Z`, dayKey });
const play = (state, plan, task, result, dayKey) => event(state, plan, { type: 'outcome', task, result }, dayKey);
const twice = (state, plan, task, result) => play(play(state, plan, task, result), plan, task, result);
const select = (state, plan, task) => event(state, plan, { type: 'selection', task });
const view = (plan, state, dayKey = DAY) => projectCoach({ plan, state, dayKey });
const check = (plan) => plan.tasks.find((t) => t.skill === 'silver' && t.passageId === 'tail');
const atCheck = (plan) => ['right', 'left', 'together'].reduce((state, skill) =>
  play(state, plan, plan.tasks.find((t) => t.skill === skill && t.passageId === 'tail'), good), undefined);
// Two misses on the check, then on the linked bars: the depth-2 bar alone.
const atDepthTwo = (plan) => {
  let state = twice(atCheck(plan), plan, check(plan), bad);
  state = twice(state, plan, state.resume, bad);
  return state;
};

describe('a visit to a step', () => {
  it('one miss on return from a drill keeps the step', () => {
    const plan = planOf(); const full = check(plan);
    let state = atDepthTwo(plan);
    const alone = state.resume;
    expect(alone.depth).toBe(2);
    state = twice(state, plan, alone, bad);
    const hand = state.resume;
    expect(hand.depth).toBe(3);
    state = twice(state, plan, hand, good);
    expect(state.resume.key).toBe(alone.key);
    state = play(state, plan, alone, bad);
    expect(state.resume.key).toBe(alone.key);
    expect(full.key).not.toBe(alone.key);
  });

  it('one miss on a new day keeps the step', () => {
    const plan = planOf(); const full = check(plan);
    let state = play(atCheck(plan), plan, full, bad);
    state = play(state, plan, full, bad, NEXT);
    expect(state.resume.key).toBe(full.key);
    expect(view(plan, state, NEXT).recommended.key).toBe(full.key);
  });

  it('two misses in a visit still drill', () => {
    const plan = planOf();
    const state = twice(atCheck(plan), plan, check(plan), bad);
    expect(state.resume).toMatchObject({ depth: 1, range: { start: 7, end: 8 } });
  });

  it.each([[['miss', 'pass', 'pass']], [['pass', 'miss', 'pass']]])('two of three in a visit still climbs: %j', (takes) => {
    const plan = planOf();
    let state = twice(atCheck(plan), plan, check(plan), bad);
    const linked = state.resume;
    for (const take of takes) state = play(state, plan, linked, take === 'pass' ? good : bad);
    expect(state.resume).toMatchObject({ reason: 'back-chain', range: { start: 6, end: 8 } });
  });

  it('a miss never climbs, even with two passes behind it in the same run', () => {
    const plan = planOf();
    let state = twice(atCheck(plan), plan, check(plan), bad);
    const linked = state.resume;
    state = twice(state, plan, linked, good);
    // The learner goes back to the drill just climbed out of.
    state = play(select(state, plan, linked), plan, linked, bad);
    expect(state.resume.key).toBe(linked.key);
  });

  it('a miss never climbs through two rounds of drill, find-notes and back', () => {
    const plan = planOf();
    const step = plan.tasks.find((t) => t.passageId === 'tail' && t.track === 'gold' && t.mode === 'cued' && !t.rhythm);
    // A depth-2 timed step, as a drill of the Gold step; its misses find a depth-3 drill, then Find the notes.
    const two = { ...step, range: { start: 8, end: 8 }, depth: 2, reason: 'focus-bars', parent: { ...step, range: { start: 7, end: 8 }, depth: 1, parent: step } };
    let state = select(undefined, plan, two);
    const start = state.goldResume;
    for (let round = 0; round < 2; round += 1) {
      state = play(state, plan, start, bad);
      expect(state.goldResume.key).toBe(start.key);
      state = play(state, plan, start, bad);
      const deeper = state.goldResume;
      expect(deeper.depth).toBe(MAX_DRILL_DEPTH);
      state = play(state, plan, deeper, bad);
      expect(state.goldResume.key).toBe(deeper.key);
      state = play(state, plan, deeper, bad);
      const find = state.goldResume;
      expect(find.reason).toBe('find-notes');
      state = play(state, plan, find, bad);
      expect(state.goldResume.key).toBe(find.key);
      state = play(state, plan, find, good);
      expect(state.goldResume.key).toBe(find.key);
      state = play(state, plan, find, good);
      expect(state.goldResume.key).toBe(start.key);
    }
  });

  it('a take at a chosen tempo neither counts nor ends the visit', () => {
    const plan = planOf();
    const step = plan.tasks.find((t) => t.passageId === 'tail' && t.track === 'gold' && t.mode === 'cued' && !t.rhythm);
    let state = play(undefined, plan, step, { ...bad, criteria: { completeness: 1, cleanliness: 0.4, placement: 0.3 } });
    state = play(state, plan, { ...step, tempoPercent: 100, stepTempoPercent: step.tempoPercent }, bad);
    state = play(state, plan, step, { ...bad, criteria: { completeness: 1, cleanliness: 0.4, placement: 0.3 } });
    expect(state.goldResume.depth).toBe(1);
  });

  it('a take in the other lane does not end the visit', () => {
    const plan = planOf(); const full = check(plan);
    const step = plan.tasks.find((t) => t.passageId === 'tail' && t.track === 'gold' && t.mode === 'cued' && !t.rhythm);
    let state = play(atCheck(plan), plan, full, bad);
    state = play(state, plan, step, good);
    state = play(state, plan, full, bad);
    expect(state.resume.depth).toBe(1);
  });
});
