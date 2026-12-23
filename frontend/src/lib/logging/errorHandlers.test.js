// @vitest-environment dayside-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const logged = [];
const fakeLogger = {
  error: (event, data) => logged.push({ level: 'error', event, data }),
  warn: (event, data) => logged.push({ level: 'warn', event, data }),
  info: (event, data) => logged.push({ level: 'info', event, data }),
  debug: (event, data) => logged.push({ level: 'debug', event, data }),
};

vi.mock('./singleton.js', () => ({ getDaysideLogger: () => fakeLogger }));

import { setupGlobalErrorHandlers } from './errorHandlers.js';

/** Drive the handler the way the browser does. */
const reject = (message) => {
  window.dispatchEvent(Object.assign(new Event('unhandledrejection'), {
    reason: new Error(message),
    promise: 'promise',
  }));
};

const suppressionRollups = () => logged.filter((l) => l.event === 'errors.suppressed');
const rejections = () => logged.filter((l) => l.event === 'unhandledrejection');

let cleanup;
// The suppression window lives in module-level state that outlives a test, so
// each test is placed a clear minute after the last: whatever window the
// previous one left open has expired before this one emits anything.
const EPOCH = Date.parse('2026-08-16T18:00:00Z');
let testIndex = 0;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(EPOCH + (testIndex += 1) * 60000);
  logged.length = 0;
  cleanup = setupGlobalErrorHandlers();
});

afterEach(() => {
  cleanup?.();
  vi.useRealTimers();
});

/**
 * A remount storm IS a fetch-failure storm, so the cascade suppressor was
 * deleting exactly the events that described the incident — and saying nothing
 * about having done it. Keep suppressing the bodies; report the count.
 */
describe('network error cascade suppression', () => {
  it('still lets the first few through untouched', () => {
    for (let i = 0; i < 3; i += 1) reject('Failed to fetch');
    expect(rejections()).toHaveLength(3);
    expect(suppressionRollups()).toHaveLength(0);
  });

  it('suppresses the bodies past the threshold', () => {
    for (let i = 0; i < 20; i += 1) reject('Failed to fetch');
    expect(rejections()).toHaveLength(3);
  });

  it('emits one roll-up per window carrying the count and a representative message', () => {
    for (let i = 0; i < 20; i += 1) reject('Failed to fetch loading /api/v1/play/694719');

    vi.advanceTimersByTime(2500);

    const rollups = suppressionRollups();
    expect(rollups, 'the suppressor never said what it deleted').toHaveLength(1);
    expect(rollups[0].level).toBe('warn');
    expect(rollups[0].data.suppressedCount).toBe(17);
    expect(rollups[0].data.representativeMessage).toContain('694719');
    expect(rollups[0].data.windowMs).toBe(2000);
  });

  it('reports the final burst even when nothing arrives after it', () => {
    // Without a timer the roll-up would wait for a NEXT error to trigger the
    // window rollover — so a storm that ends is a storm never reported, and
    // the last window is usually the biggest one.
    for (let i = 0; i < 10; i += 1) reject('Failed to fetch');
    expect(suppressionRollups()).toHaveLength(0);

    vi.advanceTimersByTime(2100);

    expect(suppressionRollups()).toHaveLength(1);
    expect(suppressionRollups()[0].data.suppressedCount).toBe(7);
  });

  it('leaves non-network rejections entirely alone', () => {
    for (let i = 0; i < 20; i += 1) reject('TypeError: x is not a function');
    expect(rejections()).toHaveLength(20);
    vi.advanceTimersByTime(2500);
    expect(suppressionRollups()).toHaveLength(0);
  });
});

describe('window.onerror', () => {
  const onerrors = () => logged.filter((l) => l.event === 'window.onerror');

  it('marks an opaque "Script error." with its likely cause', () => {
    window.onerror('Script error.', '', 0, 0, null);
    expect(onerrors()[0].data).toMatchObject({
      message: 'Script error.', opaque: true, likelyCause: expect.stringContaining('injected by the kiosk host'),
    });
  });

  it('leaves an ordinary error unmarked', () => {
    window.onerror('boom', 'https://example.test/app.js', 10, 2, new Error('boom'));
    expect(onerrors()[0].data.opaque).toBeUndefined();
    expect(onerrors()[0].data.source).toBe('https://example.test/app.js');
  });
});

describe('a rejection from a restarting server', () => {
  const rejectWith = (reason) => window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason, promise: 'promise' }));

  it('unhandledrejection is not logged for a restart failure', () => {
    const reason = Object.assign(new Error('HTTP 502: Bad Gateway'), { status: 502, transient: true, restart: true });
    rejectWith(reason);
    expect(rejections()).toEqual([]);
    expect(logged).toContainEqual({ level: 'info', event: 'unhandledrejection.restart', data: { reason: reason.message, stack: reason.stack } });
  });

  it('does not feed the network-error suppressor', () => {
    for (let i = 0; i < 6; i += 1) {
      rejectWith(Object.assign(new Error('Network error: Failed to fetch'), { transient: true, restart: true }));
    }
    vi.advanceTimersByTime(5000);
    expect(suppressionRollups()).toEqual([]);
  });

  it.each([
    ['an app-answered 502', { status: 502, transient: true, restart: false }],
    ['a bare status with no verdict', { status: 502 }],
    ['an ordinary error', {}],
  ])('stays an error for %s', (_name, fields) => {
    rejectWith(Object.assign(new Error('HTTP 502'), fields));
    expect(rejections()).toHaveLength(1);
    expect(rejections()[0].level).toBe('error');
  });
});
