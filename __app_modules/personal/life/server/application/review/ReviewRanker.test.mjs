import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReviewRanker } from './ReviewRanker.mjs';
import { refKey } from "../../domain/review/reviewRules.mjs";

const QUESTION = 'When did the garden do well?';
// What the composition passes. Read at call time, so fake timers apply.
const TIMERS = { set: (fire, ms) => setTimeout(fire, ms), clear: (handle) => clearTimeout(handle) };
const pool = (n) => Array.from({ length: n }, (_, i) => ({
  ref: { context: 'lifelog', source: 'calendar', date: '2025-08-10', key: `k${i}` },
  date: '2025-08-10', source: 'calendar', caption: `caption ${i}`, ranked: true,
  privateBody: 'never sent',
}));
const answering = (probability = 0.5, model = 'ranker-1') => ({
  isConfigured: () => true,
  evaluate: vi.fn(async (_state, questions) => ({
    model,
    answers: Object.fromEntries(Object.keys(questions).map((key) => [key, { type: 'yesNo', probability }])),
  })),
});

afterEach(() => { vi.useRealTimers(); });

describe('ReviewRanker', () => {
  it('asks in chunks of 20, in parallel, with a 5 second timeout and no model name', async () => {
    const gateway = answering();
    const result = await new ReviewRanker({ decisionGateway: gateway, timers: TIMERS }).rank(QUESTION, pool(45));
    expect(gateway.evaluate).toHaveBeenCalledTimes(3);
    expect(gateway.evaluate.mock.calls.map(([, questions]) => Object.keys(questions).length)).toEqual([20, 20, 5]);
    for (const [, , options] of gateway.evaluate.mock.calls) expect(options).toEqual({ timeout: 5000 });
    expect(result.ranks.size).toBe(45);
    expect(result.model).toBe('ranker-1');
  });

  it('sends the question and, per candidate, caption, date and source only', async () => {
    const gateway = answering();
    await new ReviewRanker({ decisionGateway: gateway, timers: TIMERS }).rank(QUESTION, pool(2));
    const [state, questions] = gateway.evaluate.mock.calls[0];
    expect(state).toEqual({
      question: QUESTION,
      c1: { caption: 'caption 0', date: '2025-08-10', source: 'calendar' },
      c2: { caption: 'caption 1', date: '2025-08-10', source: 'calendar' },
    });
    expect(Object.keys(questions)).toEqual(['c1', 'c2']);
    expect(questions.c1.type).toBe('yesNo');
    expect(JSON.stringify(gateway.evaluate.mock.calls)).not.toContain('never sent');
    expect(JSON.stringify(gateway.evaluate.mock.calls)).not.toContain('k0');
  });

  it('maps each answer back to its candidate', async () => {
    const gateway = {
      isConfigured: () => true,
      evaluate: async () => ({ model: 'ranker-1', answers: { c1: { type: 'yesNo', probability: 0.2 }, c2: { type: 'yesNo', probability: 0.9 } } }),
    };
    const candidates = pool(2);
    const { ranks } = await new ReviewRanker({ decisionGateway: gateway, timers: TIMERS }).rank(QUESTION, candidates);
    expect(ranks.get(refKey(candidates[0].ref))).toBe(0.2);
    expect(ranks.get(refKey(candidates[1].ref))).toBe(0.9);
  });

  it.each([
    ['a thrown error', async () => { throw new Error('boom'); }],
    ['a timeout', async () => { throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); }],
    ['a missing answer', async () => ({ model: 'm', answers: { c1: { type: 'yesNo', probability: 0.4 } } })],
    ['an answer that is not a probability', async () => ({ model: 'm', answers: { c1: { type: 'yesNo', probability: 'high' }, c2: { type: 'yesNo', probability: 0.1 } } })],
    ['an empty result', async () => null],
  ])('returns null on %s and logs counts only', async (_label, evaluate) => {
    const logger = { warn: vi.fn(), info: vi.fn() };
    const result = await new ReviewRanker({ decisionGateway: { isConfigured: () => true, evaluate }, logger, timers: TIMERS }).rank(QUESTION, pool(2));
    expect(result).toBeNull();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    const [event, data] = logger.warn.mock.calls[0];
    expect(event).toBe('life.review.ranking-failed');
    expect(Object.keys(data).sort()).toEqual(['candidates', 'chunks', 'reason']);
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('garden');
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('caption');
  });

  it('falls back after 5 seconds when the gateway never settles', async () => {
    vi.useFakeTimers();
    const logger = { warn: vi.fn(), info: vi.fn() };
    const gateway = { isConfigured: () => true, evaluate: vi.fn(() => new Promise(() => {})) };
    let result = 'pending';
    new ReviewRanker({ decisionGateway: gateway, logger, timers: TIMERS }).rank(QUESTION, pool(30)).then((value) => { result = value; });
    await vi.advanceTimersByTimeAsync(4999);
    expect(result).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith('life.review.ranking-failed', { candidates: 30, chunks: 2, reason: 'RankingTimeout' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears its timer when the gateway answers or fails first', async () => {
    const timers = { set: vi.fn(() => 'handle'), clear: vi.fn() };
    await new ReviewRanker({ decisionGateway: answering(), timers }).rank(QUESTION, pool(2));
    expect(timers.set).toHaveBeenCalledWith(expect.any(Function), 5000);
    expect(timers.clear).toHaveBeenCalledWith('handle');
    const failing = { isConfigured: () => true, evaluate: async () => { throw new Error('boom'); } };
    expect(await new ReviewRanker({ decisionGateway: failing, timers }).rank(QUESTION, pool(2))).toBeNull();
    expect(timers.clear).toHaveBeenCalledTimes(2);
  });

  it('times out through an injected timer with no waiting', async () => {
    const timers = { set: (fire) => { fire(); return 'handle'; }, clear: vi.fn() };
    const gateway = { isConfigured: () => true, evaluate: () => new Promise(() => {}) };
    expect(await new ReviewRanker({ decisionGateway: gateway, timers }).rank(QUESTION, pool(2))).toBeNull();
    expect(timers.clear).toHaveBeenCalledWith('handle');
  });

  it('refuses to be built with a gateway and no timer, so the timeout cannot be left out by mistake', () => {
    expect(() => new ReviewRanker({ decisionGateway: answering() })).toThrow(TypeError);
    expect(() => new ReviewRanker({ decisionGateway: null })).not.toThrow();
    expect(() => new ReviewRanker({ decisionGateway: { isConfigured: () => false } })).not.toThrow();
  });

  it('returns null when one chunk of several fails', async () => {
    let calls = 0;
    const gateway = {
      isConfigured: () => true,
      evaluate: async (_state, questions) => {
        calls += 1;
        if (calls === 2) throw new Error('boom');
        return { model: 'm', answers: Object.fromEntries(Object.keys(questions).map((key) => [key, { type: 'yesNo', probability: 0.5 }])) };
      },
    };
    expect(await new ReviewRanker({ decisionGateway: gateway, timers: TIMERS }).rank(QUESTION, pool(30))).toBeNull();
  });

  it('returns null without calling anything when no model is configured or the pool is empty', async () => {
    expect(await new ReviewRanker({ decisionGateway: null }).rank(QUESTION, pool(2))).toBeNull();
    const unconfigured = { isConfigured: () => false, evaluate: vi.fn() };
    expect(await new ReviewRanker({ decisionGateway: unconfigured }).rank(QUESTION, pool(2))).toBeNull();
    expect(unconfigured.evaluate).not.toHaveBeenCalled();
    const gateway = answering();
    expect(await new ReviewRanker({ decisionGateway: gateway, timers: TIMERS }).rank(QUESTION, [])).toBeNull();
    expect(gateway.evaluate).not.toHaveBeenCalled();
  });

  it('logs a successful ranking with counts and the reported model', async () => {
    const logger = { warn: vi.fn(), info: vi.fn() };
    await new ReviewRanker({ decisionGateway: answering(), logger, timers: TIMERS }).rank(QUESTION, pool(3));
    expect(logger.info).toHaveBeenCalledWith('life.review.ranked', { candidates: 3, chunks: 1, model: 'ranker-1' });
  });
});
