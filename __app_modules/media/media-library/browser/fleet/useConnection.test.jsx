import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let say;
vi.mock('../net/ws.js', () => ({ onStatus: listener => { say = connected => listener({ connected }); return () => {}; }, onReplayComplete: () => () => {} }));

import { RECONNECTING_GRACE_MS } from '../shell/ReconnectingNote.jsx';
import { LIST_WAIT_MS, useConnection, useOverdue } from './useConnection.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('useConnection', () => {
  const wait = ms => act(async () => vi.advanceTimersByTimeAsync(ms));
  const show = hidden => act(async () => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const open = () => {
    const onLost = vi.fn();
    const onOpen = vi.fn();
    const { result } = renderHook(() => useConnection({ onOpen, onLost }));
    act(() => say(true));
    return { result, onLost };
  };

  it('gives a page that wakes without its link the whole wait again', async () => {
    const { result, onLost } = open();
    act(() => say(false));
    await wait(RECONNECTING_GRACE_MS - 100);
    await show(true);
    await wait(60_000);
    expect(result.current).toBe('connected');
    await show(false);
    await wait(RECONNECTING_GRACE_MS - 1);
    expect(result.current).toBe('connected');
    expect(onLost).not.toHaveBeenCalled();
    await wait(1);
    expect(result.current).toBe('lost');
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it('says nothing when the link closed while hidden and is back in time', async () => {
    const { result, onLost } = open();
    await show(true);
    act(() => say(false));
    await wait(60_000);
    await show(false);
    await wait(1_000);
    act(() => say(true));
    await wait(60_000);
    expect(result.current).toBe('connected');
    expect(onLost).not.toHaveBeenCalled();
  });

  it('a loss already told stays told, once', async () => {
    const { result, onLost } = open();
    act(() => say(false));
    await wait(RECONNECTING_GRACE_MS);
    await show(true);
    await show(false);
    expect(result.current).toBe('lost');
    await wait(RECONNECTING_GRACE_MS);
    expect(onLost).toHaveBeenCalledTimes(1);
  });
});

describe('useOverdue', () => {
  const wait = ms => act(async () => vi.advanceTimersByTimeAsync(ms));

  it('gives a new wait its full time after one that ran out', async () => {
    const { result, rerender } = renderHook(({ waiting }) => useOverdue(waiting), { initialProps: { waiting: true } });
    await wait(LIST_WAIT_MS);
    expect(result.current).toBe(true);
    rerender({ waiting: false });
    expect(result.current).toBe(false);
    rerender({ waiting: true });
    expect(result.current).toBe(false);
    await wait(LIST_WAIT_MS - 1);
    expect(result.current).toBe(false);
    await wait(1);
    expect(result.current).toBe(true);
  });
});
