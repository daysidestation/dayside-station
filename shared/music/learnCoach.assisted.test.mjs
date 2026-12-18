import { describe, expect, it } from 'vitest';
import { OLD_SILVER_POLICY } from './__fixtures__/oldSilverPolicy.mjs';
import { applyCoachEvent, assistedFade, assistedTwiceAt, coachFeedback, createCoachPlan, FALL_BUDGET, REVEAL_AFTER_MS } from './learnCoach.mjs';

const DAY = '2026-12-17';
const plan = createCoachPlan({ scoreId: 'files:s.mxl', fingerprint: 's', certification: OLD_SILVER_POLICY, tempoMap: [{ onsetQuarter: 0, bpm: 80 }],
  segments: [{ id: 'tail', inMeasure: 0, outMeasure: 7, playableParts: ['rh', 'lh'] }] });
const step = plan.tasks.find((task) => task.passageId === 'tail' && task.parts.length === 2 && task.mode === 'free' && !task.assist);
let n = 0;
const row = (eventId, measure, part, { revealed = false, waitMs = 500 } = {}) => ({ eventId, measure, part, expected: [60, 64], wrong: [], waitMs, revealed });
const take = ({ pass = false, notes = [], assisted = false } = {}) => ({
  status: 'completed', inputContractVersion: 'onsets-v1',
  criteria: pass ? { completeness: 1, cleanliness: 1, placement: 1 } : { completeness: 0.5, cleanliness: 0.5, placement: 0.9 },
  diagnostics: { expected_notes: 16, matched_notes: pass ? 16 : 8, wrong_notes: pass ? 0 : 4, missed_notes: pass ? 0 : 4 },
  parts: { rh: { diagnostics: { expected_notes: 8, missed_notes: 0, wrong_notes: 0 } }, lh: { diagnostics: { expected_notes: 8, missed_notes: 2, wrong_notes: 0 } } },
  spans: { 'measure:3': { diagnostics: { expected_notes: 4, missed_notes: 2, wrong_notes: 0 } } },
  notes, ...(assisted ? { assisted: true } : {}),
});
const play = (state, task, result) => applyCoachEvent(state, { id: `a${n += 1}`, type: 'outcome', task, result }, { plan, now: `${DAY}T12:00:00Z`, dayKey: DAY });
const slot = (state) => state.resume ?? state.goldResume;

describe('an assisted take earns nothing and is not a miss', () => {
  it('an assisted pass earns nothing', () => {
    const state = play(undefined, step, take({ pass: true, assisted: true, notes: [row('e1', 0, 'rh', { revealed: true })] }));
    expect(state.evidence.at(-1)).toMatchObject({ assisted: true, passedCredits: [], eligible: [] });
    expect(Object.keys(state.achievements ?? {})).toEqual([]);
    expect(state.counts ?? {}).toEqual({});
    expect(state.silverBar ?? {}).toEqual({});
  });

  it('an assisted miss is not a miss: two of them leave the same task, no fall, no silver fail, no listened miss', () => {
    let state = play(undefined, step, take({ assisted: true, notes: [row('e1', 0, 'rh', { revealed: true })] }));
    state = play(state, step, take({ assisted: true, notes: [row('e2', 1, 'rh', { revealed: true })] }));
    expect(slot(state)).toMatchObject({ key: step.key });
    expect(slot(state).parent).toBeUndefined();
    expect(state.falls ?? {}).toEqual({});
    expect(state.silverFails ?? {}).toEqual({});
    expect(state.listened ?? {}).toEqual({});
    expect(state.setAside ?? {}).toEqual({});
  });

  it('an assisted take between two misses does not make them a visit of misses', () => {
    let state = play(undefined, step, take());
    state = play(state, step, take({ assisted: true, notes: [row('e1', 0, 'rh', { revealed: true })] }));
    expect(slot(state)?.parent).toBeUndefined();
  });
});

describe('assistedFade', () => {
  const ev = (assisted) => ({ task: step, dayKey: DAY, assisted });
  it('6000, 12000, null over three assisted takes; resets after an unassisted take', () => {
    expect(REVEAL_AFTER_MS).toBe(6000);
    expect(assistedFade([], step, DAY)).toBe(6000);
    expect(assistedFade([ev(true)], step, DAY)).toBe(12000);
    expect(assistedFade([ev(true), ev(true)], step, DAY)).toBeNull();
    expect(assistedFade([ev(true), ev(true), ev(false)], step, DAY)).toBe(6000);
  });
  it('counts only today and only this step', () => {
    expect(assistedFade([{ ...ev(true), dayKey: '2026-12-16' }], step, DAY)).toBe(6000);
    expect(assistedFade([{ ...ev(true), task: { key: 'other' } }], step, DAY)).toBe(6000);
    expect(assistedFade(undefined, step, DAY)).toBe(6000);
  });
});

describe('two assists at one note', () => {
  it('send to that bar\'s drill in that hand', () => {
    let state = play(undefined, step, take({ assisted: true, notes: [row('e5', 3, 'lh', { revealed: true })] }));
    expect(assistedTwiceAt(state.evidence, step, DAY)).toBeNull();
    state = play(state, step, take({ assisted: true, notes: [row('e5', 3, 'lh', { revealed: true })] }));
    expect(assistedTwiceAt(state.evidence, step, DAY)).toEqual({ eventId: 'e5', measure: 3, part: 'lh', midis: [60, 64] });
    expect(slot(state)).toMatchObject({ reason: 'revealed-twice', range: { start: 3, end: 3 }, parts: ['lh'], listenFirst: true,
      litNotes: [{ measure: 3, part: 'lh', midis: [60, 64] }], parent: { key: step.key } });
    expect(state.falls ?? {}).toEqual({});
  });
  it('different notes revealed do not', () => {
    let state = play(undefined, step, take({ assisted: true, notes: [row('e5', 3, 'lh', { revealed: true })] }));
    state = play(state, step, take({ assisted: true, notes: [row('e6', 3, 'lh', { revealed: true })] }));
    expect(slot(state)?.reason).not.toBe('revealed-twice');
  });
  it('a row with no hand takes the bar\'s heavier hand; old evidence without notes never throws', () => {
    const notes = [row('e5', 3, null, { revealed: true })];
    let state = play(undefined, step, take({ assisted: true, notes }));
    state = play(state, step, take({ assisted: true, notes }));
    expect(slot(state)).toMatchObject({ reason: 'revealed-twice', parts: ['lh'] });
    expect(assistedTwiceAt([{ task: step, dayKey: DAY, assisted: true, result: {} }, { task: step, dayKey: DAY, assisted: true }], step, DAY)).toBeNull();
  });
});

describe('the step and its revealed-twice drill cannot alternate all sitting (I6)', () => {
  const passing = () => take({ pass: true });
  const revealedAt = () => take({ assisted: true, notes: [row('e5', 3, 'lh', { revealed: true })] });
  const cycle = (state) => {
    // Two reveals at the note hand out the drill; the drill is played and climbs back to the step.
    let next = play(play(state, step, revealedAt()), step, revealedAt());
    expect(slot(next)).toMatchObject({ reason: 'revealed-twice' });
    const drill = slot(next);
    next = play(play(next, drill, take({ pass: true })), drill, take({ pass: true }));
    return next;
  };

  it('the first drill at the note is free; a second at the same note the same day charges a fall', () => {
    let state = cycle(undefined);
    expect(state.falls ?? {}).toEqual({});
    state = play(state, step, revealedAt());
    expect(slot(state)).toMatchObject({ reason: 'revealed-twice' });
    expect(state.falls.tail.counts[step.key]).toBe(1);
  });

  it('the alternation reaches the exit at the fall budget', () => {
    let state;
    let drills = 0;
    for (let i = 0; i < 40 && !state?.exits?.tail; i += 1) {
      state = play(state, step, revealedAt());
      if (slot(state)?.reason === 'revealed-twice') {
        drills += 1;
        const drill = slot(state);
        state = play(play(state, drill, passing()), drill, passing());
      }
    }
    expect(state.exits?.tail).toBeDefined();
    expect(state.setAside.tail).toBe(DAY);
    // The first drill is free; each later one is a fall, and the budget's last fall is the exit instead of a drill.
    expect(drills).toBe(FALL_BUDGET);
  });
});

describe('the words for an assisted take (I2)', () => {
  const check = plan.tasks.find((task) => task.passageId === 'tail' && task.assist === 'none' && task.unitKind);
  const clean = take({ pass: true, assisted: true, notes: [row('e1', 0, 'rh', { revealed: true })] });
  it('a clean assisted check claims nothing: never Silver', () => {
    const words = coachFeedback(clean, check);
    expect(words).toMatchObject({ reason: 'assisted', title: 'That one had help', detail: 'Try it on your own next.' });
    expect(JSON.stringify(words)).not.toMatch(/Silver|Bronze|on your own\./);
  });
  it('a clean assisted practice step is not "Nice work!"', () => {
    expect(coachFeedback(clean, step)).toMatchObject({ reason: 'assisted' });
  });
  it('an assisted miss says the same: it is not a miss either', () => {
    expect(coachFeedback(take({ assisted: true }), step)).toMatchObject({ reason: 'assisted' });
  });
});
