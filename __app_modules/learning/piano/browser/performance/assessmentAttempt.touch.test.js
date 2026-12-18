import { describe, expect, it } from 'vitest';
import {
  compileAssessmentExpectation, createAssessmentAttempt, finalizeAssessmentAttempt, observeAssessment, startAssessmentAttempt, touchSummary, TOUCH_LIMIT,
} from './assessmentAttempt.js';

const make = () => startAssessmentAttempt(createAssessmentAttempt({
  expectation: compileAssessmentExpectation({
    source: { kind: 'chart', id: 'touch' },
    events: [
      { id: 'e1', spanId: 'measure:1', notes: [{ midi: 64, part: 'rh' }] },
      { id: 'e2', spanId: 'measure:1', notes: [{ midi: 66, part: 'rh' }] },
      { id: 'e3', spanId: 'measure:2', notes: [{ midi: 48, part: 'lh' }] },
    ],
  }),
}), { time: 1000 });
const play = (attempt, midi, time, velocity) => observeAssessment(attempt, { midi, time, velocity }).attempt;

describe('touch summary (how the keys were pressed)', () => {
  it('summarises gaps, near-simultaneous presses and velocity at the start and the end', () => {
    let a = make();
    a = play(a, 64, 1000, 90);
    a = play(a, 65, 1010, 80);
    a = play(a, 66, 1500, 70);
    a = play(a, 48, 2000, 40);
    const { touch } = finalizeAssessmentAttempt(a).result;
    expect(touch).toEqual({ presses: 4, medianGapMs: 490, simultaneousShare: 0.33, velocityStart: 85, velocityEnd: 55 });
  });

  it('is absent when the caller sends no velocity (games, older callers)', () => {
    let a = make();
    a = play(a, 64, 1100);
    a = play(a, 66, 1500);
    a = play(a, 48, 2000);
    expect(finalizeAssessmentAttempt(a).result).not.toHaveProperty('touch');
    expect(a.touches).toBeUndefined();
  });

  it('ignores presses before the start and keeps at most TOUCH_LIMIT', () => {
    const prepared = createAssessmentAttempt({ expectation: compileAssessmentExpectation({ source: { kind: 'chart', id: 't' }, events: [{ id: 'e1', notes: [{ midi: 60 }] }] }) });
    expect(observeAssessment(prepared, { midi: 61, time: 1, velocity: 50 }).attempt.touches).toBeUndefined();
    let a = make();
    for (let i = 0; i < TOUCH_LIMIT + 10; i += 1) a = play(a, 30, 1000 + i * 100, 60);
    expect(a.touches).toHaveLength(TOUCH_LIMIT);
  });

  it('touchSummary of fewer than two presses has no gaps', () => {
    expect(touchSummary([{ t: 0, v: 50 }])).toEqual({ presses: 1, medianGapMs: null, simultaneousShare: null, velocityStart: 50, velocityEnd: 50 });
    expect(touchSummary([])).toBeNull();
  });
});
