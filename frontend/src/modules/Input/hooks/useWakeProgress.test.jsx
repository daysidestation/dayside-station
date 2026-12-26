import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

const bus = vi.hoisted(() => ({ subscribe: vi.fn(() => () => {}), subscribeTopic: vi.fn(() => () => {}) }));
vi.mock('../../../services/WebSocketService.js', () => ({ default: bus, wsService: bus }));
import { useWakeProgress } from './useWakeProgress.js';

afterEach(() => { cleanup(); bus.subscribe.mockClear(); bus.subscribeTopic.mockReset(); bus.subscribeTopic.mockReturnValue(() => {}); });

it('subscribes to only the active device topic and applies wake-progress events', () => {
  const { result } = renderHook(() => useWakeProgress('device-42'));
  expect(bus.subscribeTopic).toHaveBeenCalledWith('homeline:device-42', expect.any(Function));
  expect(bus.subscribe).not.toHaveBeenCalled();
  const onMessage = bus.subscribeTopic.mock.calls[0][1];
  act(() => onMessage({ topic: 'homeline:device-42', type: 'other', step: 'power', status: 'failed' }));
  expect(result.current.progress).toMatchObject({ power: null });
  act(() => onMessage({ topic: 'homeline:device-42', type: 'wake-progress', step: 'power', status: 'running' }));
  expect(result.current.progress).toMatchObject({ power: 'running' });
});

it('releases the prior device topic when the active device changes', () => {
  const firstOff = vi.fn();
  const secondOff = vi.fn();
  bus.subscribeTopic.mockReturnValueOnce(firstOff).mockReturnValueOnce(secondOff);
  const { result, rerender, unmount } = renderHook(({ deviceId }) => useWakeProgress(deviceId), { initialProps: { deviceId: 'device-42' } });
  const stale = bus.subscribeTopic.mock.calls[0][1];
  rerender({ deviceId: 'device-43' });
  expect(firstOff).toHaveBeenCalledOnce();
  expect(bus.subscribeTopic).toHaveBeenLastCalledWith('homeline:device-43', expect.any(Function));
  act(() => stale({ type: 'wake-progress', step: 'power', status: 'failed' }));
  expect(result.current.progress.power).toBeNull();
  unmount();
  expect(secondOff).toHaveBeenCalledOnce();
});
