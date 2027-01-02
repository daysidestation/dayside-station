import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: api }));
import { usePianoConfig } from './usePianoConfig.js';

beforeEach(() => { api.mockReset(); });

it('gets its keyboard and scripts with the piano settings, never from the device list', async () => {
  api.mockImplementation(async path => path === 'api/v1/piano/display-config'
    ? { parsed: { games: { active: true } }, householdTimezone: 'UTC', visualizer: { keyboard: { startNote: 28 }, on_open: 'open_it', on_close: 'close_it' } } : {});
  const { result, unmount } = renderHook(() => usePianoConfig());
  await waitFor(() => expect(result.current.deviceConfig?.keyboard).toEqual({ startNote: 28 }));
  expect(result.current).toMatchObject({ gamesConfig: { active: true }, timezone: 'UTC' });
  unmount();
  expect(api.mock.calls.map(([path]) => path)).toEqual(
    ['api/v1/piano/display-config', '/api/v1/home/ha/script/open_it', '/api/v1/home/ha/script/close_it']);
});

it('allows another config request after the automatic retry window', async () => {
  const { act } = await import('@testing-library/react');
  vi.useFakeTimers();
  try {
    api.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => usePianoConfig());
    await act(async () => vi.advanceTimersByTimeAsync(17000));
    expect(result.current.configFailed).toBe(true);
    api.mockResolvedValue({ parsed: { games: {} } });
    await act(async () => result.current.retryConfig());
    expect(result.current).toMatchObject({ configFailed: false, appConfig: { games: {} } });
  } finally { vi.useRealTimers(); }
});

it('keeps the visualizer open through a manual retry of missing settings', async () => {
  const { act } = await import('@testing-library/react');
  const visualizer = { on_open: 'open_it', on_close: 'close_it' };
  api.mockResolvedValueOnce({ visualizer }).mockResolvedValue({ parsed: {}, visualizer });
  const { result, unmount } = renderHook(() => usePianoConfig());
  await waitFor(() => expect(result.current.configFailed).toBe(true));
  await act(async () => result.current.retryConfig());
  const closes = () => api.mock.calls.filter(([path]) => path.endsWith('/close_it'));
  expect(result.current.appConfig).toEqual({});
  expect(closes()).toHaveLength(0);
  unmount();
  expect(closes()).toHaveLength(1);
});

it('stops after a refused configuration', async () => {
  api.mockRejectedValueOnce({ status: 403 });
  const { result } = renderHook(() => usePianoConfig());
  await waitFor(() => expect(result.current.configRefused).toBe(true));
  expect(result.current.configFailed).toBe(true);
});
