import { describe, expect, it } from 'vitest';
import { OLD_SILVER_POLICY } from './__fixtures__/oldSilverPolicy.mjs';
import { applyCoachEvent, createCoachPlan } from './learnCoach.mjs';

describe('evidence keeps the per-note log', () => {
  it('evidence entry keeps notes and assisted', () => {
    const plan = createCoachPlan({ scoreId: 'files:t.mxl', fingerprint: 'c', segments: [{ id: 'tail', inMeasure: 5, outMeasure: 8, playableParts: ['rh', 'lh'] }],
      tempoMap: [{ onsetQuarter: 0, bpm: 50 }], certification: OLD_SILVER_POLICY });
    const notes = [{ eventId: 'e1', measure: 5, part: 'rh', expected: [60], wrong: [61], waitMs: 900, revealed: true }];
    const result = { status: 'completed', inputContractVersion: 'onsets-v1', criteria: { completeness: 1, cleanliness: 0.9, placement: 0.9 },
      diagnostics: { expected_notes: 1, matched_notes: 1, wrong_notes: 1, missed_notes: 0 }, spans: {}, notes, assisted: true };
    const state = applyCoachEvent(undefined, { id: 'n1', type: 'outcome', task: plan.tasks[0], result }, { plan, now: '2026-12-01T12:00:00Z', dayKey: '2026-12-01' });
    const entry = state.evidence.at(-1);
    expect(entry.result.notes).toEqual(notes);
    expect(entry.assisted).toBe(true);
  });
});
