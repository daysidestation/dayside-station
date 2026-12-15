// @vitest-environment dayside-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('./PianoConfig.jsx', () => ({ usePianoKioskConfig: vi.fn() }));

import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { usePianoKioskConfig } from './PianoConfig.jsx';
import { useScreenControl } from './useScreenControl.js';

function setConfig(deviceId) {
  usePianoKioskConfig.mockReturnValue({ config: { screensaver: { deviceId } } });
}

describe('useScreenControl.turnOffScreen', () => {
  beforeEach(() => {
    DaysideAPI.mockReset();
    usePianoKioskConfig.mockReset();
  });
  afterEach(() => { delete global.dayside; });

  it('uses the kiosk bridge and makes no API call when the bridge is present', async () => {
    const turnScreenOff = vi.fn();
    global.dayside = { screen: (on) => (on ? true : turnScreenOff()) };
    setConfig('piano-tablet');
    const { result } = renderHook(() => useScreenControl());

    let out;
    await act(async () => { out = await result.current.turnOffScreen(); });

    expect(turnScreenOff).toHaveBeenCalledTimes(1);
    expect(DaysideAPI).not.toHaveBeenCalled();
    expect(out).toEqual({ ok: true, lever: 'bridge' });
  });

  it('falls back to the backend API when the bridge is unavailable', async () => {
    setConfig('piano-tablet');
    DaysideAPI.mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useScreenControl());

    let out;
    await act(async () => { out = await result.current.turnOffScreen(); });

    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/device/piano-tablet/screen/override', { state: 'off' }, 'POST');
    expect(out).toEqual({ ok: true, lever: 'api' });
  });

  it('bridge works even when deviceId is null (the robustness point)', async () => {
    const turnScreenOff = vi.fn();
    global.dayside = { screen: (on) => (on ? true : turnScreenOff()) };
    setConfig(null);
    const { result } = renderHook(() => useScreenControl());

    let out;
    await act(async () => { out = await result.current.turnOffScreen(); });

    expect(turnScreenOff).toHaveBeenCalledTimes(1);
    expect(DaysideAPI).not.toHaveBeenCalled();
    expect(out.ok).toBe(true);
  });

  it('returns the no-path status when neither bridge nor deviceId is available', async () => {
    setConfig(null);
    const { result } = renderHook(() => useScreenControl());

    let out;
    await act(async () => { out = await result.current.turnOffScreen(); });

    expect(DaysideAPI).not.toHaveBeenCalled();
    expect(out).toEqual({ ok: false, lever: 'none', error: 'no screen-control path' });
  });

  it('reports a rejected backend response', async () => {
    setConfig('piano-tablet');
    DaysideAPI.mockResolvedValue({ ok: false, error: 'device offline' });
    const { result } = renderHook(() => useScreenControl());

    let out;
    await act(async () => { out = await result.current.turnOffScreen(); });

    expect(out).toEqual({ ok: false, lever: 'api', error: 'device offline' });
  });
});
