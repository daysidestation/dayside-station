import { describe, expect, it } from 'vitest';
import { OLD_SILVER_POLICY } from './__fixtures__/oldSilverPolicy.mjs';
import { applyCoachEvent, createCoachPlan, repeatedSpot, sameSpotDrill, MAX_DRILL_DEPTH, SAME_SPOT_MISSES } from './learnCoach.mjs';

const DAY = '2026-12-17';
const plan = createCoachPlan({ scoreId: 'files:s.mxl', fingerprint: 's', certification: OLD_SILVER_POLICY, tempoMap: [{ onsetQuarter: 0, bpm: 80 }],
  segments: [{ id: 'tail', inMeasure: 0, outMeasure: 7, playableParts: ['rh', 'lh'] }] });
const step = plan.tasks.find((task) => task.passageId === 'tail' && task.parts.length === 2 && task.mode === 'free' && !task.assist);
let n = 0;
const miss = ({ notes, bars = [], hand = 'lh' } = {}) => ({
  status: 'completed', inputContractVersion: 'onsets-v1', criteria: { completeness: 0.8, cleanliness: 0.5, placement: 0.9 },
  diagnostics: { expected_notes: 16, matched_notes: 12, wrong_notes: 2, missed_notes: 2 },
  parts: { rh: { diagnostics: { expected_notes: 8, missed_notes: hand === 'rh' ? 4 : 0, wrong_notes: 0 } }, lh: { diagnostics: { expected_notes: 8, missed_notes: hand === 'lh' ? 4 : 0, wrong_notes: 0 } } },
  spans: Object.fromEntries(bars.map((bar) => [`measure:${bar}`, { diagnostics: { expected_notes: 4, missed_notes: 2, wrong_notes: 0 } }])),
  ...(notes ? { notes } : {}),
});
const row = (eventId, measure, part, { wrong = [], waitMs = 500 } = {}) => ({ eventId, measure, part, expected: [60], wrong, waitMs, revealed: false });
const play = (state, task, result) => applyCoachEvent(state, { id: `s${n += 1}`, type: 'outcome', task, result }, { plan, now: `${DAY}T12:00:00Z`, dayKey: DAY });
const slot = (state) => state.resume ?? state.goldResume;

describe('repeatedSpot', () => {
  it('the first event wrong or missing in both takes, in the hand that carries it', () => {
    const a = { result: { notes: [row('e1', 1, 'rh'), row('e2', 2, 'lh', { wrong: [61] })] } };
    const b = { result: { notes: [row('e1', 1, 'rh'), row('e2', 2, 'lh', { waitMs: null })] } };
    expect(repeatedSpot(a, b)).toEqual({ eventId: 'e2', measure: 2, part: 'lh', midis: [60] });
  });
  it('is null for different spots, assisted takes and malformed evidence', () => {
    const a = { result: { notes: [row('e1', 1, 'rh', { wrong: [61] })] } };
    const b = { result: { notes: [row('e2', 2, 'rh', { wrong: [61] })] } };
    expect(repeatedSpot(a, b)).toBeNull();
    expect(repeatedSpot({ ...a, assisted: true }, a)).toBeNull();
    expect(repeatedSpot(null, a)).toBeNull();
    expect(repeatedSpot({}, {})).toBeNull();
  });
});

describe('the hand of a spot is read from that bar', () => {
  const d = (missed) => ({ diagnostics: { expected_notes: 4, missed_notes: missed, wrong_notes: 0 } });
  const take = (notes) => ({ task: { parts: ['rh', 'lh'] }, result: { notes,
    parts: { rh: d(9), lh: d(1) },
    spans: { 'measure:2': { diagnostics: { missed_notes: 3 }, parts: { rh: d(0), lh: d(3) } }, 'measure:5': { diagnostics: { missed_notes: 9 }, parts: { rh: d(9), lh: d(0) } } } } });
  it('a split-chord spot takes the hand the bar\'s span names, not the take\'s heavier hand', () => {
    const notes = [{ eventId: 'e2', measure: 2, part: null, expected: [48, 67], wrong: [], waitMs: null, revealed: false }];
    expect(repeatedSpot(take(notes), take(notes))).toMatchObject({ measure: 2, part: 'lh' });
  });
  it('the red-bar fallback reads the lowest bar\'s span parts too', () => {
    expect(repeatedSpot(take(undefined), take(undefined))).toMatchObject({ measure: 2, part: 'lh' });
  });
});

describe('the same spot twice', () => {
  it('is two misses', () => expect(SAME_SPOT_MISSES).toBe(2));

  it('two misses with the same wrong note → same-spot drill on that bar and hand, no fall charged', () => {
    const notes = [row('e1', 1, 'rh'), row('e5', 3, 'lh', { wrong: [61] })];
    let state = play(undefined, step, miss({ notes }));
    state = play(state, step, miss({ notes }));
    expect(slot(state)).toMatchObject({ reason: 'same-spot', label: 'This spot, slowly', range: { start: 3, end: 3 }, parts: ['lh'],
      leadInBars: 1, listenFirst: true, litNotes: [{ measure: 3, part: 'lh', midis: [60] }], depth: 1, parent: { key: step.key } });
    expect(slot(state).leadIn).toBeUndefined();
    expect(state.falls ?? {}).toEqual({});
    expect(state.listened ?? {}).toEqual({});
  });

  it('old evidence without notes falls back to identical red bars, the lowest bar, the heavier hand', () => {
    let state = play(undefined, step, miss({ bars: [2, 4], hand: 'rh' }));
    state = play(state, step, miss({ bars: [2, 4], hand: 'rh' }));
    expect(slot(state)).toMatchObject({ reason: 'same-spot', range: { start: 2, end: 2 }, parts: ['rh'], litNotes: [] });
  });

  // Evidence shaped like a real pre-deploy state: spans and parts, no `notes` key at all, no wrapper.
  it('pre-deploy evidence: identical red bars twice → a same-spot drill, no fall charged', () => {
    let state = play(undefined, step, miss({ bars: [1, 3] }));
    state = play(state, step, miss({ bars: [1, 3] }));
    expect(state.evidence.every((item) => !('notes' in item.result) || item.result.notes === undefined)).toBe(true);
    expect(slot(state)).toMatchObject({ reason: 'same-spot', range: { start: 1, end: 1 } });
    expect(state.falls ?? {}).toEqual({});
  });

  it('pre-deploy evidence: every bar red → the old recovery runs', () => {
    let state = play(undefined, step, miss({ bars: [0, 1, 2, 3, 4, 5, 6, 7] }));
    state = play(state, step, miss({ bars: [0, 1, 2, 3, 4, 5, 6, 7] }));
    expect(slot(state)?.reason).not.toBe('same-spot');
    expect(slot(state)?.depth).toBeGreaterThan(0);
  });

  it('pre-deploy evidence: different red bars → the old recovery runs', () => {
    let state = play(undefined, step, miss({ bars: [1] }));
    state = play(state, step, miss({ bars: [4] }));
    expect(slot(state)?.reason).not.toBe('same-spot');
  });

  it('different red spots → the existing recovery runs', () => {
    let state = play(undefined, step, miss({ bars: [2] }));
    state = play(state, step, miss({ bars: [5] }));
    expect(slot(state)?.reason).not.toBe('same-spot');
    let other = play(undefined, step, miss({ notes: [row('e1', 1, 'rh', { wrong: [61] })] }));
    other = play(other, step, miss({ notes: [row('e2', 2, 'rh', { wrong: [61] })] }));
    expect(slot(other)?.reason).not.toBe('same-spot');
  });

  it('never throws on evidence with no spans or notes', () => {
    const bare = { status: 'completed', criteria: { completeness: 0.2, cleanliness: 0.2, placement: 0.2 }, diagnostics: { expected_notes: 8, matched_notes: 1 } };
    let state = play(undefined, step, bare);
    expect(() => { state = play(state, step, bare); }).not.toThrow();
  });

  it('the same spot missed again after its same-spot drill → takeExit, the win offered', () => {
    const notes = [row('e5', 3, 'lh', { wrong: [61] })];
    let state = play(undefined, step, miss({ notes }));
    state = play(state, step, miss({ notes }));
    expect(slot(state).reason).toBe('same-spot');
    // The drill is played (two clean takes hand back to its parent); the spot is missed again.
    const clean = { status: 'completed', criteria: { completeness: 1, cleanliness: 1, placement: 1 }, diagnostics: { expected_notes: 4, matched_notes: 4 }, spans: {} };
    state = play(play(state, slot(state), clean), slot(state), clean);
    expect(slot(state).key).toBe(step.key);
    state = play(state, step, miss({ notes }));
    expect(state.exits.tail.win).toMatchObject({ reason: 'win' });
    expect(state.setAside.tail).toBe(DAY);
  });

  it('at the deepest level it stands in for that drill under the same parent', () => {
    const deep = { ...step, depth: MAX_DRILL_DEPTH, parent: { ...step, depth: MAX_DRILL_DEPTH - 1 } };
    const drill = sameSpotDrill(plan, deep, { eventId: 'e1', measure: 1, part: 'rh' }, 'revealed-twice');
    expect(drill.depth).toBe(MAX_DRILL_DEPTH);
    expect(drill.parent).toBe(deep.parent);
    expect(drill.reason).toBe('revealed-twice');
  });
});
