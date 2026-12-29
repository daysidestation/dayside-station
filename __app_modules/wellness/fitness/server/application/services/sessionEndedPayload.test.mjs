// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { endedPayloadFor } from './sessionEndedPayload.mjs';
import { evaluateRecapReadiness, SESSION_RESUME_MERGE_WINDOW_MS } from '../sessionConsolidationPolicy.mjs';

const END = Date.parse('2026-11-09T07:30:00Z');
const START = END - 1_800_000;
const session = (over = {}) => ({ sessionId: '20261108230000', startTime: START, endTime: END, participants: { 'test-learner': {} }, ...over });

describe('endedPayloadFor', () => {
  afterEach(() => { vi.doUnmock('../../../shared/sessionResumePolicy.mjs'); vi.resetModules(); });

  it('says when an unfinalized session becomes final, by the rule that judges it', () => {
    const payload = endedPayloadFor(session());
    expect(payload).toEqual({ sessionId: '20261108230000', learnerIds: ['test-learner'], startMs: START, endMs: END,
      finalized: false, eligibleAtMs: END + SESSION_RESUME_MERGE_WINDOW_MS });
    const settledAt = (now) => evaluateRecapReadiness({ finalized: false, endTime: END, now }).settled;
    expect([settledAt(payload.eligibleAtMs - 1), settledAt(payload.eligibleAtMs)]).toEqual([false, true]);
  });

  it.each([15, 45])('follows a %i minute resume window', async (minutes) => {
    vi.resetModules();
    vi.doMock('../../../shared/sessionResumePolicy.mjs', () => ({ SESSION_RESUME_MERGE_WINDOW_MS: minutes * 60_000 }));
    const { endedPayloadFor: build } = await import('./sessionEndedPayload.mjs');
    expect(build(session()).eligibleAtMs).toBe(END + minutes * 60_000);
  });

  it('a finalized session is final now and names no later time', () => {
    const payload = endedPayloadFor(session({ finalized: true }));
    expect(payload.finalized).toBe(true);
    expect(payload).not.toHaveProperty('eligibleAtMs');
  });

  it('repairs a missing start from the duration, and leaves it out (never NaN) when it cannot', () => {
    expect(endedPayloadFor(session({ startTime: undefined, durationMs: 600_000 })).startMs).toBe(END - 600_000);
    for (const startTime of [undefined, null, 'not a time', NaN]) {
      expect(endedPayloadFor(session({ startTime }))).not.toHaveProperty('startMs');
    }
  });

  it('names the household only when the caller does', () => {
    expect(endedPayloadFor(session(), null, 'home-one').householdId).toBe('home-one');
    expect(endedPayloadFor(session())).not.toHaveProperty('householdId');
  });

  it('no usable end, ID or participant: nothing to publish', () => {
    expect(endedPayloadFor(session({ endTime: null }))).toBeNull();
    expect(endedPayloadFor(session({ sessionId: null }))).toBeNull();
    expect(endedPayloadFor(session({ participants: {} }))).toBeNull();
  });
});
