// @vitest-environment dayside-dom
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const h = vi.hoisted(() => ({ api: null, ws: null, topic: null }));
vi.mock('@/lib/api.mjs', async (importOriginal) => ({ ...await importOriginal(), DaysideAPI: (...args) => h.api(...args) }));
vi.mock('@/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (topic, handler) => { h.topic = topic; h.ws = handler; },
}));

import { useRewardEpisodes, REWARD_STATUS_POLL_MS } from './useRewardEpisodes.js';

const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
const rows = (stateA = 'available') => [
  { childId: 'child-a', state: stateA, schoolDay: '2026-12-16' },
  { childId: 'child-b', state: 'locked', reason: 'not-earned', schoolDay: '2026-12-16' },
];

describe('useRewardEpisodes', () => {
  beforeEach(() => { vi.useFakeTimers(); h.api = vi.fn(async () => rows()); h.ws = null; });
  afterEach(() => vi.useRealTimers());

  it('reads every child\'s status in one call and keys it by child', async () => {
    const { result } = renderHook(() => useRewardEpisodes(['child-a', 'child-b']));
    await settle();
    expect(h.api).toHaveBeenCalledWith('api/v1/fitness/reward-episodes?childIds=child-a%2Cchild-b');
    expect(result.current.byChild['child-a'].state).toBe('available');
    expect(result.current.byChild['child-b'].state).toBe('locked');
  });

  it('polls every 30 s', async () => {
    renderHook(() => useRewardEpisodes(['child-a']));
    await settle();
    expect(REWARD_STATUS_POLL_MS).toBe(30_000);
    expect(h.api).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(30_000); });
    await settle();
    expect(h.api).toHaveBeenCalledTimes(2);
  });

  it('refreshes on a state-gates message and when the page becomes visible', async () => {
    const { result } = renderHook(() => useRewardEpisodes(['child-a']));
    await settle();
    expect(h.topic).toBe('state-gates');
    h.api = vi.fn(async () => rows('claimed'));
    await act(async () => { h.ws({ topic: 'state-gates' }); });
    await settle();
    expect(result.current.byChild['child-a'].state).toBe('claimed');
    h.api = vi.fn(async () => rows('completed'));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await settle();
    expect(h.api).toHaveBeenCalledTimes(1);
    expect(result.current.byChild['child-a'].state).toBe('completed');
  });

  it('a failed read keeps the last statuses; refresh() reads again', async () => {
    const { result } = renderHook(() => useRewardEpisodes(['child-a']));
    await settle();
    h.api = vi.fn(async () => { throw new Error('HTTP 503'); });
    await act(async () => { await result.current.refresh(); });
    expect(result.current.byChild['child-a'].state).toBe('available');
    expect(h.api).toHaveBeenCalledTimes(1);
  });

  it('asks nothing with no children', async () => {
    const { result } = renderHook(() => useRewardEpisodes([]));
    await settle();
    expect(h.api).not.toHaveBeenCalled();
    expect(result.current.byChild).toEqual({});
  });
});
