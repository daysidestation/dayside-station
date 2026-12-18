import { describe, expect, it } from 'vitest';
import { OLD_SILVER_POLICY } from './__fixtures__/oldSilverPolicy.mjs';
import { applyCoachEvent, createCoachPlan, keySignatureMiss, KEY_ACCIDENTALS_AFTER } from './learnCoach.mjs';
import { countKeyAccidentals, showKeyReminder, keyAlteredPitchClasses, keyReminderExpiresAt } from './keyAccidentals.mjs';

const G_MAJOR = 1;
const F_SHARP = 66; // F#4

describe('keySignatureMiss', () => {
  it('counts F natural played for the F sharp a G major signature implies', () => {
    expect(keySignatureMiss({ expected: [F_SHARP], wrong: [65] }, G_MAJOR)).toBe(true);
  });
  it('does not count E for F sharp (two semitones off)', () => {
    expect(keySignatureMiss({ expected: [F_SHARP], wrong: [64] }, G_MAJOR)).toBe(false);
  });
  it('does not count F natural against an expected F natural (the key does not alter it as written)', () => {
    expect(keySignatureMiss({ expected: [65], wrong: [64] }, G_MAJOR)).toBe(false);
    expect(keySignatureMiss({ expected: [65], wrong: [66] }, G_MAJOR)).toBe(false);
  });
  it('does not count the sharp side (G for F sharp) or a key with no signature', () => {
    expect(keySignatureMiss({ expected: [F_SHARP], wrong: [67] }, G_MAJOR)).toBe(false);
    expect(keySignatureMiss({ expected: [F_SHARP], wrong: [65] }, 0)).toBe(false);
  });
  it('reads flat keys the other way: B natural for B flat in F major', () => {
    expect(keySignatureMiss({ expected: [70], wrong: [71] }, -1)).toBe(true);
    expect(keySignatureMiss({ expected: [70], wrong: [69] }, -1)).toBe(false);
  });
  it('knows which pitch classes a key alters', () => {
    expect(keyAlteredPitchClasses(2)).toEqual([6, 1]);
    expect(keyAlteredPitchClasses(-2)).toEqual([10, 3]);
  });
});

describe('the key-accidental counter', () => {
  const plan = createCoachPlan({ scoreId: 'files:t.mxl', fingerprint: 'c', segments: [{ id: 'tail', inMeasure: 5, outMeasure: 8, playableParts: ['rh', 'lh'] }],
    tempoMap: [{ onsetQuarter: 0, bpm: 50 }], certification: OLD_SILVER_POLICY, keyFifths: G_MAJOR });
  const take = (state, id, dayKey, notes, extra = {}) => applyCoachEvent(state, { id, type: 'outcome', task: plan.tasks[0], result: { status: 'completed', inputContractVersion: 'onsets-v1',
    criteria: { completeness: 1, cleanliness: 0.5, placement: 0.9 }, diagnostics: { expected_notes: 3, matched_notes: 2, wrong_notes: 1, missed_notes: 0 }, spans: {}, notes, ...extra } },
  { plan, now: `${dayKey}T12:00:00Z`, dayKey });
  const miss = (n) => ({ eventId: `event-${n}`, measure: 5, part: 'rh', expected: [F_SHARP], wrong: [65], waitMs: 100, revealed: false });
  const other = { eventId: 'event-9', measure: 5, part: 'rh', expected: [60], wrong: [61], waitMs: 100, revealed: false };

  it('three misses turn it on; the counter persists across days', () => {
    let state = take(undefined, 'a', '2026-12-01', [miss(1), other]);
    expect(state.keyAccidentals).toEqual({ misses: 1, on: false });
    state = take(state, 'b', '2026-12-02', [miss(2)]);
    expect(state.keyAccidentals).toEqual({ misses: 2, on: false });
    state = take(state, 'c', '2026-12-03', [miss(3)]);
    expect(state.keyAccidentals).toEqual({ misses: KEY_ACCIDENTALS_AFTER, on: true, onAt: '2026-12-03T12:00:00.000Z' });
  });

  it('counts misses of an assisted take too, and stays on once on', () => {
    const state = take(undefined, 'a', '2026-12-01', [miss(1), miss(2), miss(3)], { assisted: true });
    expect(state.keyAccidentals.on).toBe(true);
    expect(take(state, 'b', '2026-12-02', []).keyAccidentals.on).toBe(true);
  });

  it('old evidence without notes counts nothing and never throws', () => {
    expect(take(undefined, 'a', '2026-12-01', undefined).keyAccidentals).toEqual({ misses: 0, on: false });
  });

  it('countKeyAccidentals starts from nothing', () => {
    expect(countKeyAccidentals(undefined, [miss(1)], G_MAJOR)).toEqual({ misses: 1, on: false });
    expect(countKeyAccidentals(undefined, [miss(1)], G_MAJOR, { after: 1 }, '2026-12-01T12:00:00Z')).toEqual({ misses: 1, on: true, onAt: '2026-12-01T12:00:00.000Z' });
  });
});

describe('the configured threshold and cool-off', () => {
  const planWith = (keyReminder) => createCoachPlan({ scoreId: 'files:t.mxl', fingerprint: 'c', segments: [{ id: 'tail', inMeasure: 5, outMeasure: 8, playableParts: ['rh', 'lh'] }],
    tempoMap: [{ onsetQuarter: 0, bpm: 50 }], certification: OLD_SILVER_POLICY, keyFifths: G_MAJOR, keyReminder });
  const takeAt = (plan, state, id, now, notes) => applyCoachEvent(state, { id, type: 'outcome', task: plan.tasks[0], result: { status: 'completed', inputContractVersion: 'onsets-v1',
    criteria: { completeness: 1, cleanliness: 0.5, placement: 0.9 }, diagnostics: { expected_notes: 3, matched_notes: 2, wrong_notes: 1, missed_notes: 0 }, spans: {}, notes } },
  { plan, now, dayKey: now.slice(0, 10) });
  const miss = (n) => ({ eventId: `event-${n}`, measure: 5, part: 'rh', expected: [F_SHARP], wrong: [65], waitMs: 100, revealed: false });

  it('the plan carries the policy; with nothing configured it is after 3, no expiry', () => {
    expect(planWith({ after: 1, minutes: 10 }).keyReminder).toEqual({ after: 1, minutes: 10 });
    expect(planWith(undefined).keyReminder).toEqual({ after: 3, minutes: null });
    expect(planWith({ after: 0, minutes: -1 }).keyReminder).toEqual({ after: 3, minutes: null });
  });

  it('threshold 1 turns the reminder on after a single miss, recording when', () => {
    const state = takeAt(planWith({ after: 1, minutes: 10 }), undefined, 'a', '2026-12-01T12:00:00.000Z', [miss(1)]);
    expect(state.keyAccidentals).toEqual({ misses: 1, on: true, onAt: '2026-12-01T12:00:00.000Z' });
  });

  it('expires `minutes` after it turned on, by the take\'s time; the count restarts and fresh misses turn it on again', () => {
    const plan = planWith({ after: 2, minutes: 10 });
    let state = takeAt(plan, undefined, 'a', '2026-12-01T12:00:00.000Z', [miss(1), miss(2)]);
    expect(state.keyAccidentals).toEqual({ misses: 2, on: true, onAt: '2026-12-01T12:00:00.000Z' });
    state = takeAt(plan, state, 'b', '2026-12-01T12:09:59.000Z', [miss(3)]);
    expect(state.keyAccidentals).toEqual({ misses: 3, on: true, onAt: '2026-12-01T12:00:00.000Z' });
    state = takeAt(plan, state, 'c', '2026-12-01T12:10:00.000Z', [miss(4)]);
    expect(state.keyAccidentals).toEqual({ misses: 1, on: false });
    state = takeAt(plan, state, 'd', '2026-12-01T12:11:00.000Z', [miss(5)]);
    expect(state.keyAccidentals).toEqual({ misses: 2, on: true, onAt: '2026-12-01T12:11:00.000Z' });
  });

  it('with no minutes it stays on', () => {
    const plan = planWith({ after: 1 });
    let state = takeAt(plan, undefined, 'a', '2026-12-01T12:00:00.000Z', [miss(1)]);
    state = takeAt(plan, state, 'b', '2027-06-01T12:00:00.000Z', []);
    expect(state.keyAccidentals).toEqual({ misses: 1, on: true, onAt: '2026-12-01T12:00:00.000Z' });
  });

  it('an old counter (on, no onAt) loads and resets to off with 0 misses', () => {
    const plan = planWith({ after: 3, minutes: 10 });
    const old = { ...takeAt(plan, undefined, 'a', '2026-12-01T12:00:00.000Z', []), keyAccidentals: { misses: 7, on: true } };
    expect(takeAt(plan, old, 'b', '2026-12-02T12:00:00.000Z', []).keyAccidentals).toEqual({ misses: 0, on: false });
    expect(takeAt(plan, old, 'c', '2026-12-02T12:00:00.000Z', [miss(1)]).keyAccidentals).toEqual({ misses: 1, on: false });
    expect(countKeyAccidentals({ misses: 2, on: false }, [], G_MAJOR, { after: 3 }, '2026-12-02T12:00:00Z')).toEqual({ misses: 2, on: false });
    expect(showKeyReminder({ setting: 'auto', counter: { misses: 7, on: true }, minutes: 10 })).toBe(false);
  });
});

describe('showKeyReminder', () => {
  const on = { misses: 3, on: true, onAt: '2026-12-01T12:00:00.000Z' };
  it('hides the glyph `minutes` after onAt by the clock, before any take folds it off', () => {
    expect(showKeyReminder({ setting: 'auto', counter: on, minutes: 10, now: Date.parse('2026-12-01T12:09:59Z') })).toBe(true);
    expect(showKeyReminder({ setting: 'auto', counter: on, minutes: 10, now: Date.parse('2026-12-01T12:10:00Z') })).toBe(false);
    expect(showKeyReminder({ setting: 'auto', counter: on, minutes: null, now: Date.parse('2027-12-01T12:10:00Z') })).toBe(true);
    expect(showKeyReminder({ setting: 'always', counter: on, minutes: 10, now: Date.parse('2027-12-01T12:10:00Z') })).toBe(true);
    expect(keyReminderExpiresAt(on, 10)).toBe(Date.parse('2026-12-01T12:10:00Z'));
    expect(keyReminderExpiresAt({ misses: 1, on: false }, 10)).toBe(null);
  });
  it('the check never shows it; never hides it; always shows it from the start', () => {
    expect(showKeyReminder({ setting: 'always', counter: null, check: true })).toBe(false);
    expect(showKeyReminder({ setting: 'auto', counter: on, check: true })).toBe(false);
    expect(showKeyReminder({ setting: 'never', counter: on })).toBe(false);
    expect(showKeyReminder({ setting: 'always', counter: null })).toBe(true);
    expect(showKeyReminder({ setting: 'auto', counter: on })).toBe(true);
    expect(showKeyReminder({ setting: 'auto', counter: { misses: 2, on: false } })).toBe(false);
    expect(showKeyReminder({})).toBe(false);
  });
});
