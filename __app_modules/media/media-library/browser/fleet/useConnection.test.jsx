import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIST_WAIT_MS, useOverdue } from './useConnection.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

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
