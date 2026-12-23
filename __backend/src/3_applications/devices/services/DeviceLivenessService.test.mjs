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
