// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

vi.mock('./audioProbeStrategies.js', () => ({ RMS_THRESHOLD: 0.01, STRATEGIES: [{ name: 'audioWorklet', fn: async () => ({ rms: 1, cleanup() {} }) }] }));
import { useAudioProbe } from './useAudioProbe.js';

afterEach(() => vi.unstubAllGlobals());

it('closes the microphone when the page goes before the meter has loaded', async () => {
  const track = { stop: vi.fn() };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } });
  URL.createObjectURL = () => 'blob:x'; URL.revokeObjectURL = () => {};
  let loaded;
  const addModule = vi.fn(() => new Promise(resolve => { loaded = resolve; }));
  const createMediaStreamSource = vi.fn(), close = vi.fn();
  vi.stubGlobal('AudioContext', class { audioWorklet = { addModule }; createMediaStreamSource = createMediaStreamSource; close = close; });
  const devices = [{ deviceId: 'microphone', label: 'Microphone' }];
  const { unmount } = renderHook(() => useAudioProbe(devices));
  await waitFor(() => expect(addModule).toHaveBeenCalled());
  unmount();
  expect(track.stop).toHaveBeenCalled();
  loaded();
  await Promise.resolve(); await Promise.resolve();
  expect(createMediaStreamSource).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(1);
});
