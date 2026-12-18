import { describe, expect, it } from 'vitest';
import {
  compileAssessmentExpectation, createAssessmentAttempt, finalizeAssessmentAttempt, markRevealed, observeAssessment, startAssessmentAttempt,
} from './assessmentAttempt.js';

const make = () => startAssessmentAttempt(createAssessmentAttempt({
  expectation: compileAssessmentExpectation({
    source: { kind: 'chart', id: 'notes' },
    events: [
      { id: 'e1', spanId: 'measure:1', notes: [{ midi: 64, part: 'rh' }] },
      { id: 'e2', spanId: 'measure:1', notes: [{ midi: 66, part: 'rh' }] },
      { id: 'e3', spanId: 'measure:2', notes: [{ midi: 48, part: 'lh' }] },
    ],
  }),
}), { time: 1000 });
const play = (attempt, midi, time) => observeAssessment(attempt, { midi, time }).attempt;

describe('per-note log', () => {
  it('one row per expected event with the wrong pitches attributed to it', () => {
    let a = make();
    a = play(a, 64, 1500);
    a = play(a, 65, 2000);
    a = play(a, 66, 2600);
    a = play(a, 48, 3000);
    const { notes } = finalizeAssessmentAttempt(a).result;
    expect(notes).toHaveLength(3);
    expect(notes[1]).toMatchObject({ eventId: 'e2', measure: 1, part: 'rh', expected: [66], wrong: [65], revealed: false, waitMs: 1100 });
    expect(Number.isFinite(notes[1].waitMs)).toBe(true);
    expect(notes[2]).toMatchObject({ measure: 2, part: 'lh', wrong: [] });
  });

  it('markRevealed sets revealed and result.assisted', () => {
    let a = make();
    a = markRevealed(a, 'e1');
    expect(a.revealed).toEqual({ e1: true });
    a = play(play(play(a, 64, 1500), 66, 2000), 48, 2500);
    const { result } = finalizeAssessmentAttempt(a);
    expect(result.assisted).toBe(true);
    expect(result.notes[0].revealed).toBe(true);
    expect(result.notes[1].revealed).toBe(false);
  });

  it('no reveal means no assisted key', () => {
    const a = play(play(play(make(), 64, 1500), 66, 2000), 48, 2500);
    expect('assisted' in finalizeAssessmentAttempt(a).result).toBe(false);
  });
});

describe('a take ended by the stall', () => {
  it('marks the note it stalled at, and only that one', () => {
    let a = play(make(), 64, 1500);
    a = { ...a, stalled: true };
    const { notes } = finalizeAssessmentAttempt(a).result;
    expect(notes.map((note) => note.stalled === true)).toEqual([false, true, false]);
    expect(notes[1]).toMatchObject({ eventId: 'e2', measure: 1, part: 'rh', expected: [66], wrong: [] });
  });
  it('a take not ended by the stall marks nothing', () => {
    const { notes } = finalizeAssessmentAttempt(play(make(), 64, 1500)).result;
    expect(notes.some((note) => 'stalled' in note)).toBe(false);
  });
});
