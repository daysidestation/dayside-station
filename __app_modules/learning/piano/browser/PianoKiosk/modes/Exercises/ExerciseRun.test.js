import { describe, expect, it } from 'vitest';
import { resolveExerciseRunAccess } from './authorization.js';
import { compileAssessmentExpectation, createAssessmentAttempt, finalizeAssessmentAttempt, startAssessmentAttempt } from '../../../performance/assessmentAttempt.js';
import { createCoachPlan, repeatedSpot, sameSpotDrill } from '../../../../../../../shared/music/learnCoach.mjs';
import { isLitEvent, tallyCount, answeredKeysOf, huntKeyLabels, keyboardHintSets, runPassed, wrongEventState } from './ExerciseRun.jsx';

describe('ExerciseRun authorization', () => {
  it('allows guest practice but never downgrades a guest challenge into practice', () => {
    expect(resolveExerciseRunAccess('practice', 'guest')).toEqual({
      challenge: false, persistent: false, allowed: true,
    });
    expect(resolveExerciseRunAccess('challenge', 'guest')).toEqual({
      challenge: true, persistent: false, allowed: false,
    });
  });

  it('allows a persistent player to run either purpose', () => {
    expect(resolveExerciseRunAccess('practice', 'learner4')).toEqual({
      challenge: false, persistent: true, allowed: true,
    });
    expect(resolveExerciseRunAccess('challenge', 'learner4')).toEqual({
      challenge: true, persistent: true, allowed: true,
    });
  });
});

describe('ExerciseRun wrong-note state', () => {
  // `lastWrong` is `null | { midi, eventId }` — never a bare boolean. Every
  // matcher already emits both fields (assessmentAttempt.js wrong events), and
  // the played pitch is what the keyboard footer highlights.
  it('keeps the played midi and the event it was played against', () => {
    expect(wrongEventState({ type: 'wrong', midi: 61, eventId: 'first' }))
      .toEqual({ midi: 61, eventId: 'first' });
  });

  it('clears on any non-wrong event, and on no event at all', () => {
    expect(wrongEventState({ type: 'hit', eventId: 'first' })).toBeNull();
    expect(wrongEventState({ type: 'onset_complete', eventId: 'first' })).toBeNull();
    expect(wrongEventState(undefined)).toBeNull();
  });
});

describe('ExerciseRun pass decision', () => {
  // A non-floor rung carries a passScore and NO rubric, so the engine's
  // verdict is unconditionally true — this is the exact shape the gate sends.
  const rungResult = (score) => ({ score, verdict: { passed: true, failed_criteria: [], failed_gates: [] } });

  it('judges a non-floor rung on its passScore, not the engine verdict', () => {
    expect(runPassed(rungResult(0.7), { challenge: true, passScore: 0.8 })).toBe(false);
    expect(runPassed(rungResult(0.8), { challenge: true, passScore: 0.8 })).toBe(true);
    expect(runPassed(rungResult(0), { challenge: true, passScore: 0.8 })).toBe(false);
  });

  it('leaves the floor to the engine verdict — passScore null is not a score of zero', () => {
    // `Number(null)` is 0 and IS finite. If that reached the numeric branch the
    // floor would become `score >= 0` and stop testing anything at all.
    expect(runPassed({ score: 0.4, verdict: { passed: true } }, { challenge: true, passScore: null })).toBe(true);
    expect(runPassed({ score: 0.4, verdict: { passed: false } }, { challenge: true, passScore: null })).toBe(false);
  });

  it('ignores a passScore outside a challenge, and has no opinion without a result', () => {
    expect(runPassed({ score: 0.1, verdict: { passed: true } }, { challenge: false, passScore: 0.8 })).toBe(true);
    expect(runPassed(null, { challenge: true, passScore: 0.8 })).toBe(false);
    // A take with a note revealed after a pause is never shown as passed, whatever its verdict.
    expect(runPassed({ score: 1, assisted: true, verdict: { passed: true } })).toBe(false);
    expect(runPassed({ score: 1, assisted: true, verdict: { passed: true } }, { challenge: true, passScore: 0.8 })).toBe(false);
  });
});

describe('hands-together input helpers', () => {
  it('keeps the after-wrong hint when a key is lifted', async () => {
    const { nextLastWrong } = await import('./ExerciseRun.jsx');
    const wrong = { midi: 61, eventId: 'a' };
    expect(nextLastWrong(wrong, { type: 'ignored', reason: 'held_released' })).toBe(wrong);
    expect(nextLastWrong(wrong, { type: 'onset_complete', eventId: 'a' })).toBeNull();
    expect(nextLastWrong(null, { type: 'wrong', midi: 62, eventId: 'b' })).toEqual({ midi: 62, eventId: 'b' });
  });

  // Owner rule (2026-12-01): once a wrong key reveals the answer, it stays
  // revealed until the answer is played. Hands moving is not progress.
  it('keeps the hint while hands move, and clears it only when the owed note is played', async () => {
    const { nextLastWrong } = await import('./ExerciseRun.jsx');
    const wrong = { midi: 62, eventId: 'b' };
    expect(nextLastWrong(wrong, { type: 'partial', eventId: 'b', held: [69] })).toBe(wrong);
    expect(nextLastWrong(wrong, { type: 'ignored', reason: 'held_wrong_latched' })).toBe(wrong);
    expect(nextLastWrong(wrong, { type: 'ignored', reason: 'held_released' })).toBe(wrong);
    expect(nextLastWrong(wrong, { type: 'ignored', reason: 'tie_restrike' })).toBe(wrong);
    // Part of a chord played: the rest is still owed, so the hint stays.
    expect(nextLastWrong(wrong, { type: 'hit', eventId: 'b' })).toBe(wrong);
    expect(nextLastWrong(wrong, { type: 'wrong', midi: 64, eventId: 'b' })).toEqual({ midi: 64, eventId: 'b' });
    expect(nextLastWrong(wrong, { type: 'onset_complete', eventId: 'b' })).toBeNull();
    expect(nextLastWrong(wrong, { type: 'span_complete', spanId: 's1' })).toBeNull();
    expect(nextLastWrong(wrong, { type: 'attempt_complete' })).toBeNull();
    expect(nextLastWrong(wrong, { type: 'ignored', reason: 'complete' })).toBeNull();
    expect(nextLastWrong(wrong, { type: 'ignored', reason: 'terminated' })).toBeNull();
    // A cued take moves on by the clock: the owed note's miss ends the hint.
    expect(nextLastWrong(wrong, { type: 'miss', eventId: 'b', noteId: 'n1' })).toBeNull();
    // The cursor left the note: any event naming another owed event clears it.
    expect(nextLastWrong(wrong, { type: 'partial', eventId: 'c', held: [60] })).toBeNull();
    expect(nextLastWrong(wrong, { type: 'hit', eventId: 'c' })).toBeNull();
    expect(nextLastWrong(null, { type: 'partial', eventId: 'b', held: [69] })).toBeNull();
  });

  it('replays the field take: the hint stays from the wrong key until the chord completes', async () => {
    const { nextLastWrong } = await import('./ExerciseRun.jsx');
    const take = [
      [{ type: 'partial', eventId: 'e7', held: [69] }, null],
      [{ type: 'wrong', eventId: 'e7', midi: 50 }, { midi: 50, eventId: 'e7' }],
      [{ type: 'partial', eventId: 'e7', held: [69, 50] }, { midi: 50, eventId: 'e7' }],
      [{ type: 'ignored', reason: 'held_released' }, { midi: 50, eventId: 'e7' }],
      [{ type: 'ignored', reason: 'held_released' }, { midi: 50, eventId: 'e7' }],
      [{ type: 'partial', eventId: 'e7', held: [57, 66, 69] }, { midi: 50, eventId: 'e7' }],
      [{ type: 'onset_complete', eventId: 'e7' }, null],
    ];
    let state = null;
    for (const [event, expected] of take) {
      state = nextLastWrong(state, event);
      expect(state, `${event.type} ${event.reason ?? ''}`).toEqual(expected);
    }
  });

  it('hands over only the armed chord and marks other down keys as baseline', async () => {
    const { armingHeldObservation, heldSignatureOf } = await import('./ExerciseRun.jsx');
    expect(heldSignatureOf(new Map([[60, { timestamp: 1 }]]))).not.toBe(heldSignatureOf(new Map([[60, { timestamp: 2 }]])));
    const observed = armingHeldObservation(new Map([[60, {}], [48, {}], [72, {}]]), new Set([60, 48]), 5);
    expect([...observed.held.keys()].sort()).toEqual([48, 60]);
    expect(observed).toMatchObject({ baseline: [72], time: 5, clock: 'date-now' });
  });
});

describe('keyboard hint drawing', () => {
  const chord = [{ midi: 57 }, { midi: 66 }, { midi: 69 }];
  const base = { notes: chord, policy: 'after-wrong', lastWrong: null, held: [], hitMidis: [], fullHints: false };

  it('shows nothing before a wrong key under after-wrong', () => {
    expect(keyboardHintSets(base)).toMatchObject({ target: [], correct: [], wrong: [], dim: true, pulse: false });
  });

  it('a wrong key then release: the answer stays lit at full strength, no red key', () => {
    const hint = keyboardHintSets({ ...base, lastWrong: { midi: 50, eventId: 'e' }, held: [] });
    expect(hint).toMatchObject({ target: [57, 66, 69], correct: [], wrong: [], dim: false, pulse: true });
  });

  it('the wrong key is red only while it is held', () => {
    expect(keyboardHintSets({ ...base, lastWrong: { midi: 50, eventId: 'e' }, held: [50, 69] }))
      .toMatchObject({ target: [57, 66], correct: [69], wrong: [50] });
  });

  it('a partial chord shows the held owed keys green and the missing ones lit', () => {
    expect(keyboardHintSets({ ...base, lastWrong: { midi: 50, eventId: 'e' }, held: [69], hitMidis: [57] }))
      .toMatchObject({ target: [66], correct: [69], wrong: [] });
  });

  it('always keeps the half shade until a wrong key, and full strength for a full-hint learner', () => {
    expect(keyboardHintSets({ ...base, policy: 'always' })).toMatchObject({ target: [57, 66, 69], dim: true, pulse: false });
    expect(keyboardHintSets({ ...base, policy: 'always', fullHints: true }).dim).toBe(false);
    expect(keyboardHintSets({ ...base, policy: 'always', lastWrong: { midi: 50, eventId: 'e' } }).dim).toBe(false);
  });

  it('lights only the coach-listed events before any wrong key (a spot drill), never on a check', () => {
    const event = { spanId: 'measure:3', notes: chord.map((note) => ({ ...note, part: 'rh' })) };
    const lit = [{ measure: 3, part: 'rh', midis: [69, 57, 66] }];
    expect(keyboardHintSets({ ...base, litNotes: lit, event }).target).toEqual([57, 66, 69]);
    // A coach-lit key shows at full strength, not as the half-shade hint.
    expect(keyboardHintSets({ ...base, litNotes: lit, event }).dim).toBe(false);
    expect(keyboardHintSets({ ...base, litNotes: [{ ...lit[0], measure: 4 }], event }).target).toEqual([]);
    expect(keyboardHintSets({ ...base, litNotes: [{ ...lit[0], part: 'lh' }], event }).target).toEqual([]);
    expect(keyboardHintSets({ ...base, policy: 'never', litNotes: lit, event }).target).toEqual([]);
  });

  it('never (the Silver check) lights no target and no correct key', () => {
    expect(keyboardHintSets({ ...base, policy: 'never', lastWrong: { midi: 50, eventId: 'e' }, held: [69] }))
      .toMatchObject({ target: [], correct: [], pulse: false });
  });
});

describe('stuck help key labels', () => {
  const notes = [{ midi: 60, finger: 1 }, { midi: 64 }];
  it('names the lit keys, with the finger when the note carries one, from the three-wrong rung', () => {
    const labels = huntKeyLabels({ help: 'recue', notes, target: [60, 64], accidental: 'sharp' });
    expect([...labels]).toEqual([[60, { name: 'C', finger: 1 }], [64, { name: 'E', finger: null }]]);
    expect([...huntKeyLabels({ help: 'reveal', notes, target: [60, 64] }).keys()]).toEqual([60, 64]);
    expect(huntKeyLabels({ help: null, notes, target: [60, 64] })).toBeNull();
  });
  it('labels only keys that are lit: none when nothing is lit (the Silver check)', () => {
    expect(huntKeyLabels({ help: 'reveal', notes, target: [] })).toBeNull();
    expect([...huntKeyLabels({ help: 'reveal', notes, target: [64] }).keys()]).toEqual([64]);
  });
});

describe('answered keys (the green on a correct key)', () => {
  const attempt = { expectation: { events: [{ id: 'a', notes: [{ id: 'n1', midi: 60 }, { id: 'n2', midi: 64 }] }] } };
  it('names the pitches a hit or a completed onset credited', () => {
    expect(answeredKeysOf(attempt, { type: 'onset_complete', eventId: 'a', noteIds: ['n1', 'n2'] })).toEqual([60, 64]);
    expect(answeredKeysOf(attempt, { type: 'hit', eventId: 'a', noteIds: ['n2'] })).toEqual([64]);
    expect(answeredKeysOf(attempt, { type: 'offbeat', eventId: 'a', noteIds: ['n1'] })).toEqual([60]);
  });
  it('names nothing for any other event', () => {
    expect(answeredKeysOf(attempt, { type: 'wrong', eventId: 'a', midi: 61 })).toEqual([]);
    expect(answeredKeysOf(attempt, { type: 'partial', eventId: 'a', held: [60] })).toEqual([]);
    expect(answeredKeysOf(attempt, { type: 'hit', eventId: 'zz', noteIds: ['n1'] })).toEqual([]);
  });
});

describe('tally chips never wrap and never change width', () => {
  it('shows the count up to 999 and 999+ beyond', () => {
    expect([2, 98, 100, 999, 1234].map(tallyCount)).toEqual(['2', '98', '100', '999', '999+']);
    expect(tallyCount(undefined)).toBe('0');
  });
  it('the chip and its number box carry the one-line, tabular, reserved-width contract', async () => {
    const { readFileSync } = await import('node:fs');
    const scss = readFileSync(new URL('./Exercises.scss', import.meta.url), 'utf8');
    expect(scss).toMatch(/\.piano-exercise-run__tally span \{[^}]*white-space: nowrap[^}]*font-variant-numeric: tabular-nums/);
    expect(scss).toMatch(/\.piano-exercise-run__tally-n \{[^}]*min-width: 4ch/);
  });
});

describe('a spot drill lights the spot\'s note in a one-bar take', () => {
  // Event ids are numbered by position within a take's range (`event-N`), so the parent's id is not the drill's.
  const source = [
    { spanId: 'measure:1', notes: [{ midi: 60, part: 'rh' }] }, { spanId: 'measure:2', notes: [{ midi: 62, part: 'rh' }] },
    { spanId: 'measure:3', notes: [{ midi: 64, part: 'rh' }] }, { spanId: 'measure:3', notes: [{ midi: 67, part: 'rh' }, { midi: 48, part: 'lh' }] },
    { spanId: 'measure:3', notes: [{ midi: 48, part: 'lh' }] },
  ];
  const expectationOf = (events) => compileAssessmentExpectation({ source: { kind: 'chart', id: 's' }, events });
  const takeOf = (events) => finalizeAssessmentAttempt(startAssessmentAttempt(createAssessmentAttempt({ expectation: expectationOf(events) }), { time: 0 })).result;
  // A spot is a note reached and played wrong (a note never reached names none): every row carries a wrong key here.
  const playedWrong = (result) => ({ ...result, notes: result.notes.map((note) => ({ ...note, wrong: [note.expected[0] + 1] })) });

  it('the same note under a different event id', () => {
    const parent = playedWrong(takeOf(source));
    const prior = { task: { parts: ['lh'] }, result: parent };
    const spot = repeatedSpot(prior, { task: { parts: ['lh'] }, result: parent });
    expect(spot).toMatchObject({ measure: 1 });
    const plan = createCoachPlan({ scoreId: 's', fingerprint: 'f', segments: [{ id: 'p', inMeasure: 1, outMeasure: 3, playableParts: ['rh', 'lh'] }] });
    const task = plan.tasks.find((item) => item.parts.length === 2);
    // The spot in the middle of the parent range: bar 3, left hand, the lone low note.
    const bar3 = { ...spot, measure: 3, part: 'lh', midis: [48] };
    const drill = sameSpotDrill(plan, task, bar3, 'same-spot');
    const driveEvents = expectationOf(source.filter((event) => event.spanId === 'measure:3')).events;
    const parentIds = expectationOf(source).events.filter((event) => event.spanId === 'measure:3').map((event) => event.id);
    expect(driveEvents.map((event) => event.id)).not.toEqual(parentIds);
    const lit = driveEvents.filter((event) => isLitEvent(event, drill.litNotes));
    expect(lit).toHaveLength(1);
    expect(lit[0].notes.map((note) => note.midi)).toEqual([48]);
    expect(keyboardHintSets({ notes: lit[0].notes, policy: 'after-wrong', litNotes: drill.litNotes, event: lit[0] }).target).toEqual([48]);
  });

  it('a chord split across both hands in the parent take lights in a one-hand drill', () => {
    const split = [{ spanId: 'measure:2', notes: [{ midi: 67, part: 'rh' }, { midi: 48, part: 'lh' }] }];
    const parent = playedWrong(takeOf(split));
    // The log names no single hand for the split event.
    const row = parent.notes.find((note) => note.measure === 2);
    expect(row.part).toBeNull();
    const handed = { rh: { diagnostics: { missed_notes: 0, wrong_notes: 0 } }, lh: { diagnostics: { missed_notes: 3, wrong_notes: 0 } } };
    const result = { ...parent, parts: handed, spans: { ...parent.spans, 'measure:2': { ...parent.spans['measure:2'], parts: handed } } };
    const prior = { task: { parts: ['rh', 'lh'] }, result };
    const spot = repeatedSpot(prior, { task: { parts: ['rh', 'lh'] }, result });
    expect(spot).toMatchObject({ measure: 2, part: 'lh', midis: [48, 67] });
    const plan = createCoachPlan({ scoreId: 's', fingerprint: 'f', segments: [{ id: 'p', inMeasure: 1, outMeasure: 2, playableParts: ['rh', 'lh'] }] });
    const task = plan.tasks.find((item) => item.parts.length === 2);
    const drill = sameSpotDrill(plan, task, spot, 'same-spot');
    expect(drill.parts).toEqual(['lh']);
    expect(drill.litNotes).toEqual([{ measure: 2, part: 'lh', midis: [48, 67] }]);
    // The drill's own event holds only the left hand's pitch.
    const event = expectationOf([{ spanId: 'measure:2', notes: [{ midi: 48, part: 'lh' }] }]).events[0];
    expect(isLitEvent(event, drill.litNotes)).toBe(true);
    expect(keyboardHintSets({ notes: event.notes, policy: 'after-wrong', litNotes: drill.litNotes, event }).target).toEqual([48]);
    expect(isLitEvent({ spanId: 'measure:2', notes: [{ midi: 72, part: 'lh' }] }, drill.litNotes)).toBe(false);
  });
});
