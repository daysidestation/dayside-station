// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { createIngestRateLimiter } from '../../../../../__backend/src/1_adapters/logging/ingestRateLimiter.mjs';
import { GovernanceEngine } from '../../../../../__app_modules/wellness/fitness/browser/hooks/fitness/GovernanceEngine.js';
import useVoiceMemoRecorder from '../../../../../__app_modules/wellness/fitness/browser/player/panels/hooks/useVoiceMemoRecorder.js';
import { useCommonMediaController } from './useCommonMediaController.js';
import { makeFakeEl } from './__testHelpers/fakeMediaEl.js';
import { useFpsStatsTelemetry, useRenderFpsMonitor } from './useRenderFpsMonitor.js';

const { logger, unexpected } = vi.hoisted(() => {
  const unexpected = vi.fn(() => { throw Error('Unexpected I/O'); });
  for (const name of ['Audio', 'AudioContext', 'fetch', 'WebSocket']) vi.stubGlobal(name, unexpected);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(unexpected);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: vi.fn(async () => { throw Error('synthetic denial'); })
  } });
  const logger = { child: () => logger };
  for (const level of ['info', 'warn', 'error', 'sampled', 'debug']) logger[level] = vi.fn();
  return { logger, unexpected };
});
vi.mock('../../../../../frontend/src/lib/logging/Logger.js', () => ({
  default: () => logger, getLogger: () => logger
}));

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn(async () => ({})) }));
vi.mock('../../../../../__app_modules/wellness/fitness/browser/context/FitnessContext.jsx', () => ({ useFitness: () => ({}) }));
vi.mock('../../../contracts.mjs', async () => ({ playbackLog: (await import('../lib/playbackLogger.js')).playbackLog }));

let rows, throttles, frames;
const records = event => rows.filter(row => row.event === event);
beforeEach(() => {
  vi.useFakeTimers({ now: 100000 });
  frames = new Set();
  vi.stubGlobal('requestAnimationFrame', cb => { frames.add(cb); return cb; });
  vi.stubGlobal('cancelAnimationFrame', cb => frames.delete(cb));
  rows = [];
  throttles = 0;
  const limiter = createIngestRateLimiter();
  for (const level of ['info', 'warn', 'error', 'sampled', 'debug']) {
    logger[level].mockImplementation((event, data) => {
      const client = (data?.mediaKey ?? data?.contentId) === 'other' ? 'two' : 'one';
      const result = limiter.check({ event, level, context: { userAgent: client } });
      if (!result.allow || result.summary) throttles++;
      if (result.allow) rows.push({ event, level, data, client, at: Date.now() });
    });
  }
});
afterEach(() => {
  const pending = vi.getTimerCount();
  vi.useRealTimers();
  expect(pending).toBe(0);
  expect(frames.size).toBe(0);
  expect(unexpected).not.toHaveBeenCalled();
});

function mount(media = 'a', fps = 30) {
  const engine = new GovernanceEngine();
  const ranks = { cool: 0, active: 1 };
  engine.setMedia({ id: media });
  engine._latestInputs.zoneRankMap = ranks;
  const challenge = { zone: 'active', rule: 'all' };
  const el = { paused: false, ended: false };
  const hook = renderHook(mediaKey => {
    useRenderFpsMonitor({ mediaContext: { mediaKey }, telemetryIntervalMs: 100, getMediaEl: () => el });
    return useFpsStatsTelemetry(mediaKey, true);
  }, { initialProps: media });
  const frame = [...frames].at(-1);
  const runFrame = () => {
    frames.delete(frame);
    frame(performance.now());
  };
  runFrame();
  return {
    engine,
    tick(n) {
      act(() => {
        for (let i = 0; i < n; i++) {
          vi.advanceTimersByTime(100);
          runFrame();
          hook.result.current({ media: { key: media }, seconds: performance.now() / 1000 }, { estimatedFps: fps + i % 2 });
          challenge.holdSeconds = i % 2;
          engine._evaluateZoneRequirement('active', 'all', ['a'], { a: 'cool' }, ranks, {}, 1);
          engine.evaluateChallengeZone(challenge, ['a'], { a: 'cool' }, 1);
        }
      });
    },
    switchMedia() {
      media = 'b';
      hook.rerender(media);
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

it('transition', async () => {
  const source = mount();
  source.tick(400);
  const recorder = renderHook(() => useVoiceMemoRecorder());
  const now = Date.now();
  await act(async () => { await recorder.result.current.startRecording(); });
  expect(records('playback.voice-memo')).toContainEqual(expect.objectContaining({
    at: now, level: 'warn', data: expect.objectContaining({
      payload: expect.objectContaining({ event: 'recorder-error', code: 'mic_access_denied' })
    })
  }));
  recorder.unmount();

  source.engine.challengeState.activeChallenge = {
    id: 'timeout', type: 'zone', zone: 'active', rule: 'all', requiredCount: 1,
    status: 'pending', startedAt: now - 10000, expiresAt: now
  };
  source.engine._evaluateChallenges({ challenges: [{}] }, ['a'], { a: 'cool' }, {}, {}, 1, null, true);
  expect(records('governance.challenge.failed')[0]).toMatchObject({
    at: now, level: 'info', data: { id: 'timeout', actualCount: 0 }
  });

  const el = makeFakeEl({ currentTime: 100, duration: 1000, readyState: 4 });
  const meta = { assetId: 'frozen' };
  const player = renderHook(() => {
    const api = useCommonMediaController({ meta, isVideo: true });
    api.containerRef.current = el;
    return api;
  });
  act(() => {
    el.currentTime += 0.5;
    el._fire('timeupdate');
    el._fire('playing');
  });
  // Freeze through the 1200 ms soft threshold and one 400 ms confirmation.
  source.tick(16);
  expect(records('playback.stalled')[0]).toMatchObject({
    at: now + 1600, level: 'warn', data: { currentTime: 100.5 }
  });
  // Drain one-shot controller callbacks without advancing the clock.
  act(() => {
    for (const cb of [...frames]) {
      frames.delete(cb);
      cb(performance.now());
    }
  });
  player.unmount();
  source.stop();
  expect(throttles).toBe(0);
});

it('keeps a second active client independent across content switch, stop and remount', () => {
  const source = mount();
  source.tick(400);
  const other = mount('other', 50);
  other.tick(2);
  source.switchMedia();
  source.tick(3);
  other.tick(2);
  source.stop();
  const remount = mount();
  remount.tick(2);
  remount.stop();
  for (const event of events) {
    expect(records(event).filter(r => r.client === 'one').map(r => r.data.count)).toEqual([1, 299, 100, 1, 2, 1, 1]);
    expect(records(event).filter(r => r.client === 'two').map(r => r.data.count)).toEqual([1]);
  }
  other.tick(2);
  other.stop();
  for (const event of events) {
    expect(records(event).filter(r => r.client === 'two').map(r => r.data.count)).toEqual([1, 5]);
  }
  expect(records('playback.fps_stats').at(-1).data).toMatchObject({ min: 50, max: 51 });
  expect(throttles).toBe(0);
});
