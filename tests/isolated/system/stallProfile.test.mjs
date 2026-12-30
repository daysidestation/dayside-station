import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEventLoopLagMonitor, EVENT_STALL } from '#system/runtime/eventLoopLag.mjs';
import { createStallProfile, longestStall } from '#system/runtime/stallProfile.mjs';

const frame = (functionName, url = '') => ({ functionName, url, lineNumber: 9 });
const nodes = [
  { id: 1, callFrame: frame('(root)'), children: [2, 6, 5] },
  { id: 6, callFrame: frame('everyRequest', 'file:///srv/app/__backend/src/4_api/middleware/m.mjs'), children: [3] },
  { id: 2, callFrame: frame('(idle)') },
  { id: 3, callFrame: frame('rebuild', 'file:///srv/app/__app_modules/a/x.mjs'), children: [4] },
  { id: 4, callFrame: frame('parse', 'file:///srv/app/node_modules/yaml/y.js') },
  { id: 5, callFrame: frame('tick', 'file:///srv/app/__backend/t.mjs') },
];

describe('longestStall', () => {
  it('sums the longest stretch without idle time per function', () => {
    const stall = longestStall({ nodes, startTime: 0,
      samples: [2, 5, 2, 3, 4, 4, 2], timeDeltas: [0, 50e3, 50e3, 50e3, 60e3, 70e3, 50e3] });
    expect(stall).toEqual({ ms: 130, endedAtUs: 280e3,
      within: ['130 ms rebuild __app_modules/a/x.mjs:10'], itself: ['130 ms parse node_modules/yaml/y.js:10'] });
  });
  it('has nothing to say of an idle process', () => {
    expect(longestStall({ nodes, startTime: 0, samples: [2, 2], timeDeltas: [0, 50e3] })).toBeNull();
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
    // Too soon after the last read: kept for the next call, which had no pause of its own.
    expect(profile.take({ stalled: true })).toBeNull();
    clock = 5 * 60_000;
    const stall = profile.take({ stalled: false });
    expect(stall.ms).toBeGreaterThan(400);
    expect(stall.itself.join()).toMatch(/holdsTheLoop/);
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
