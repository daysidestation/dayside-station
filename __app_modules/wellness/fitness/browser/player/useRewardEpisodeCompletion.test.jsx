import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const api = vi.hoisted(() => ({ DaysideAPI: vi.fn() }));
vi.mock('@/lib/api.mjs', () => api);
vi.mock('@/lib/logging/Logger.js', () => {
  const l = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => l };
  return { getLogger: () => l, default: () => l };
});

import { useRewardEpisodeCompletion } from './useRewardEpisodeCompletion.js';

const item = { contentId: 'plex:9', reward: { childId: 'child-a', schoolDay: '2026-12-16' } };
const tick = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(5000); }); };

describe('useRewardEpisodeCompletion', () => {
  let pct;
  beforeEach(() => {
    vi.useFakeTimers();
    api.DaysideAPI.mockReset();
    api.DaysideAPI.mockResolvedValue(null);
    pct = 0;
  });
  afterEach(() => vi.useRealTimers());

  it('reports once at >= 90', async () => {
    renderHook(() => useRewardEpisodeCompletion({ item, getPercent: () => pct }));
    pct = 89; await tick();
    expect(api.DaysideAPI).not.toHaveBeenCalled();
    pct = 90; await tick();
    expect(api.DaysideAPI).toHaveBeenCalledTimes(1);
    expect(api.DaysideAPI).toHaveBeenCalledWith(
      'api/v1/fitness/reward-episodes/child-a/complete',
      { episodeId: 'plex:9', percent: 90 },
      'POST'
    );
    pct = 95; await tick();
    expect(api.DaysideAPI).toHaveBeenCalledTimes(1);
  });

  it('retries on the next tick after a failure', async () => {
    api.DaysideAPI.mockRejectedValueOnce(new Error('HTTP 500'));
    pct = 95;
    renderHook(() => useRewardEpisodeCompletion({ item, getPercent: () => pct }));
    await tick();
    expect(api.DaysideAPI).toHaveBeenCalledTimes(1);
    await tick();
    expect(api.DaysideAPI).toHaveBeenCalledTimes(2);
    await tick();
    expect(api.DaysideAPI).toHaveBeenCalledTimes(2);
  });

  it('skips a null percent', async () => {
    renderHook(() => useRewardEpisodeCompletion({ item, getPercent: () => null }));
    await tick();
    expect(api.DaysideAPI).not.toHaveBeenCalled();
  });

  it('does nothing without reward', async () => {
    pct = 100;
    renderHook(() => useRewardEpisodeCompletion({ item: { contentId: 'plex:9' }, getPercent: () => pct }));
    await tick();
    expect(api.DaysideAPI).not.toHaveBeenCalled();
  });

  it('reports again for a new contentId', async () => {
    pct = 100;
    const { rerender } = renderHook(({ it }) => useRewardEpisodeCompletion({ item: it, getPercent: () => pct }), { initialProps: { it: item } });
    await tick();
    rerender({ it: { ...item, contentId: 'plex:10' } });
    await tick();
    expect(api.DaysideAPI).toHaveBeenCalledTimes(2);
    expect(api.DaysideAPI.mock.calls[1][1].episodeId).toBe('plex:10');
  });
});
