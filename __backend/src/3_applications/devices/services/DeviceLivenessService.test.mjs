import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DeviceLivenessService } from './DeviceLivenessService.mjs';

const WINDOW = 15000;
const MAX = 300000;

function build() {
  let handler;
  const published = [];
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() };
  const service = new DeviceLivenessService({
    presenceGateway: {
      subscribeDeviceStates: (fn) => { handler = fn; return () => {}; },
      publishDeviceState: (s) => published.push(s),
    },
    scheduler: { after: (ms, task) => { const t = setTimeout(task, ms); return () => clearTimeout(t); } },
    logger,
    offlineTimeoutMs: WINDOW,
    bootGraceMaxMs: MAX,
  });
  service.start();
  return {
    service,
    published,
    heartbeat: () => handler({ deviceId: 'speaker-a', reason: 'heartbeat', snapshot: { state: 'idle' } }),
    offlineLogs: () => logger.warn.mock.calls.filter(([event]) => event === 'device-liveness.offline'),
  };
}

describe('DeviceLivenessService boot grace', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('gives no offline verdict while the process is still booting, even past the window', () => {
    const t = build();
    t.heartbeat();
    vi.advanceTimersByTime(WINDOW + 8000);
    expect(t.offlineLogs()).toHaveLength(0);
    expect(t.published).toHaveLength(0);
    expect(t.service.isOnline('speaker-a')).toBe(true);
  });

  it('reports a still-silent device offline once, a full window after boot', () => {
    const t = build();
    t.heartbeat();
    vi.advanceTimersByTime(21000);
    t.service.ready();
    vi.advanceTimersByTime(WINDOW - 1);
    expect(t.offlineLogs()).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(t.offlineLogs()).toHaveLength(1);
    expect(t.service.isOnline('speaker-a')).toBe(false);
    vi.advanceTimersByTime(MAX);
    expect(t.offlineLogs()).toHaveLength(1);
  });

  it('says nothing about a device that heartbeats again after boot', () => {
    const t = build();
    t.heartbeat();
    vi.advanceTimersByTime(21000);
    t.service.ready();
    vi.advanceTimersByTime(3000);
    t.heartbeat();
    vi.advanceTimersByTime(WINDOW - 1);
    expect(t.offlineLogs()).toHaveLength(0);
  });

  it('never reports a never-seen device as online', () => {
    const t = build();
    vi.advanceTimersByTime(WINDOW / 2);
    expect(t.service.isOnline('speaker-a')).toBe(false);
    expect(t.service.getLastSnapshot('speaker-a')).toBeNull();
  });

  it('stops holding verdicts at the cap when boot completion is never signalled', () => {
    const t = build();
    t.heartbeat();
    vi.advanceTimersByTime(MAX);
    expect(t.offlineLogs()).toHaveLength(1);
  });

  it('judges on the normal window once the grace is over', () => {
    const t = build();
    t.service.ready();
    vi.advanceTimersByTime(60000);
    t.heartbeat();
    vi.advanceTimersByTime(WINDOW);
    expect(t.offlineLogs()).toHaveLength(1);
  });
});

// The unsure buffer: a device that is merely slow is "as of then", not offline.
describe('DeviceLivenessService unsure buffer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const SNAP = { state: 'playing', position: 12 };
  function rig(opts = {}) {
    let handler;
    const published = [];
    const service = new DeviceLivenessService({
      presenceGateway: {
        subscribeDeviceStates: (fn) => { handler = fn; return () => {}; },
        publishDeviceState: (s) => { published.push(s); handler(s); },
      },
      scheduler: { after: (ms, task) => { const t = setTimeout(task, ms); return () => clearTimeout(t); } },
      logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
      clock: { now: () => Date.now() },
      ...opts,
    });
    service.start();
    if (opts.ready !== false) service.ready();
    return {
      service, published,
      beat: (reason = 'heartbeat', snapshot = SNAP, deviceId = 'speaker-a') => handler({ deviceId, reason, snapshot }),
      reasons: () => published.map((p) => p.reason),
    };
  }

  it('a 20s gap (two missed beats) publishes nothing', () => {
    const t = rig();
    t.beat();
    vi.advanceTimersByTime(10000); t.beat();
    vi.advanceTimersByTime(20000);
    expect(t.published).toHaveLength(0);
  });

  it('a 26s gap publishes exactly one unsure and no offline', () => {
    const t = rig();
    t.beat();
    vi.advanceTimersByTime(26000);
    expect(t.reasons()).toEqual(['unsure']);
    vi.advanceTimersByTime(10000);
    expect(t.reasons()).toEqual(['unsure']);
    expect(t.service.isOnline('speaker-a')).toBe(true);
  });

  it('a 46s gap publishes unsure then exactly one offline', () => {
    const t = rig();
    t.beat();
    vi.advanceTimersByTime(46000);
    expect(t.reasons()).toEqual(['unsure', 'offline']);
    vi.advanceTimersByTime(120000);
    expect(t.reasons()).toEqual(['unsure', 'offline']);
    expect(t.service.isOnline('speaker-a')).toBe(false);
  });

  it('unsure republishes the last snapshot unchanged, stamped with when it was last heard', () => {
    const t = rig();
    const heardAt = new Date(Date.now()).toISOString();
    t.beat();
    vi.advanceTimersByTime(26000);
    expect(t.published[0]).toMatchObject({ deviceId: 'speaker-a', reason: 'unsure', snapshot: SNAP, ts: heardAt, ageMs: 25000 });
    expect(t.published[0].snapshot).toBe(SNAP);
  });

  it('unsure is not a sighting: lastSeenAt and the snapshot stay as last heard', () => {
    const t = rig();
    t.beat();
    const before = t.service.getLastSnapshot('speaker-a');
    vi.advanceTimersByTime(30000);
    expect(t.reasons()).toEqual(['unsure']);
    expect(t.service.getLastSnapshot('speaker-a')).toEqual(before);
  });

  it('a heartbeat in unsure publishes initial at once and cancels the pending offline', () => {
    const t = rig();
    t.beat();
    vi.advanceTimersByTime(26000);
    t.beat();
    expect(t.reasons()).toEqual(['unsure', 'initial']);
    // t=46s: past the first beat's offline deadline (45s), inside the new beat's unsure window.
    vi.advanceTimersByTime(20000);
    expect(t.reasons()).toEqual(['unsure', 'initial']);
    expect(t.service.isOnline('speaker-a')).toBe(true);
    // The new beat's own clock then runs: unsure at 25s after it.
    vi.advanceTimersByTime(6000);
    expect(t.reasons()).toEqual(['unsure', 'initial', 'unsure']);
  });

  it('a heartbeat in offline publishes initial as before', () => {
    const t = rig();
    t.beat();
    vi.advanceTimersByTime(46000);
    t.beat();
    expect(t.reasons()).toEqual(['unsure', 'offline', 'initial']);
    expect(t.service.isOnline('speaker-a')).toBe(true);
  });

  it('a heartbeat inside the unsure window publishes nothing', () => {
    const t = rig();
    t.beat();
    vi.advanceTimersByTime(24000);
    t.beat();
    expect(t.published).toHaveLength(0);
  });

  it('a configured offline timeout that is not longer than the unsure threshold never yields unsure', () => {
    for (const offlineTimeoutMs of [15000, 25000]) {
      const t = rig({ offlineTimeoutMs });
      t.beat();
      vi.advanceTimersByTime(offlineTimeoutMs + 30000);
      expect(t.reasons()).toEqual(['offline']);
    }
  });

  it('a configured unsureAfterMs below the configured offline timeout is honoured', () => {
    const t = rig({ offlineTimeoutMs: 30000, unsureAfterMs: 12000 });
    t.beat();
    vi.advanceTimersByTime(13000);
    expect(t.reasons()).toEqual(['unsure']);
    vi.advanceTimersByTime(17000);
    expect(t.reasons()).toEqual(['unsure', 'offline']);
  });

  it('stop() clears the pending unsure and offline timers', () => {
    const t = rig();
    t.beat();
    t.service.stop();
    vi.advanceTimersByTime(120000);
    expect(t.published).toHaveLength(0);
  });

  it('one device\'s silence publishes nothing for another that keeps beating', () => {
    const t = rig();
    const beatB = () => t.beat('heartbeat', SNAP, 'speaker-b');
    t.beat(); beatB();
    for (let i = 0; i < 3; i += 1) { vi.advanceTimersByTime(10000); beatB(); }
    expect(t.published.map((p) => [p.deviceId, p.reason])).toEqual([['speaker-a', 'unsure']]);
  });

  it('boot grace holds unsure, and ready() re-arms both from boot completion', () => {
    const t = rig({ bootGraceMaxMs: 300000, ready: false });
    t.beat();
    vi.advanceTimersByTime(60000);
    expect(t.published).toHaveLength(0);
    t.service.ready();
    vi.advanceTimersByTime(24000);
    expect(t.published).toHaveLength(0);
    vi.advanceTimersByTime(2000);
    expect(t.reasons()).toEqual(['unsure']);
    vi.advanceTimersByTime(20000);
    expect(t.reasons()).toEqual(['unsure', 'offline']);
  });
});
