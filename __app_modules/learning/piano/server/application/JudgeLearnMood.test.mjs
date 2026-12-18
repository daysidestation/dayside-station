// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import yaml from 'js-yaml';
import { JudgeLearnMood, moodQuestion, moodFromAnswer } from './JudgeLearnMood.mjs';
import { NodeAsyncScheduler } from '#adapters/scheduling/NodeAsyncScheduler.mjs';

const DAY = '2026-12-18';
const at = (minute) => new Date(Date.UTC(2026, 11, 18, 17, 0) + minute * 60000).toISOString();
const task = { key: 'k1', passageId: 'a', skill: 'together', parts: ['rh', 'lh'], range: { start: 4, end: 7 }, mode: 'free', depth: 0 };
const takes = Array.from({ length: 5 }, (_, i) => ({ id: `t${i + 1}`, task, at: at(i), dayKey: DAY, passedCredits: [], assisted: false,
  result: { criteria: { completeness: 1, cleanliness: 0.6 }, diagnostics: { wrong_notes: 2 }, notes: [{ eventId: 'e3', wrong: [53], revealed: false }] } }));
const answer = (choice, confidence = 0.8) => ({ model: 'jev-x', usage: { inputTokens: 700 },
  answers: { mood: { type: 'choice', choice, confidence, probabilities: { [choice]: confidence } } } });
const gateway = ({ choice = 'frustrated', confidence = 0.8, hang = false, fail = false } = {}) => ({
  evaluate: vi.fn(async () => {
    if (hang) return new Promise(() => {});
    if (fail) throw new Error('boom');
    return answer(choice, confidence);
  }),
});
const logger = () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn() });
const on = { enabled: true, act: true, everyTakes: 3, everyMinutes: 3, minTakes: 4, minConfidence: 0.6 };
const make = (gw, opts = {}) => new JudgeLearnMood({ decisionGateway: gw, config: () => on, timeoutMs: 50, scheduler: new NodeAsyncScheduler(), logger: logger(), ...opts });
const req = (over = {}) => ({ userId: 'learner1', scoreId: 'files:x.mxl', scoreKey: 'files-x-mxl', takes, mood: null, now: at(5), dayKey: DAY,
  loadAttempt: async (id) => (id === 't5' ? { notes: [{ eventId: 'e3', expected: [52], wrong: [53], waitMs: 4100, revealed: false }], touch: { presses: 20, medianGapMs: 300, simultaneousShare: 0.1, velocityStart: 70, velocityEnd: 60 } } : null),
  ...over });

describe('the mood question', () => {
  it('is one choice over the four labels', () => {
    const q = moodQuestion();
    expect(q.type).toBe('choice');
    expect(Object.keys(q.options)).toEqual(['trying', 'flowing', 'frustrated', 'disengaged']);
    expect(q.instructions).toMatch(/`steps`/);
  });
  it('reads a choice answer, or null', () => {
    expect(moodFromAnswer({ choice: 'flowing', confidence: 0.9, probabilities: { flowing: 0.9 } })).toEqual({ label: 'flowing', confidence: 0.9, probabilities: { flowing: 0.9 } });
    expect(moodFromAnswer({ choice: 'bored', confidence: 0.9 })).toBeNull();
    expect(moodFromAnswer({ choice: 'flowing' })).toBeNull();
    expect(moodFromAnswer(null)).toBeNull();
  });
});

describe('JudgeLearnMood', () => {
  it('asks once due, with the YAML summary (never notes), logs piano.learn.mood and returns the judgement', async () => {
    const gw = gateway();
    const log = logger();
    const j = make(gw, { logger: log });
    const out = await j.afterTake(req());
    expect(out).toEqual({ label: 'frustrated', confidence: 0.8, at: at(5), dayKey: DAY, basis: 't5', takes: 5, acts: true });
    const [state, questions, opts] = gw.evaluate.mock.calls[0];
    expect(typeof state).toBe('string');
    const parsed = yaml.load(state);
    expect(Object.keys(parsed)).toEqual(['sitting', 'now', 'steps']);
    expect(parsed.steps[0]).toMatchObject({ takes: 5, medianWaitMs: 4100, touch: { medianGapMs: 300 } });
    expect(state).not.toMatch(/expected|wrong:/);
    expect(questions.mood.type).toBe('choice');
    expect(opts).toEqual({ timeout: 50 });
    const [name, data] = log.info.mock.calls.find(([n]) => n === 'piano.learn.mood');
    expect(name).toBe('piano.learn.mood');
    expect(data).toMatchObject({ learnerId: 'learner1', scoreId: 'files:x.mxl', label: 'frustrated', confidence: 0.8, acted: true, wouldAct: true, takes: 5, model: 'jev-x' });
    expect(data.inputsDigest).toMatch(/^[0-9a-f]{12}$/);
  });

  it('log-only (act: false, the default): judges and logs what it would have done, but the judgement never exits', async () => {
    const gw = gateway({ choice: 'frustrated', confidence: 0.9 });
    const log = logger();
    const out = await make(gw, { logger: log, config: () => ({ ...on, act: false }) }).afterTake(req());
    expect(out).toMatchObject({ label: 'frustrated', confidence: 0.9, acts: false });
    const [, data] = log.info.mock.calls.find(([n]) => n === 'piano.learn.mood');
    expect(data).toMatchObject({ label: 'frustrated', acted: false, wouldAct: true });
    // The coach state's reaction reads `acts`: a log-only judgement can never end a unit.
    const { moodWantsWin } = await import('#shared/music/learnMood.mjs');
    expect(moodWantsWin(out, { now: out.at, dayKey: out.dayKey })).toBe(false);
  });

  it('below minConfidence, or trying / flowing: kept, but does not act', async () => {
    expect(await make(gateway({ confidence: 0.5 })).afterTake(req())).toMatchObject({ label: 'frustrated', acts: false });
    expect(await make(gateway({ choice: 'flowing', confidence: 0.99 })).afterTake(req())).toMatchObject({ label: 'flowing', acts: false });
  });

  it('switched off (the default), or not due: no call', async () => {
    const gw = gateway();
    expect(await make(gw, { config: () => undefined }).afterTake(req())).toBeNull();
    expect(await make(gw).afterTake(req({ takes: takes.slice(0, 3) }))).toBeNull();
    expect(await make(gw).afterTake(req({ mood: { basis: 't4', at: at(4) } }))).toBeNull();
    expect(gw.evaluate).not.toHaveBeenCalled();
  });

  it('falls back to null on an error, a timeout, a missing gateway or an unusable answer, and logs why', async () => {
    for (const [gw, reason] of [[gateway({ fail: true }), 'error'], [gateway({ hang: true }), 'timeout'], [null, 'no-gateway'], [gateway({ choice: 'bored' }), 'no-answer']]) {
      const log = logger();
      expect(await make(gw, { logger: log }).afterTake(req())).toBeNull();
      expect(log.warn).toHaveBeenCalledWith('piano.learn.mood.fallback', expect.objectContaining({ learnerId: 'learner1', reason }));
    }
  });

  it('an unreadable attempt only drops that take\'s detail', async () => {
    const gw = gateway();
    expect(await make(gw).afterTake(req({ loadAttempt: async () => { throw new Error('gone'); } }))).toMatchObject({ label: 'frustrated' });
  });

  it('one judgement in flight per learner and piece', async () => {
    let release;
    const gw = { evaluate: vi.fn(() => new Promise((resolve) => { release = () => resolve(answer('trying')); })) };
    const j = make(gw, { timeoutMs: 1000 });
    const first = j.afterTake(req());
    await new Promise((r) => setTimeout(r, 5));
    expect(await j.afterTake(req())).toBeNull();
    release();
    expect(await first).toMatchObject({ label: 'trying' });
    expect(gw.evaluate).toHaveBeenCalledTimes(1);
  });
});
