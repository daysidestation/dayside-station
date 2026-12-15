import { describe, expect, it } from 'vitest';
import { assessmentVerdicts, liveWrongVerdicts } from './timedVerdicts.js';

const events = [60, 62, 64].map((midi, i) => ({ id: `e${i}`, notes: [{ id: `n${i}`, midi }] }));
const wrongsOf = (verdicts) => [...verdicts].flatMap(([index, byMidi]) => (
  [...byMidi.values()].filter((v) => v.state === 'wrong').map((v) => [index, v.midi])
));

describe('liveWrongVerdicts — the staff shows the mistake just made, not every one', () => {
  it('keeps only the latest wrong pitch when several were played at one note', () => {
    const snapshot = {
      expectation: { events },
      hits: { n0: { time: 100 } },
      wrong: [
        { midi: 65, time: 200, eventId: 'e1' },
        { midi: 67, time: 210, eventId: 'e1' },
        { midi: 69, time: 220, eventId: 'e1' },
      ],
    };
    expect(wrongsOf(assessmentVerdicts(snapshot))).toHaveLength(3);
    expect(wrongsOf(liveWrongVerdicts(assessmentVerdicts(snapshot), snapshot))).toEqual([[1, 69]]);
  });

  it('drops wrongs charged to earlier notes once a later wrong is played', () => {
    const snapshot = {
      expectation: { events },
      hits: {},
      wrong: [{ midi: 70, time: 100, eventId: 'e0' }, { midi: 71, time: 300, eventId: 'e1' }],
    };
    expect(wrongsOf(liveWrongVerdicts(assessmentVerdicts(snapshot), snapshot))).toEqual([[1, 71]]);
  });

  it('clears the ghost once a right note answers it', () => {
    const snapshot = {
      expectation: { events },
      hits: { n0: { time: 100 }, n1: { time: 400 } },
      wrong: [{ midi: 65, time: 200, eventId: 'e1' }],
    };
    const live = liveWrongVerdicts(assessmentVerdicts(snapshot), snapshot);
    expect(wrongsOf(live)).toEqual([]);
    // The right-note verdicts are untouched.
    expect(live.get(0).get(60)).toEqual({ state: 'hit' });
    expect(live.get(1).get(62)).toEqual({ state: 'hit' });
  });

  it('never mutates the record it was handed', () => {
    const snapshot = {
      expectation: { events },
      hits: {},
      wrong: [{ midi: 65, time: 1, eventId: 'e0' }, { midi: 66, time: 2, eventId: 'e0' }],
    };
    const recorded = assessmentVerdicts(snapshot);
    liveWrongVerdicts(recorded, snapshot);
    expect(wrongsOf(recorded)).toHaveLength(2);
  });

  it('drops an event whose only entry was a superseded wrong', () => {
    const snapshot = {
      expectation: { events },
      hits: {},
      wrong: [{ midi: 70, time: 1, eventId: 'e0' }, { midi: 71, time: 2, eventId: 'e2' }],
    };
    const live = liveWrongVerdicts(assessmentVerdicts(snapshot), snapshot);
    expect(live.has(0)).toBe(false);
    expect(wrongsOf(live)).toEqual([[2, 71]]);
  });

  it('a ghost goes once the cursor has moved past its beat, hit or no hit (a timed beat lapsing)', () => {
    const snapshot = {
      expectation: { events },
      hits: { n0: { time: 100 } },
      wrong: [{ midi: 65, time: 200, eventId: 'e1' }],
      lapsed: ['n1'],
    };
    const recorded = assessmentVerdicts(snapshot);
    expect(wrongsOf(liveWrongVerdicts(recorded, snapshot, { cursorIndex: 1 }))).toEqual([[1, 65]]);
    const moved = liveWrongVerdicts(recorded, snapshot, { cursorIndex: 2 });
    expect(wrongsOf(moved)).toEqual([]);
    expect(moved.get(1).get(62)).toEqual({ state: 'lapsed' });
  });

  it('a wrong with no time of its own is still cleared, by the cursor moving on', () => {
    const snapshot = {
      expectation: { events },
      hits: { n0: { time: 100 }, n1: { time: 400 } },
      wrong: [{ midi: 65, eventId: 'e1' }],
    };
    const recorded = assessmentVerdicts(snapshot);
    expect(wrongsOf(liveWrongVerdicts(recorded, snapshot, { cursorIndex: 1 }))).toEqual([[1, 65]]);
    expect(wrongsOf(liveWrongVerdicts(recorded, snapshot, { cursorIndex: 2 }))).toEqual([]);
  });

  it('the latest is the last one recorded, even when a later one carries no time', () => {
    const snapshot = {
      expectation: { events },
      hits: {},
      wrong: [{ midi: 65, time: 200, eventId: 'e1' }, { midi: 66, eventId: 'e1' }],
    };
    expect(wrongsOf(liveWrongVerdicts(assessmentVerdicts(snapshot), snapshot, { cursorIndex: 1 }))).toEqual([[1, 66]]);
  });

  it('passes a missing record through', () => {
    expect(liveWrongVerdicts(null, {})).toBeNull();
  });
});
