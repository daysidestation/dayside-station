import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEventLoopLagMonitor, EVENT_STALL } from '#system/runtime/eventLoopLag.mjs';
import { createStallProfile, spentBetween } from '#system/runtime/stallProfile.mjs';

const frame = (functionName, url = '') => ({ functionName, url, lineNumber: 9 });
const nodes = [
  { id: 1, callFrame: frame('(root)'), children: [2, 6, 5] },
  { id: 6, callFrame: frame('everyRequest', 'file:///srv/app/__backend/src/4_api/middleware/m.mjs'), children: [3] },
  { id: 2, callFrame: frame('(idle)') },
  { id: 3, callFrame: frame('rebuild', 'file:///srv/app/__app_modules/a/x.mjs'), children: [4] },
  { id: 4, callFrame: frame('parse', 'file:///srv/app/node_modules/yaml/y.js') },
  { id: 5, callFrame: frame('tick', 'file:///srv/app/__backend/t.mjs') },
];

describe('spentBetween', () => {
  it('sums only the time inside the pause, per function, without what every request passes through', () => {
    const profile = { nodes, startTime: 0, samples: [5, 3, 4, 4, 5], timeDeltas: [100e3, 50e3, 60e3, 70e3, 90e3] };
    expect(spentBetween(profile, 110e3, 280e3)).toEqual({
      within: ['170 ms rebuild __app_modules/a/x.mjs:10'],
      itself: ['130 ms parse node_modules/yaml/y.js:10', '40 ms rebuild __app_modules/a/x.mjs:10'],
    });
  });
});

describe('createStallProfile', () => {
  let profile;
  afterEach(() => profile?.stop());

  it('names the function that really blocked this process', async () => {
    let clock = 0;
    profile = createStallProfile({ now: () => clock });
    profile.start();
    await new Promise((resolve) => { setTimeout(resolve, 150); });
    (function holdsTheLoop() { const until = Date.now() + 700; while (Date.now() < until) JSON.stringify([until]); })();
    await new Promise((resolve) => { setTimeout(resolve, 150); });
    // Too soon after the start: kept for the next call, which had no pause of its own.
    expect(profile.take({ stalled: true })).toBeNull();
    clock = 60_000;
    const stall = profile.take({ stalled: false });
    expect(stall.ms).toBeGreaterThan(400);
    expect(stall.ms).toBeLessThan(1100);
    expect(stall.itself.join()).toMatch(/holdsTheLoop/);
    expect(stall.itself.join()).not.toMatch(/idle/);
    // Reading costs the process time, so after the first the next waits longer.
    clock += 4 * 60_000;
    expect(profile.take({ stalled: true })).toBeNull();
    clock += 60_000;
    await new Promise((resolve) => { setTimeout(resolve, 150); });
    expect(profile.take({ stalled: false })).not.toBeNull();
  });
});

it('the monitor asks only after a long pause, and a profiler that fails is left alone', () => {
  const logger = { info: vi.fn(), warn: vi.fn() };
  let max = 20e6;
  const histogram = { get max() { return max; }, percentile: () => 20e6, reset() {} };
  const stallProfile = { take: vi.fn(({ stalled }) => (stalled ? { ms: 2000 } : null)) };
  const monitor = createEventLoopLagMonitor({ logger, histogram, pauseProbe: null, stallProfile });
  monitor.sample();
  expect(logger.warn).not.toHaveBeenCalled();
  max = 2000e6;
  monitor.sample();
  expect(logger.warn).toHaveBeenCalledWith(EVENT_STALL, { ms: 2000 });
  stallProfile.take.mockImplementation(() => { throw new Error('gone'); });
  monitor.sample(); monitor.sample();
  expect(stallProfile.take).toHaveBeenCalledTimes(3);
});
