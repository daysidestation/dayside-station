// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { createIngestRateLimiter } from '../../../../../__backend/src/1_adapters/logging/ingestRateLimiter.mjs';
import { GovernanceEngine } from '../../../../../__app_modules/wellness/fitness/browser/hooks/fitness/GovernanceEngine.js';
import { useFpsStatsTelemetry, useRenderFpsMonitor } from './useRenderFpsMonitor.js';

const { logger, unexpected } = vi.hoisted(() => {
  const unexpected = vi.fn(() => { throw Error('Unexpected I/O'); });
  for (const name of ['Audio', 'AudioContext', 'fetch', 'WebSocket']) vi.stubGlobal(name, unexpected);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(unexpected);
  const emit = vi.fn();
  return { logger: { info: emit, sampled: emit, warn: emit, error: emit, debug: emit }, unexpected };
});
vi.mock('../../../../../frontend/src/lib/logging/Logger.js', () => ({
  default: () => logger, getLogger: () => logger
}));

let rows, throttles, frame, client;
const records = event => rows.filter(row => row.event === event);
beforeEach(() => {
  vi.useFakeTimers({ now: 100000 });
  vi.stubGlobal('requestAnimationFrame', cb => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => { frame = null; });
  rows = [];
  throttles = 0;
  client = 'one';
  const limiter = createIngestRateLimiter();
  logger.info.mockImplementation((event, data) => {
    const result = limiter.check({ event, context: { userAgent: client } });
    if (!result.allow || result.summary) throttles++;
    if (result.allow) rows.push({ event, data, client, at: Date.now() });
  });
});
afterEach(() => {
  const pending = vi.getTimerCount();
  vi.useRealTimers();
  expect(pending).toBe(0);
  expect(frame).toBeNull();
  expect(unexpected).not.toHaveBeenCalled();
});

function mount() {
  const engine = new GovernanceEngine();
  const ranks = { cool: 0, active: 1 };
  engine._latestInputs.zoneRankMap = ranks;
  const challenge = { zone: 'active', rule: 'all' };
  const el = { paused: false, ended: false };
  const hook = renderHook(mediaKey => {
    useRenderFpsMonitor({ mediaContext: { mediaKey }, telemetryIntervalMs: 100, getMediaEl: () => el });
    return useFpsStatsTelemetry(mediaKey, true);
  }, { initialProps: 'a' });
  frame(performance.now());
  return {
    tick(n) {
      act(() => {
        for (let i = 0; i < n; i++) {
          vi.advanceTimersByTime(100);
          frame(performance.now());
          hook.result.current({ seconds: performance.now() / 1000 }, { estimatedFps: 30 + i % 2 });
          challenge.holdSeconds = i % 2;
          engine._evaluateZoneRequirement('active', 'all', ['a'], { a: 'cool' }, ranks, {}, 1);
          engine.evaluateChallengeZone(challenge, ['a'], { a: 'cool' }, 1);
        }
      });
    },
    switchMedia() {
      hook.rerender('b');
      engine.setMedia({ id: 'b' });
    },
    stop() {
      hook.unmount();
      engine.reset();
      engine.destroy();
    }
  };
}

const events = ['playback.render_fps', 'governance.steadystate_eval', 'governance.challenge_eval', 'playback.fps_stats'];
it('94 minute replay', () => {
  const source = mount();
  source.tick(56400);
  source.stop();
  for (const event of events) {
    const log = records(event);
    expect(log.length).toBeLessThanOrEqual(189);
    expect(log[0]).toMatchObject({ at: 100100, data: { count: 1 } });
    expect(log[1].at).toBe(130100);
    expect(log.reduce((total, row) => total + row.data.count, 0)).toBe(56400);
  }
  expect(records(events[0])[1].data).toMatchObject({ min: 10, max: 10, renderFps: 10 });
  expect(records(events[3])[1].data).toMatchObject({ min: 30, max: 31, currentTime: 30 });
  expect(records(events[2]).at(-1).data.holdMs).toBe(1000);
  expect(records(events[1]).at(-1).data.satisfied).toBe(false);
  expect(throttles).toBe(0);
});

it('transition', () => {
  const source = mount();
  source.tick(400);
  for (const event of ['playback.voice-memo', 'governance.challenge.failed', 'playback.stalled']) {
    logger.error(event, event === 'playback.voice-memo' ? { event: 'recorder-error' } : {});
    expect(rows.at(-1)).toMatchObject({ event, at: Date.now() });
  }
  source.switchMedia();
  source.tick(3);
  source.stop();
  client = 'two';
  const other = mount();
  other.tick(2);
  other.stop();
  for (const event of events) {
    expect(records(event).filter(r => r.client === 'one').map(r => r.data.count)).toEqual([1, 299, 100, 1, 2]);
    expect(records(event).filter(r => r.client === 'two').map(r => r.data.count)).toEqual([1, 1]);
  }
  expect(throttles).toBe(0);
});
