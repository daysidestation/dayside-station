import { afterEach, expect, it, vi } from 'vitest';
import { OBSERVE_TIMEOUT_MS, PlaybackBudgetController } from './PlaybackBudgetController.js';

afterEach(() => vi.useRealTimers());

it('nine timeouts preserve retry pacing and produce one recovery summary', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const observe = vi.fn(() => new Promise(() => {}));
  const logger = { warn: vi.fn(), info: vi.fn() };
  const controller = new PlaybackBudgetController({ now: Date.now, observe, logger, publish() {} });
  controller.update({ matching: true, canPlay: true, contentId: 'fixture' });
  expect(OBSERVE_TIMEOUT_MS).toBe(8000);
  for (let attempt = 1; attempt <= 9; attempt++) {
    await vi.advanceTimersByTimeAsync(8000);
    await controller.pending;
    await vi.advanceTimersByTimeAsync(1999);
    controller.tick();
    expect(observe).toHaveBeenCalledTimes(attempt);
    await vi.advanceTimersByTimeAsync(1);
    if (attempt === 9) observe.mockResolvedValue({ policies: [] });
    controller.tick();
  }
  await controller.pending;
  expect(observe.mock.calls.every(([body]) => body === observe.mock.calls[0][0])).toBe(true);
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(logger.info.mock.calls.filter(([name]) => name.endsWith('observe_recovered'))).toEqual([
    ['fitness.playback_budget.observe_recovered', { timeouts: 9, elapsedMs: 90000, renew: false, sequence: 1 }],
  ]);
  expect(vi.getTimerCount()).toBe(0);
});

it('renew timeout honors only the remaining grant and ignores the late response', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const media = Object.assign(new EventTarget(), {
    paused: true, play() { this.paused = false; }, pause() { this.paused = true; },
  });
  const view = { serverNow: 0, policies: [{ grant: { id: 'grant', ms: 12000, expiresAt: 12000 } }] };
  let release;
  const observe = vi.fn().mockResolvedValueOnce(view)
    .mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
    .mockResolvedValue({ policies: [] });
  const controller = new PlaybackBudgetController({ now: Date.now, observe, publish() {} });
  controller.update({ media, matching: true, canPlay: true, contentId: 'fixture' });
  await controller.pending;
  controller.renew();
  await vi.advanceTimersByTimeAsync(8000);
  expect(media.paused).toBe(false);
  expect(controller.remainingGrantMs()).toBe(4000);
  await vi.advanceTimersByTimeAsync(4000);
  controller.tick();
  expect(media.paused).toBe(true);
  await controller.pending;
  await controller.dispose();
  release(view);
  await Promise.resolve();
  expect(media.paused).toBe(true);
  expect(controller.valid()).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});
