import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  isRestartFailure,
  noteFailure,
  noteSuccess,
  isUnavailable,
  pollDelayMs,
  subscribe,
  configureBackendAvailability,
  __resetForTests,
} from './backendAvailability.mjs';

const PATH = 'api/v1/supervision/bootstrap';
let now;
let logger;
let random;

const fail = (times = 1, path = PATH) => {
  for (let i = 0; i < times; i += 1) noteFailure({ path, status: 502 });
};

beforeEach(() => {
  __resetForTests();
  now = 0;
  random = 0.5; // no jitter
  logger = { info: vi.fn(), warn: vi.fn() };
  configureBackendAvailability({ clock: () => now, logger, random: () => random });
});

describe('backendAvailability episodes', () => {
  it('first failure logs one info unavailable; later failures log nothing', () => {
    fail(30);
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith('api.backend.unavailable', { firstPath: PATH, status: 502 });
    expect(logger.warn).not.toHaveBeenCalled();
    expect(isUnavailable()).toBe(true);
  });

  it('success closes the episode with duration and count', () => {
    fail(30);
    now = 45_000;
    noteSuccess();
    expect(logger.info).toHaveBeenLastCalledWith('api.backend.recovered', {
      downMs: 45000,
      failedRequests: 30,
      paths: [{ path: PATH, count: 30 }],
    });
    expect(isUnavailable()).toBe(false);
  });

  it('reports only the five most frequent paths, most frequent first', () => {
    for (let n = 1; n <= 7; n += 1) fail(n, `api/v1/p${n}`);
    noteSuccess();
    const [, data] = logger.info.mock.calls.at(-1);
    expect(data.failedRequests).toBe(28);
    expect(data.paths.map((p) => p.path)).toEqual(['api/v1/p7', 'api/v1/p6', 'api/v1/p5', 'api/v1/p4', 'api/v1/p3']);
  });

  it('starts a fresh count for the next episode', () => {
    fail(3);
    noteSuccess();
    fail(1);
    noteSuccess();
    expect(logger.info).toHaveBeenCalledTimes(4);
    expect(logger.info.mock.calls.at(-1)[1].failedRequests).toBe(1);
  });

  it('outage escalates once after 5 minutes', () => {
    fail();
    now = 299_999;
    fail();
    expect(logger.warn).not.toHaveBeenCalled();
    now = 300_001;
    fail();
    now = 400_000;
    fail();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith('api.backend.outage', {
      downMs: 300001,
      failedRequests: 3,
      paths: [{ path: PATH, count: 3 }],
    });
  });

  it('noteSuccess with no open episode logs nothing', () => {
    noteSuccess();
    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe('pollDelayMs', () => {
  it('backs off and resets', () => {
    expect(pollDelayMs(1000)).toBe(1000);
    fail();
    expect([1, 2, 3, 4, 5, 6].map(() => pollDelayMs(1000))).toEqual([1000, 2000, 4000, 8000, 15000, 15000]);
    noteSuccess();
    expect(pollDelayMs(1000)).toBe(1000);
    fail();
    expect(pollDelayMs(1000)).toBe(1000);
  });

  it('honours a lower maxMs', () => {
    fail();
    expect([1, 2, 3, 4, 5].map(() => pollDelayMs(1000, { maxMs: 5000 }))).toEqual([1000, 2000, 4000, 5000, 5000]);
  });

  it('never polls faster than the base interval', () => {
    fail();
    expect(pollDelayMs(30_000)).toBe(30_000);
    expect(pollDelayMs(10_000, { maxMs: 5000 })).toBe(10_000);
  });

  it('jitters the backoff by up to 20 percent either way', () => {
    fail();
    pollDelayMs(100);
    random = 0;
    expect(pollDelayMs(100)).toBe(1600);
    random = 1;
    expect(pollDelayMs(100)).toBe(4800);
  });
});

describe('subscribe', () => {
  it('notifies on open and close only, until unsubscribed', () => {
    const fn = vi.fn();
    const unsubscribe = subscribe(fn);
    fail(3);
    noteSuccess();
    noteSuccess();
    expect(fn.mock.calls).toEqual([[{ unavailable: true }], [{ unavailable: false }]]);
    unsubscribe();
    fail();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('a throwing subscriber does not break the caller or other subscribers', () => {
    const fn = vi.fn();
    subscribe(() => { throw new Error('boom'); });
    subscribe(fn);
    expect(() => fail()).not.toThrow();
    expect(fn).toHaveBeenCalledWith({ unavailable: true });
  });
});

describe('logger safety', () => {
  it('works with the default logger, which nothing has configured', () => {
    __resetForTests();
    expect(() => { fail(); noteSuccess(); }).not.toThrow();
  });
});

describe('isRestartFailure', () => {
  it.each([502, 503, 504])('is true for %i', (status) => {
    expect(isRestartFailure(status)).toBe(true);
    expect(isRestartFailure(Object.assign(new Error('x'), { status }))).toBe(true);
  });

  it('is true for a transient error', () => {
    expect(isRestartFailure({ transient: true })).toBe(true);
    expect(isRestartFailure(Object.assign(new Error('Network error'), { transient: true }))).toBe(true);
  });

  it.each([400, 401, 404, 409, 500])('is false for %i', (status) => {
    expect(isRestartFailure(status)).toBe(false);
    expect(isRestartFailure(Object.assign(new Error('x'), { status, transient: false }))).toBe(false);
  });

  it("takes the error's own `restart` verdict over its status and `transient`", () => {
    expect(isRestartFailure({ restart: false, status: 503, transient: true })).toBe(false);
    expect(isRestartFailure({ restart: true })).toBe(true);
  });

  it('falls back to status and `transient` when `restart` is not a boolean', () => {
    expect(isRestartFailure({ restart: undefined, status: 503 })).toBe(true);
    expect(isRestartFailure({ restart: 'no', transient: true })).toBe(true);
  });

  it('is false for nothing and for an abort', () => {
    expect(isRestartFailure(undefined)).toBe(false);
    expect(isRestartFailure(null)).toBe(false);
    expect(isRestartFailure(Object.assign(new Error('aborted'), { name: 'AbortError' }))).toBe(false);
  });
});
