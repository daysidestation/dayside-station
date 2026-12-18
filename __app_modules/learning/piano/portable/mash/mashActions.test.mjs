import { describe, expect, it, vi } from 'vitest';
import { createMashRunner, createMuteController } from './mashActions.mjs';

const mk = () => {
  const calls = [];
  const handlers = Object.fromEntries(['log', 'toast', 'mute', 'friction'].map((k) => [k, (a) => { calls.push(k); }]));
  const logger = { warn: vi.fn() };
  return { calls, runner: createMashRunner({ handlers, logger }), logger };
};
const cfg = { on: [{ do: 'toast', after: 1 }, { do: 'mute', after: 2 }, { do: 'friction', after: 3 }] };

describe('createMashRunner', () => {
  it('always logs, and runs only actions whose threshold is reached', async () => {
    const { calls, runner } = mk();
    await runner.run({ burst: 1 }, cfg);
    expect(calls).toEqual(['log', 'toast']);
    calls.length = 0;
    await runner.run({ burst: 3 }, cfg);
    expect(calls).toEqual(['log', 'toast', 'mute', 'friction']);
  });

  it('does not log twice when log is listed', async () => {
    const { calls, runner } = mk();
    await runner.run({ burst: 1 }, { on: [{ do: 'log', after: 1 }] });
    expect(calls).toEqual(['log']);
  });

  it('logs and skips an unknown action, and survives a throwing handler', async () => {
    const { runner, logger, calls } = mk();
    const r = createMashRunner({ logger, handlers: { log: () => calls.push('log'), toast: () => { throw new Error('boom'); }, friction: () => calls.push('friction') } });
    await r.run({ burst: 1 }, { on: [{ do: 'confetti' }, { do: 'toast' }, { do: 'friction' }] });
    expect(calls).toEqual(['log', 'friction']);
    expect(logger.warn).toHaveBeenCalledWith('piano.mash.action-unknown', expect.objectContaining({ do: 'confetti' }));
    expect(logger.warn).toHaveBeenCalledWith('piano.mash.action-failed', expect.objectContaining({ do: 'toast' }));
  });
});

describe('createMuteController', () => {
  it('turns local control off and back on after the timer', () => {
    vi.useFakeTimers();
    const set = vi.fn(() => true);
    const m = createMuteController({ setLocalControl: set });
    expect(m.mute(15)).toBe(true);
    expect(set).toHaveBeenLastCalledWith(false);
    vi.advanceTimersByTime(15000);
    expect(set).toHaveBeenLastCalledWith(true);
    expect(m.isPending()).toBe(false);
    vi.useRealTimers();
  });

  it('restores on dispose (unmount) before the timer fires', () => {
    vi.useFakeTimers();
    const set = vi.fn(() => true);
    const m = createMuteController({ setLocalControl: set });
    m.mute(60);
    m.dispose();
    expect(set).toHaveBeenLastCalledWith(true);
    vi.advanceTimersByTime(60000);
    expect(set).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('keeps a failed restore pending and retries when the link is back', () => {
    vi.useFakeTimers();
    let up = true;
    const set = vi.fn(() => up);
    const m = createMuteController({ setLocalControl: set });
    m.mute(5);
    up = false;
    vi.advanceTimersByTime(5000);
    expect(m.isPending()).toBe(true);
    up = true;
    m.onLinkUp();
    expect(m.isPending()).toBe(false);
    vi.useRealTimers();
  });

  it('does not claim a mute it could not send', () => {
    const m = createMuteController({ setLocalControl: () => false });
    expect(m.mute(5)).toBe(false);
    expect(m.isPending()).toBe(false);
  });
});
