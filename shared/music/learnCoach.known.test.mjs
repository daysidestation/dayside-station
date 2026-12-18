import { describe, expect, it } from 'vitest';
import { OLD_SILVER_POLICY } from './__fixtures__/oldSilverPolicy.mjs';
import { applyCoachEvent, createCoachPlan, projectCoach, knownUnit, knownTask, oneHandTask } from './learnCoach.mjs';

const DAY = '2026-12-17';
const NOW = `${DAY}T10:00:00Z`;
const plan = createCoachPlan({ scoreId: 'files:k.mxl', fingerprint: 'k', certification: OLD_SILVER_POLICY, tempoMap: [{ onsetQuarter: 0, bpm: 90 }],
  segments: [{ id: 'a', inMeasure: 0, outMeasure: 3, playableParts: ['rh', 'lh'] }, { id: 'b', inMeasure: 4, outMeasure: 7, playableParts: ['rh', 'lh'] }] });
const result = (cleanliness) => ({ status: 'completed', inputContractVersion: 'onsets-v1', notes: [],
  criteria: { completeness: 1, cleanliness, placement: 1 }, diagnostics: { expected_notes: 16, matched_notes: 16, wrong_notes: 0, missed_notes: 0 } });
let n = 0;
const ev = (state, payload, now = NOW) => applyCoachEvent(state, { id: `k${n += 1}`, ...payload }, { plan, now, dayKey: DAY });
const play = (state, task, res) => ev(state, { type: 'outcome', task, result: res });
const checkOf = (id) => plan.tasks.find((t) => t.passageId === id && t.assist === 'none' && t.unitKind);
const view = (state) => projectCoach({ plan, state, dayKey: DAY });
const earned = () => play(play(undefined, checkOf('a'), result(1)), checkOf('a'), result(1));

describe('known material and one hand, from the menu', () => {
  it('a known take, passed or missed, writes no evidence, counts or falls, and keeps resume', () => {
    const resume = plan.tasks.find((t) => t.passageId === 'b' && t.parts.length === 2 && t.mode === 'free' && !t.assist);
    let state = ev(earned(), { type: 'selection', task: resume });
    const known = knownTask(plan, knownUnit(view(state)));
    expect(known).toMatchObject({ reason: 'known', passageId: 'a', mode: 'free', range: checkOf('a').range });
    expect(plan.tasks.some((t) => t.key === known.key)).toBe(false);
    const before = JSON.parse(JSON.stringify(state));
    const selected = ev(state, { type: 'selection', task: known });
    expect(selected).toEqual(before);
    for (const res of [result(1), result(0.2), result(0.2)]) {
      const after = play(state, known, res);
      expect(after.evidence).toEqual(before.evidence);
      expect(after.counts).toEqual(before.counts);
      expect(after.falls).toEqual(before.falls);
      expect(after.achievements).toEqual(before.achievements);
      expect(after.resume).toEqual(before.resume);
      expect(after.exits).toEqual(before.exits);
      state = after;
    }
  });

  it('with nothing earned there is no known unit; once earned it is the latest', () => {
    expect(knownUnit(view(undefined))).toBeNull();
    expect(knownUnit(view(earned())).id).toBe('a');
  });

  it('a one-hand entry is a hands-warm-up take of the current bars, offered only for both-hands bars', () => {
    const both = plan.tasks.find((t) => t.passageId === 'b' && t.parts.length === 2 && t.mode === 'free' && !t.assist);
    const right = oneHandTask(plan, both, 'rh');
    expect(right).toMatchObject({ reason: 'hands-warm-up', parts: ['rh'], passageId: 'b', range: both.range, label: 'Right hand only' });
    expect(oneHandTask(plan, right, 'rh')).toBeNull();
    expect(oneHandTask(plan, right, 'lh')).toMatchObject({ parts: ['lh'], range: both.range });
    expect(oneHandTask(plan, both, 'x')).toBeNull();
    const state = play(undefined, right, result(1));
    expect(state.evidence).toEqual([]);
    expect(state.handWarmups).toEqual({ b: { dayKey: DAY, parts: ['rh'] } });
  });
});
