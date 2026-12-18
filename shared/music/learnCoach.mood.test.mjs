import { describe, expect, it } from 'vitest';
import { OLD_SILVER_POLICY } from './__fixtures__/oldSilverPolicy.mjs';
import { applyCoachEvent, createCoachPlan, sittingTakes } from './learnCoach.mjs';
import { applyMoodJudgement } from './learnMood.mjs';

const DAY = '2026-12-18';
const at = (minute) => `${DAY}T10:${String(minute).padStart(2, '0')}:00Z`;
const plan = createCoachPlan({ scoreId: 'files:m.mxl', fingerprint: 'm', certification: OLD_SILVER_POLICY, tempoMap: [{ onsetQuarter: 0, bpm: 90 }],
  segments: [{ id: 'a', inMeasure: 0, outMeasure: 3, playableParts: ['rh', 'lh'] }, { id: 'b', inMeasure: 4, outMeasure: 7, playableParts: ['rh', 'lh'] }] });
const result = (cleanliness) => ({ status: 'completed', inputContractVersion: 'onsets-v1', notes: [],
  criteria: { completeness: 1, cleanliness, placement: 1 }, diagnostics: { expected_notes: 16, matched_notes: 16, wrong_notes: cleanliness < 1 ? 3 : 0, missed_notes: 0 } });
const good = result(1);
const rough = result(0.6);
let n = 0;
const play = (state, task, res, minute) => applyCoachEvent(state, { id: `m${n += 1}`, type: 'outcome', task, result: res }, { plan, now: at(minute), dayKey: DAY });
const stepOf = (id) => plan.tasks.find((t) => t.passageId === id && t.parts.length === 2 && t.mode === 'free' && !t.assist);
const checkOf = (id) => plan.tasks.find((t) => t.passageId === id && t.assist === 'none' && t.unitKind);
const winOf = (state) => Object.values(state.exits ?? {}).map((e) => e.win).find(Boolean) ?? null;
const judged = (state, label, minute, over = {}) => applyMoodJudgement(state, { label, confidence: 0.8, at: at(minute), dayKey: DAY,
  basis: state.evidence.at(-1).id, takes: state.evidence.length, acts: ['frustrated', 'disengaged'].includes(label), ...over });
// A bronze unit, then a short rough patch on the next one (no deterministic exit yet).
const setUp = () => {
  let state = play(play(undefined, checkOf('a'), good, 0), checkOf('a'), good, 0);
  state = play(state, stepOf('b'), rough, 1);
  return state;
};
const earned = (state) => ({ achievements: state.achievements, counts: state.counts, silverBar: state.silverBar });

describe('the coach acts on a fresh mood judgement (frustrated / disengaged → end on a win sooner)', () => {
  for (const label of ['frustrated', 'disengaged']) {
    it(`${label}: the next missed take ends the unit on a win, and nothing earned moves`, () => {
      const base = setUp();
      const without = play(base, stepOf('b'), rough, 2);
      expect(winOf(without)).toBeNull();
      n -= 1;
      const withMood = play(judged(base, label, 1), stepOf('b'), rough, 2);
      expect(winOf(withMood)).toMatchObject({ reason: 'win', passageId: 'a' });
      expect(withMood.setAside.b).toBe(DAY);
      expect(earned(withMood)).toEqual(earned(without));
      expect(withMood.mood).toMatchObject({ label, acted: at(2) });
    });
  }

  it('a pass is never interrupted, and the mood waits for a miss', () => {
    const state = play(judged(setUp(), 'frustrated', 1), stepOf('b'), good, 2);
    expect(winOf(state)).toBeNull();
    expect(state.mood.acted).toBeUndefined();
  });

  it('flowing and trying change nothing', () => {
    for (const label of ['flowing', 'trying']) {
      const state = play(judged(setUp(), label, 1), stepOf('b'), rough, 2);
      expect(winOf(state)).toBeNull();
    }
  });

  it('a stale, low-confidence or other-day judgement changes nothing', () => {
    expect(winOf(play(judged(setUp(), 'frustrated', 1, { at: `${DAY}T09:51:00Z` }), stepOf('b'), rough, 2))).toBeNull();
    expect(winOf(play(judged(setUp(), 'frustrated', 1, { acts: false }), stepOf('b'), rough, 2))).toBeNull();
    expect(winOf(play(judged(setUp(), 'frustrated', 1, { dayKey: '2026-12-17' }), stepOf('b'), rough, 2))).toBeNull();
  });

  it('acts once: after the win, the same judgement no longer ends anything', () => {
    let state = play(judged(setUp(), 'frustrated', 1), stepOf('b'), rough, 2);
    state = play(state, winOf(state), good, 3);
    state = applyCoachEvent(state, { id: 'pick-b', type: 'selection', task: stepOf('b') }, { plan, now: at(3), dayKey: DAY });
    state = play(state, stepOf('b'), rough, 4);
    expect(winOf(state)).toBeNull();
  });

  it('sittingTakes is exported: the takes since the last end-on-a-win', () => {
    expect(sittingTakes(setUp().evidence, DAY, at(2))).toHaveLength(3);
    let state = play(judged(setUp(), 'frustrated', 1), stepOf('b'), rough, 2);
    state = play(state, stepOf('a'), rough, 3);
    expect(sittingTakes(state.evidence, DAY, at(3))).toHaveLength(1);
  });
});
