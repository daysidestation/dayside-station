import { act, renderHook, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useStationHealth } from './useStationHealth.js';
import { useStationConfig } from './useStationConfig.js';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';

const info = vi.hoisted(() => vi.fn());
vi.mock('../../../../frontend/src/lib/logging/Logger.js', () => ({
  default: () => ({ child: context => ({ info: (...args) => info(context, ...args) }) }),
}));
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../frontend/src/lib/ui/createAppLogger.js', () => ({
  createAppLogger: () => ({ debug() {}, warn() {} }),
}));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

it('only reports bounded hardware facts for an opted-in owner and releases timers', () => {
  vi.useFakeTimers();
  const args = { kind: 'workshop', geometry: { layout: { width: 900.4, height: 480 }, orientation: 'landscape', dpr: 2 },
    input: { types: ['keyboard', 'touch'], keyboard_id: 'private' }, inputHealth: 'ready' };
  const h = renderHook(props => useStationHealth({ ...args, ...props }), { initialProps: { enabled: true } });
  h.rerender({ deviceId: 'workbench' });
  act(() => vi.advanceTimersByTime(60000));
  expect(info).not.toHaveBeenCalled();
  h.rerender({ deviceId: 'workbench', enabled: true });
  act(() => vi.advanceTimersByTime(1000));
  expect(info).toHaveBeenCalledWith(expect.objectContaining({ deviceId: 'workbench' }), 'station.health',
    { kind: 'workshop', width: 900, height: 480, dpr: 2, orientation: 'landscape',
      online: true, input: 'keyboard,touch', inputHealth: 'ready' });
  act(() => vi.advanceTimersByTime(60000));
  expect(info).toHaveBeenCalledTimes(2);
  h.unmount();
  act(() => vi.advanceTimersByTime(61000));
  expect(info).toHaveBeenCalledTimes(2);
});

it('refreshes the mounted owner and retains the last ceiling during a transient failure', async () => {
  vi.useFakeTimers();
  DaysideAPI.mockResolvedValueOnce({ stationDefaults: { audio: { ceiling: 0.6 } } })
    .mockResolvedValueOnce({ devices: { desk: { station: { audio: { ceiling: 0.4 } } } } })
    .mockRejectedValueOnce(Object.assign(new Error('offline'), { status: 400 }));
  const h = renderHook(() => useStationConfig('screen', 'desk', {}));
  await act(async () => {});
  expect(h.result.current.values.audio.ceiling).toBe(0.6);
  await act(async () => vi.advanceTimersByTimeAsync(30000));
  expect(h.result.current.values.audio.ceiling).toBe(0.4);
  await act(async () => vi.advanceTimersByTimeAsync(30000));
  expect(h.result.current.values.audio.ceiling).toBe(0.4);
});
