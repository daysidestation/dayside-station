import { describe, expect, it } from 'vitest';
import { OLD_SILVER_POLICY } from './__fixtures__/oldSilverPolicy.mjs';
import { applyCoachEvent, createCoachPlan, projectCoach, latestBronzeUnit, sittingMinutes, SITTING_WIN_MINUTES, BLOWUP_CLEANLINESS, BLOWUPS_TO_WIN } from './learnCoach.mjs';

const DAY = '2026-12-17';
const at = (minute) => `${DAY}T${String(10 + Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00Z`;
const plan = createCoachPlan({ scoreId: 'files:w.mxl', fingerprint: 'w', certification: OLD_SILVER_POLICY, tempoMap: [{ onsetQuarter: 0, bpm: 90 }],
  segments: [{ id: 'a', inMeasure: 0, outMeasure: 3, playableParts: ['rh', 'lh'] }, { id: 'b', inMeasure: 4, outMeasure: 7, playableParts: ['rh', 'lh'] }] });
const result = (cleanliness, extra = {}) => ({ status: 'completed', inputContractVersion: 'onsets-v1', notes: [],
  criteria: { completeness: 1, cleanliness, placement: 1 }, diagnostics: { expected_notes: 16, matched_notes: 16, wrong_notes: 0, missed_notes: 0 }, ...extra });
const good = result(1);
const rough = result(0.5);
const blown = result(0.1);
let n = 0;
const play = (state, task, res, minute) => applyCoachEvent(state, { id: `w${n += 1}`, type: 'outcome', task, result: res }, { plan, now: at(minute), dayKey: DAY });
const stepOf = (id) => plan.tasks.find((t) => t.passageId === id && t.parts.length === 2 && t.mode === 'free' && !t.assist);
const checkOf = (id) => plan.tasks.find((t) => t.passageId === id && t.assist === 'none' && t.unitKind);
const bronzeOn = (state, id, minute) => play(play(state, checkOf(id), good, minute), checkOf(id), good, minute);
const winOf = (state) => Object.values(state.exits ?? {}).map((e) => e.win).find(Boolean) ?? null;

describe('end on a win', () => {
  it('has the spec constants', () => {
    expect([SITTING_WIN_MINUTES, BLOWUP_CLEANLINESS, BLOWUPS_TO_WIN]).toEqual([10, 0.3, 2]);
  });

  it('latestBronzeUnit is the most recently earned unit, or null', () => {
    expect(latestBronzeUnit(plan, undefined)).toBeNull();
    let state = bronzeOn(undefined, 'a', 0);
    expect(latestBronzeUnit(plan, state).id).toBe('a');
    state = bronzeOn(state, 'b', 1);
    expect(latestBronzeUnit(plan, state).id).toBe('b');
  });

  it('after 10 minutes of takes, a miss takes the exit with a win on the last earned bronze unit', () => {
    let state = bronzeOn(undefined, 'a', 0);
    state = play(state, stepOf('b'), rough, 5);
    expect(winOf(state)).toBeNull();
    state = play(state, stepOf('b'), rough, 10);
    expect(state.exits.b).toMatchObject({ dayKey: DAY, win: { reason: 'win', passageId: 'a', range: checkOf('a').range, parts: checkOf('a').parts } });
    expect(state.setAside.b).toBe(DAY);
  });

  it('playing the win clears the offer even though it sits on another unit', () => {
    let state = bronzeOn(undefined, 'a', 0);
    state = play(play(state, stepOf('b'), rough, 5), stepOf('b'), rough, 10);
    state = play(state, winOf(state), good, 11);
    expect(state.exits.b).toEqual({ dayKey: DAY, win: null });
  });

  it('two takes under 0.3 cleanliness in a sitting → exit', () => {
    let state = bronzeOn(undefined, 'a', 0);
    state = play(state, stepOf('b'), blown, 1);
    expect(winOf(state)).toBeNull();
    state = play(state, stepOf('b'), blown, 2);
    expect(winOf(state)).toMatchObject({ reason: 'win', passageId: 'a' });
  });

  it('no earned unit → the win is the current task, as before', () => {
    let state = play(undefined, stepOf('b'), blown, 1);
    state = play(state, stepOf('b'), blown, 2);
    expect(state.exits.b.win).toMatchObject({ reason: 'win', passageId: 'b', range: stepOf('b').range, parts: stepOf('b').parts });
  });

  it('a pass never triggers the exit', () => {
    let state = bronzeOn(undefined, 'a', 0);
    state = play(state, stepOf('b'), blown, 1);
    state = play(state, stepOf('b'), good, 11);
    expect(state.exits).toBeUndefined();
  });

  it('assisted takes are not blow-ups', () => {
    let state = bronzeOn(undefined, 'a', 0);
    state = play(state, stepOf('b'), result(0.1, { assisted: true }), 1);
    state = play(state, stepOf('b'), result(0.1, { assisted: true }), 2);
    state = play(state, stepOf('b'), rough, 3);
    expect(state.exits).toBeUndefined();
  });

  it("a named shifted start is not a blow-up", () => {
    let state = bronzeOn(undefined, "a", 0);
    const shifted = { ...result(0.1), entryShift: { beats: 1, matched: 4, possible: 4 } };
    const cued = plan.tasks.find((t) => t.passageId === "b" && t.mode === "cued");
    state = play(play(state, cued, shifted, 1), cued, shifted, 2);
    expect(state.exits).toBeUndefined();
  });

  it('a check the allowance counted after minute 10 is a pass, never the exit', () => {
    const allowing = createCoachPlan({ scoreId: 'files:al.mxl', fingerprint: 'al', tempoMap: [{ onsetQuarter: 0, bpm: 90 }],
      segments: [{ id: 'p1', inMeasure: 0, outMeasure: 3, playableParts: ['rh', 'lh'] }] });
    const check = allowing.tasks.find((t) => t.assist === 'none' && t.unitKind);
    const go = (state, res, minute) => applyCoachEvent(state, { id: `al${n += 1}`, type: 'outcome', task: check, result: res }, { plan: allowing, now: at(minute), dayKey: DAY });
    let state = go(go(go(undefined, result(0.5), 0), result(0.5), 1), result(0.5), 2);
    state = { ...state, setAside: undefined, exits: undefined, listened: undefined, falls: undefined };
    state = go(state, result(0.96), 11);
    expect(state.silverBar.p1).toMatchObject({ allowed: 1 });
    expect(state.exits?.p1).toBeUndefined();
    expect(state.setAside?.p1).toBeUndefined();
  });

  it('takes capped on the cue are not blow-ups', () => {
    let state = bronzeOn(undefined, 'a', 0);
    const cued = plan.tasks.find((t) => t.passageId === 'b' && t.mode === 'cued' && !t.rhythm);
    const capped = { ...result(0), criteria: { completeness: 0, cleanliness: 0, placement: 0 }, cueCapped: true,
      diagnostics: { expected_notes: 16, matched_notes: 0, wrong_notes: 0, missed_notes: 16 } };
    state = play(play(state, cued, capped, 1), cued, capped, 2);
    expect(state.exits).toBeUndefined();
    expect(state.evidence.at(-1).result.cueCapped).toBe(true);
  });

  it('a gap of 15 minutes starts a new sitting', () => {
    let state = play(undefined, stepOf('b'), rough, 0);
    expect(sittingMinutes(state.evidence, DAY, at(5))).toBe(5);
    expect(sittingMinutes(state.evidence, DAY, at(20))).toBe(0);
    state = play(state, stepOf('b'), rough, 20);
    expect(winOf(state)).toBeNull();
  });

  it('one exit per sitting: the next miss does not exit again', () => {
    let state = play(play(undefined, stepOf('b'), blown, 1), stepOf('b'), blown, 2);
    const first = state.exits.b;
    state = play(state, stepOf('a'), blown, 3);
    expect(state.exits.a).toBeUndefined();
    expect(state.exits.b).toBe(first);
  });

  it('a fall-budget style exit restarts the sitting: re-selecting the unit and missing once does not exit again', () => {
    let state = bronzeOn(undefined, 'a', 0);
    state = { ...state, listened: { b: { dayKey: DAY, key: stepOf('b').key, misses: 1 } } };
    state = play(state, stepOf('b'), rough, 12);
    expect(state.exits.b.dayKey).toBe(DAY);
    state = applyCoachEvent(state, { id: 'sel-b', type: 'selection', task: stepOf('b') }, { plan, now: at(13), dayKey: DAY });
    state = play(state, stepOf('b'), rough, 13);
    expect(state.exits?.b).toBeUndefined();
  });

  it('selecting another unit clears a win that sits on a unit the exit was not for', () => {
    let state = bronzeOn(undefined, 'a', 0);
    state = play(play(state, stepOf('b'), blown, 1), stepOf('b'), blown, 2);
    expect(winOf(state).passageId).toBe('a');
    state = applyCoachEvent(state, { id: 'sel-a', type: 'selection', task: stepOf('a') }, { plan, now: at(3), dayKey: DAY });
    expect(winOf(state)).toBeNull();
  });

  it('the projection shows a win owned by another unit', () => {
    let state = bronzeOn(undefined, 'a', 0);
    state = play(play(state, stepOf('b'), blown, 1), stepOf('b'), blown, 2);
    const shown = projectCoach({ plan, state, dayKey: DAY });
    expect(shown.win.key).toBe(state.exits.b.win.key);
    expect(shown.win.passageId).toBe('a');
  });
});
