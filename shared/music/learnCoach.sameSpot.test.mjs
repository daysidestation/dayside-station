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
  it('the first event played wrong in both takes, in the hand that carries it', () => {
    const a = { result: { notes: [row('e1', 1, 'rh'), row('e2', 2, 'lh', { wrong: [61] })] } };
    const b = { result: { notes: [row('e1', 1, 'rh'), row('e2', 2, 'lh', { wrong: [62] })] } };
    expect(repeatedSpot(a, b)).toEqual({ eventId: 'e2', measure: 2, part: 'lh', midis: [60] });
  });
  it('a note never reached is no spot: two takes that both stopped short share nothing', () => {
    const a = { result: { notes: [row('e1', 1, 'rh'), row('e2', 2, 'lh', { wrong: [61] }), row('e3', 3, 'lh', { waitMs: null }), row('e4', 4, 'rh', { waitMs: null })] } };
    const b = { result: { notes: [row('e1', 1, 'rh'), row('e2', 2, 'lh'), row('e3', 3, 'lh', { waitMs: null }), row('e4', 4, 'rh', { waitMs: null })] } };
    expect(repeatedSpot(a, b)).toBeNull();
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
    const notes = [{ eventId: 'e2', measure: 2, part: null, expected: [48, 67], wrong: [50], waitMs: 900, revealed: false }];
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

// Real-shaped note logs (final review I1/I5/I7/I8): a row for every event of the take, the unreached tail with no wait.
// 16 events, two a bar (bars 0-7), alternating hands. `stop`: the first event never completed; `wrongAt`: events with a wrong key.
const log = ({ stop = 16, wrongAt = [] } = {}) => Array.from({ length: 16 }, (_, i) => ({
  eventId: `e${i}`, measure: Math.floor(i / 2), part: i % 2 ? 'lh' : 'rh', expected: [60 + i],
  wrong: wrongAt.includes(i) ? [61 + i] : [], waitMs: i < stop ? 500 : null, revealed: false }));
const partial = (notes, completeness = 0.5) => ({ ...miss({ notes }), criteria: { completeness, cleanliness: 0.5, placement: 0.9 } });
const clean = { status: 'completed', inputContractVersion: 'onsets-v1', criteria: { completeness: 1, cleanliness: 1, placement: 1 }, diagnostics: { expected_notes: 4, matched_notes: 4 }, spans: {}, notes: [] };

describe('same spot: only notes reached and played wrong (I1)', () => {
  it('two unfinished takes that stopped at different notes are no same spot', () => {
    let state = play(undefined, step, partial(log({ stop: 4 })));
    state = play(state, step, partial(log({ stop: 11 })));
    expect(slot(state)?.reason).not.toBe('same-spot');
    expect(slot(state)?.reason).not.toBe('revealed-twice');
  });

  it('a wrong key at note 4, then a stop at note 11: no drill on the bar the first take never reached', () => {
    let state = play(undefined, step, partial(log({ stop: 5, wrongAt: [4] })));
    state = play(state, step, partial(log({ stop: 11, wrongAt: [10] })));
    expect(slot(state)?.reason).not.toBe('same-spot');
  });

  it('the same wrong key twice in unfinished takes is still the spot', () => {
    let state = play(undefined, step, partial(log({ stop: 7, wrongAt: [6] })));
    state = play(state, step, partial(log({ stop: 9, wrongAt: [6] })));
    expect(slot(state)).toMatchObject({ reason: 'same-spot', range: { start: 3, end: 3 }, parts: ['rh'] });
  });

  it('past the drilled spot clean, a repeat elsewhere drills the new spot instead of ending the unit', () => {
    let state = play(undefined, step, partial(log({ wrongAt: [6, 10] }), 1));
    state = play(state, step, partial(log({ wrongAt: [6, 10] }), 1));
    expect(slot(state)).toMatchObject({ reason: 'same-spot', range: { start: 3, end: 3 } });
    state = play(play(state, slot(state), clean), slot(state), clean);
    expect(slot(state).key).toBe(step.key);
    // Note 6 (bar 3, drilled) now clean; note 10 (bar 5) wrong again.
    state = play(state, step, partial(log({ wrongAt: [10] }), 1));
    expect(state.exits?.tail).toBeUndefined();
    expect(slot(state)).toMatchObject({ reason: 'same-spot', range: { start: 5, end: 5 } });
  });

  it('back from the drill, a take that stops short with nothing wrong is not a repeat', () => {
    let state = play(undefined, step, partial(log({ stop: 7, wrongAt: [6] })));
    state = play(state, step, partial(log({ stop: 7, wrongAt: [6] })));
    state = play(play(state, slot(state), clean), slot(state), clean);
    state = play(state, step, partial(log({ stop: 13 })));
    expect(state.exits?.tail).toBeUndefined();
  });
});

describe('timed takes: Without the beat before same-spot (I5)', () => {
  const cued = plan.tasks.find((task) => task.passageId === 'tail' && task.parts.length === 2 && task.mode === 'cued' && !task.rhythm && !task.assist);
  const timed = (notes, completeness) => ({ ...miss({ notes }), criteria: { completeness, cleanliness: 0.8, placement: 0.5 } });

  it('two timed misses with notes missing (and the same wrong key) step to Without the beat', () => {
    let state = play(undefined, cued, timed(log({ stop: 8, wrongAt: [2] }), 0.5));
    state = play(state, cued, timed(log({ stop: 8, wrongAt: [2] }), 0.5));
    expect(slot(state)).toMatchObject({ reason: 'no-beat' });
  });

  it('an untimed step\'s spot drill stays untimed: no metronome on a free step (owner, 2026-12-18)', () => {
    const notes = [row('e1', 1, 'rh'), row('e5', 3, 'lh', { wrong: [61] })];
    let state = play(undefined, step, miss({ notes }));
    state = play(state, step, miss({ notes }));
    expect(step.mode).toBe('free');
    expect(slot(state)).toMatchObject({ reason: 'same-spot', mode: 'free' });
    expect(sameSpotDrill(plan, step, { measure: 3, part: 'lh', midis: [60] }, 'revealed-twice')).toMatchObject({ reason: 'revealed-twice', mode: 'free' });
  });

  it('a timed step\'s spot drill keeps the metronome, at 60% or slower', () => {
    const drill = sameSpotDrill(plan, { ...cued, tempoPercent: 100 }, { measure: 1, part: 'rh', midis: [60] }, 'same-spot');
    expect(drill).toMatchObject({ mode: 'metronome', tempoPercent: 60 });
  });

  it('a timed take with the notes there but the same wrong key twice is a pitch fault: same-spot', () => {
    let state = play(undefined, cued, timed(log({ wrongAt: [2] }), 0.9));
    state = play(state, cued, timed(log({ wrongAt: [2] }), 0.9));
    expect(slot(state)).toMatchObject({ reason: 'same-spot', range: { start: 1, end: 1 } });
  });
});

describe('coach evidence keeps only wrong or revealed rows (I7)', () => {
  it('the evidence entry drops the rows played right and the unreached tail; same-spot reads the trimmed rows', () => {
    let state = play(undefined, step, partial(log({ stop: 9, wrongAt: [6] })));
    expect(state.evidence.at(-1).result.notes.map((note) => note.eventId)).toEqual(['e6']);
    state = play(state, step, partial(log({ stop: 9, wrongAt: [6] })));
    expect(slot(state)).toMatchObject({ reason: 'same-spot', range: { start: 3, end: 3 }, litNotes: [{ measure: 3, part: 'rh', midis: [66] }] });
  });

  it('a clean take keeps an empty log (log present, no spot), never undefined', () => {
    const state = play(undefined, step, { ...clean, notes: log() });
    expect(state.evidence.at(-1).result.notes).toEqual([]);
  });

  it('replaying trimmed evidence as events gives the same spot and the same key-miss count', () => {
    const fSharp = createCoachPlan({ scoreId: 'files:g.mxl', fingerprint: 'g', keyFifths: 1, certification: OLD_SILVER_POLICY, tempoMap: [{ onsetQuarter: 0, bpm: 80 }],
      segments: [{ id: 'tail', inMeasure: 0, outMeasure: 7, playableParts: ['rh', 'lh'] }] });
    const gStep = fSharp.tasks.find((task) => task.passageId === 'tail' && task.parts.length === 2 && task.mode === 'free' && !task.assist);
    // F#4 asked, F4 played (a key-signature miss), plus rows played right.
    const notes = [{ eventId: 'e0', measure: 0, part: 'rh', expected: [67], wrong: [], waitMs: 400, revealed: false },
      { eventId: 'e1', measure: 1, part: 'rh', expected: [66], wrong: [65], waitMs: 900, revealed: false }];
    const go = (s, result, id) => applyCoachEvent(s, { id, type: 'outcome', task: gStep, result }, { plan: fSharp, now: `${DAY}T12:00:00Z`, dayKey: DAY });
    const live = go(go(undefined, miss({ notes }), 'r1'), miss({ notes }), 'r2');
    const replay = live.evidence.reduce((s, item) => go(s, { status: 'completed', inputContractVersion: 'onsets-v1', ...item.result }, `x-${item.id}`), undefined);
    expect(live.evidence[0].result.notes).toHaveLength(1);
    expect(replay.keyAccidentals).toEqual(live.keyAccidentals);
    expect(live.keyAccidentals.misses).toBe(2);
    expect(slot(replay)).toMatchObject({ reason: 'same-spot', range: { start: 1, end: 1 } });
    expect(slot(replay).key).toBe(slot(live).key);
  });
});

describe('every exit offers the latest earned bronze unit (I8)', () => {
  const two = createCoachPlan({ scoreId: 'files:s2.mxl', fingerprint: 's2', certification: OLD_SILVER_POLICY, tempoMap: [{ onsetQuarter: 0, bpm: 80 }],
    segments: [{ id: 'head', inMeasure: 0, outMeasure: 3, playableParts: ['rh', 'lh'] }, { id: 'tail', inMeasure: 4, outMeasure: 11, playableParts: ['rh', 'lh'] }] });
  const go = (s, task, result) => applyCoachEvent(s, { id: `b${n += 1}`, type: 'outcome', task, result }, { plan: two, now: `${DAY}T12:00:00Z`, dayKey: DAY });
  const check = two.tasks.find((task) => task.passageId === 'head' && task.assist === 'none' && task.unitKind);
  const tailStep = two.tasks.find((task) => task.passageId === 'tail' && task.parts.length === 2 && task.mode === 'free' && !task.assist);
  const tailLog = () => [{ eventId: 'e9', measure: 6, part: 'lh', expected: [50], wrong: [52], waitMs: 700, revealed: false }];

  it('the same-spot exit offers the earned unit, not the bars just failed', () => {
    let state = go(go(undefined, check, clean), check, clean);
    state = go(state, tailStep, miss({ notes: tailLog() }));
    state = go(state, tailStep, miss({ notes: tailLog() }));
    expect(slot(state).reason).toBe('same-spot');
    state = go(go(state, slot(state), clean), slot(state), clean);
    state = go(state, tailStep, miss({ notes: tailLog() }));
    expect(state.exits.tail.win).toMatchObject({ reason: 'win', passageId: 'head', range: check.range, parts: check.parts });
  });

  it('the listened exit offers the earned unit too', () => {
    let state = go(go(undefined, check, clean), check, clean);
    state = { ...state, listened: { tail: { dayKey: DAY, key: tailStep.key, misses: 1 } } };
    state = go(state, tailStep, miss({ notes: [] }));
    expect(state.exits.tail.win).toMatchObject({ passageId: 'head', range: check.range });
  });
});

// SAME-NOTE FREEZE: two takes that the stall ended at the same note, with no wrong key and no reveal there.
describe('stalled twice at the same note', () => {
  const stallLog = (stopAt, { part } = {}) => log({ stop: stopAt }).map((note, i) => (i === stopAt ? { ...note, stalled: true, ...(part !== undefined ? { part } : {}) } : note));
  const missAt = (notes) => ({ ...miss({ notes }), diagnostics: { expected_notes: 16, matched_notes: 5, wrong_notes: 0, missed_notes: 11 } });
  it('→ a stalled-twice drill of that note\'s bar and hand, the note lit, no fall', () => {
    let state = play(undefined, step, missAt(stallLog(5)));
    state = play(state, step, missAt(stallLog(5)));
    expect(slot(state)).toMatchObject({ reason: 'stalled-twice', label: 'This spot, slowly', range: { start: 2, end: 2 }, parts: ['lh'],
      listenFirst: true, litNotes: [{ measure: 2, part: 'lh', midis: [65] }], parent: { key: step.key } });
    expect(state.falls ?? {}).toEqual({});
  });
  it('a stall note naming no hand takes the bar\'s heavier hand', () => {
    const a = { result: { notes: stallLog(5, { part: null }), parts: { rh: { diagnostics: { missed_notes: 1 } }, lh: { diagnostics: { missed_notes: 6 } } } } };
    expect(repeatedSpot(a, a)).toMatchObject({ eventId: 'e5', measure: 2, part: 'lh', midis: [65], stalled: true });
  });
  it('stalls at different notes are no spot', () => {
    let state = play(undefined, step, missAt(stallLog(5)));
    state = play(state, step, missAt(stallLog(7)));
    expect(slot(state)?.reason).not.toBe('stalled-twice');
    expect(slot(state)?.reason).not.toBe('same-spot');
  });
  it('a take that stopped without the stall ending it (left via the menu) is no stall', () => {
    let state = play(undefined, step, missAt(stallLog(5)));
    state = play(state, step, missAt(log({ stop: 5 })));
    expect(slot(state)?.reason).not.toBe('stalled-twice');
  });
  it('a third stall there after its drill today → the exit', () => {
    let state = play(undefined, step, missAt(stallLog(5)));
    state = play(state, step, missAt(stallLog(5)));
    const clean = { status: 'completed', criteria: { completeness: 1, cleanliness: 1, placement: 1 }, diagnostics: { expected_notes: 4, matched_notes: 4 }, spans: {} };
    state = play(play(state, slot(state), clean), slot(state), clean);
    expect(slot(state).key).toBe(step.key);
    state = play(state, step, missAt(stallLog(5)));
    expect(state.setAside.tail).toBe(DAY);
  });
});
