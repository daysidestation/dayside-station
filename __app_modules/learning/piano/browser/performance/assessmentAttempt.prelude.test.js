import { describe, expect, it } from 'vitest';
import {
  compileAssessmentExpectation, createAssessmentAttempt, finalizeAssessmentAttempt, observeAssessment, startAssessmentAttempt,
} from './assessmentAttempt.js';

const C = 60; const D = 62; const E = 64; const F = 65; const G = 67; const A = 69; const B = 71; const BFLAT = 70; const HIGH_C = 72;

const make = (prelude, targets) => startAssessmentAttempt(createAssessmentAttempt({
  expectation: compileAssessmentExpectation({
    source: { kind: 'score', id: 'prelude' },
    events: targets.map((midi, index) => ({ id: `e${index + 1}`, spanId: 'measure:1', notes: [{ midi, part: 'rh' }] })),
  }),
  prelude: prelude.map((midi) => ({ midis: [midi] })),
}), { time: 1000 });

const playAll = (attempt, midis) => midis.reduce((state, midi, index) => observeAssessment(state, { midi, time: 1100 + index * 100 }).attempt, attempt);

describe('ungraded prelude', () => {
  it('run-up notes before the first hit are ignored, not wrong', () => {
    const done = playAll(make([C, D, E], [F, G]), [C, D, E, F, G]);
    const { result } = finalizeAssessmentAttempt(done);
    expect(done.status).toBe('completed');
    expect(result.diagnostics.wrong_notes).toBe(0);
    expect(done.ignored.filter((entry) => entry.reason === 'prelude')).toHaveLength(3);
    expect(result.notes.every((row) => row.wrong.length === 0)).toBe(true);
  });

  it('prelude ends at the first target hit', () => {
    const state = playAll(make([C, D, E], [F, G]), [D, E, F, C]);
    expect(state.wrong).toHaveLength(1);
    expect(state.wrong[0].midi).toBe(C);
  });

  it('mid run-up, a pitch that is also the target first note stays prelude', () => {
    const done = playAll(make([G, A, G, B], [G, HIGH_C]), [G, A, G, B, G, HIGH_C]);
    const { result } = finalizeAssessmentAttempt(done);
    expect(done.wrong).toHaveLength(0);
    expect(result.diagnostics.wrong_notes).toBe(0);
    expect(Object.keys(done.hits)).toHaveLength(2);
    expect(done.status).toBe('completed');
  });

  it('a first press that is the target first note is a hit when the run does not continue', () => {
    const done = playAll(make([G, A, G, B], [G, HIGH_C]), [G, HIGH_C]);
    expect(done.wrong).toHaveLength(0);
    expect(done.status).toBe('completed');
  });

  it('G A C: the real first note stays a hit, the stray A is forgiven, C is a hit', () => {
    const done = playAll(make([G, A, G, B], [G, HIGH_C]), [G, A, HIGH_C]);
    expect(done.wrong).toHaveLength(0);
    expect(done.status).toBe('completed');
    expect(Object.keys(done.hits)).toHaveLength(2);
  });

  it('start exactly at the target, an ordinary mistake, then continue: the first note stays a hit', () => {
    const done = playAll(make([G, A, G, B], [G, HIGH_C, E]), [G, D, HIGH_C, E]);
    expect(done.wrong.map((w) => w.midi)).toEqual([D]);
    expect(Object.keys(done.hits)).toHaveLength(3);
    expect(done.status).toBe('completed');
  });

  it('a wrong note that follows neither is wrong', () => {
    const state = playAll(make([C, D], [E]), [C, BFLAT]);
    expect(state.wrong).toHaveLength(1);
    expect(state.wrong[0].midi).toBe(BFLAT);
  });

  it('no prelude behaves as before', () => {
    const state = playAll(make([], [F, G]), [C]);
    expect(state.wrong).toHaveLength(1);
  });
});
