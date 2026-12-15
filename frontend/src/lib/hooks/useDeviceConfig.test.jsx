import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DaysideAPI } from '../api.mjs';
import { useDeviceConfig } from './useDeviceConfig.js';

vi.mock('../api.mjs', () => ({ DaysideAPI: vi.fn() }));

describe('useDeviceConfig', () => {
  it('shares a pending roster across consumers with independent recovery policies', async () => {
    const request = Promise.withResolvers();
    DaysideAPI.mockReturnValueOnce(request.promise);
    const fleet = renderHook(() => useDeviceConfig({ retryTransient: false, clearDataOnError: true }));
    const labels = renderHook(() => useDeviceConfig());
    await waitFor(() => expect(DaysideAPI).toHaveBeenCalledTimes(1));
    const [path, , method, { signal }] = DaysideAPI.mock.calls[0];
    expect(path).toBe('api/v1/device/config');
    expect(method).toBe('GET');

    fleet.unmount();
    await act(async () => request.resolve({ devices: { lounge: { name: 'Lounge screen' } } }));
    expect(signal.aborted).toBe(false);
    expect(labels.result.current.devices).toEqual({ lounge: { name: 'Lounge screen' } });
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
  });
});
