import { describe, expect, it } from 'vitest';
import {
  MOOD_DEFAULTS, MOOD_LABELS, MOOD_FRESH_MINUTES, normalizeMoodConfig, moodSummary, moodDue, applyMoodJudgement, moodWantsWin, moodActs, moodBasisLive,
} from './learnMood.mjs';

const DAY = '2026-12-18';
const at = (minute) => new Date(Date.UTC(2026, 11, 18, 17, 0) + minute * 60000).toISOString();
const task = (over = {}) => ({ key: `k-${over.range?.start ?? 0}-${(over.parts ?? ['rh', 'lh']).join('')}-${over.depth ?? 0}`, passageId: 'a', skill: 'together',
  parts: ['rh', 'lh'], range: { start: 4, end: 7 }, mode: 'free', depth: 0, ...over });
const step = task();
const drill = task({ range: { start: 5, end: 5 }, parts: ['lh'], depth: 1, reason: 'same-spot' });
let n = 0;
const take = (t, { pass = false, assisted = false, cleanliness = pass ? 1 : 0.6, wrong = pass ? 0 : 2, minute = n, red = [] } = {}) => ({
  id: `t${n += 1}`, task: t, at: at(minute), dayKey: DAY, assisted, passedCredits: pass && !assisted ? [t.key] : [],
  result: { criteria: { completeness: 1, cleanliness }, diagnostics: { expected_notes: 12, matched_notes: 12, wrong_notes: wrong, missed_notes: 0 },
    notes: red.map((eventId) => ({ eventId, measure: 5, part: 'lh', expected: [52], wrong: [53], waitMs: 900, revealed: false })) },
});

describe('mood config', () => {
  it('defaults off; keeps valid numbers; falls back on junk', () => {
    expect(normalizeMoodConfig(undefined)).toEqual(MOOD_DEFAULTS);
    expect(MOOD_DEFAULTS.enabled).toBe(false);
    expect(normalizeMoodConfig({ enabled: true, act: true, everyTakes: 5, everyMinutes: 2, minTakes: 6, minConfidence: 0.7 }))
      .toEqual({ enabled: true, act: true, everyTakes: 5, everyMinutes: 2, minTakes: 6, minConfidence: 0.7 });
    expect(normalizeMoodConfig({ enabled: true }).act).toBe(false);
    expect(normalizeMoodConfig({ enabled: 'yes', act: 'yes', everyTakes: -1, everyMinutes: 'x', minTakes: 0, minConfidence: 3 })).toEqual(MOOD_DEFAULTS);
    expect(MOOD_LABELS).toEqual(['trying', 'flowing', 'frustrated', 'disengaged']);
  });
});

describe('moodSummary (the judge sees counts, never notes)', () => {
  it('summarises the sitting, the current step and each step/drill bin', () => {
    n = 0;
    const takes = [
      take(step, { pass: true, minute: 0 }),
      take(step, { minute: 1, red: ['e7'] }),
      take(step, { minute: 2, red: ['e7'] }),
      take(drill, { minute: 3, red: ['e7'], cleanliness: 0.5, wrong: 3 }),
      take(drill, { minute: 4, assisted: true }),
      take(drill, { minute: 5, red: ['e7'], cleanliness: 0.2, wrong: 6 }),
    ];
    const attempts = { t6: { notes: [{ eventId: 'e7', expected: [52, 55], wrong: [53], waitMs: 5200, revealed: true }, { eventId: 'e8', expected: [55], wrong: [], waitMs: 600, revealed: false, stalled: true }],
      touch: { presses: 30, medianGapMs: 27, simultaneousShare: 0.5, velocityStart: 80, velocityEnd: 40 } } };
    const s = moodSummary({ takes: takes.map((entry) => ({ entry, attempt: attempts[entry.id] ?? null })), now: at(6) });
    expect(s.sitting).toMatchObject({ minutes: 6, takes: 6, outcomes: 'PMMMAM', takesSinceLastPass: 5, blowups: 1,
      passRate: { firstHalf: 0.33, secondHalf: 0 } });
    expect(s.sitting.cleanliness).toEqual({ firstHalf: 0.73, secondHalf: 0.35 });
    expect(s.now).toMatchObject({ step: 'bar 5, left hand, free', drillDepth: 1, drillReason: 'same-spot', takesHere: 3, outcomesHere: 'MAM' });
    expect(s.steps).toHaveLength(2);
    expect(s.steps[0]).toMatchObject({ step: 'bars 4-7, both hands, free', drillDepth: 0, takes: 3, outcomes: 'PMM', passRate: 0.33, medianWrongNotes: 2, sameRedNotesAgain: 1 });
    expect(s.steps[1]).toMatchObject({ step: 'bar 5, left hand, free', drillDepth: 1, drillReason: 'same-spot', takes: 3, outcomes: 'MAM',
      sameRedNotesAgain: 1, reveals: 1, stalls: 1, medianWaitMs: 2900, longWaits: 1, scoreChordShare: 0.5,
      touch: { medianGapMs: 27, simultaneousShare: 0.5, velocityStart: 80, velocityEnd: 40 } });
    // Nothing the take did not record is invented.
    expect(s.steps[0]).not.toHaveProperty('touch');
    expect(s.steps[0]).not.toHaveProperty('medianWaitMs');
    expect(JSON.stringify(s)).not.toMatch(/"expected"|"wrong"|\[5[0-9]/);
  });

  it('an empty sitting is null', () => {
    expect(moodSummary({ takes: [], now: at(0) })).toBeNull();
  });
});

describe('moodDue (the throttle)', () => {
  const cfg = normalizeMoodConfig({ enabled: true, everyTakes: 3, everyMinutes: 3, minTakes: 4 });
  n = 0;
  const takes = Array.from({ length: 8 }, (_, i) => take(step, { minute: i }));
  it('waits for minTakes, then asks; again after everyTakes more takes or everyMinutes', () => {
    expect(moodDue({ takes: takes.slice(0, 3), mood: null, now: at(3), config: cfg })).toBe(false);
    expect(moodDue({ takes: takes.slice(0, 4), mood: null, now: at(3), config: cfg })).toBe(true);
    const mood = { basis: takes[3].id, at: at(3) };
    expect(moodDue({ takes: takes.slice(0, 5), mood, now: at(4), config: cfg })).toBe(false);
    expect(moodDue({ takes: takes.slice(0, 7), mood, now: at(5), config: cfg })).toBe(true);
    expect(moodDue({ takes: takes.slice(0, 5), mood, now: at(6.5), config: cfg })).toBe(true);
    // No new take since the last judgement: never again, however long.
    expect(moodDue({ takes: takes.slice(0, 4), mood, now: at(30), config: cfg })).toBe(false);
  });
  it('a judgement from another sitting does not hold the throttle', () => {
    expect(moodDue({ takes: takes.slice(0, 4), mood: { basis: 'gone', at: at(0) }, now: at(4), config: cfg })).toBe(true);
  });
});

describe('judgement in the coach state', () => {
  const judgement = { label: 'frustrated', confidence: 0.8, at: at(0), dayKey: DAY, basis: 't4', takes: 4 };
  it('applyMoodJudgement writes mood and bumps the revision; nothing else moves', () => {
    const state = { revision: 7, achievements: { x: { at: 'y' } }, counts: { x: { attempts: 1 } }, evidence: [] };
    const next = applyMoodJudgement(state, { ...judgement, acts: true });
    expect(next).toEqual({ ...state, revision: 8, mood: { ...judgement, acts: true } });
  });
  it('moodBasisLive: the judged take is in the sitting and nothing since ended the unit', () => {
    const takes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(moodBasisLive(takes, 'b')).toBe(true);
    expect(moodBasisLive(takes, 'x')).toBe(false);
    expect(moodBasisLive([{ id: 'a' }, { id: 'b' }, { id: 'c', endedOnWin: true }], 'b')).toBe(false);
    expect(moodBasisLive([{ id: 'a', endedOnWin: true }, { id: 'b' }], 'b')).toBe(true);
  });
  it('moodActs needs an acting label and enough confidence', () => {
    expect(moodActs({ label: 'frustrated', confidence: 0.6 }, 0.6)).toBe(true);
    expect(moodActs({ label: 'disengaged', confidence: 0.9 }, 0.6)).toBe(true);
    expect(moodActs({ label: 'frustrated', confidence: 0.59 }, 0.6)).toBe(false);
    expect(moodActs({ label: 'flowing', confidence: 1 }, 0.6)).toBe(false);
    expect(moodActs({ label: 'trying', confidence: 1 }, 0.6)).toBe(false);
  });
  it('moodWantsWin: fresh, same day, acting, not yet acted', () => {
    const mood = { ...judgement, acts: true };
    expect(moodWantsWin(mood, { now: at(1), dayKey: DAY })).toBe(true);
    expect(moodWantsWin(mood, { now: at(MOOD_FRESH_MINUTES + 1), dayKey: DAY })).toBe(false);
    expect(moodWantsWin(mood, { now: at(1), dayKey: '2026-12-19' })).toBe(false);
    expect(moodWantsWin({ ...mood, acted: at(1) }, { now: at(2), dayKey: DAY })).toBe(false);
    expect(moodWantsWin({ ...mood, acts: false }, { now: at(1), dayKey: DAY })).toBe(false);
    expect(moodWantsWin(null, { now: at(1), dayKey: DAY })).toBe(false);
  });
});
