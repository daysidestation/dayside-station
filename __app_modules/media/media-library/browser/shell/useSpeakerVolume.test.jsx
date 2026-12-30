import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const api = vi.hoisted(() => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../../frontend/src/lib/api.mjs', () => api);

const { useSpeakerVolume } = await import('./useSpeakerVolume.js');

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const paths = () => api.DaysideAPI.mock.calls.map(([path]) => path);
const READ = 'api/v1/device/screen-a/volume';

beforeEach(() => { vi.useFakeTimers(); api.DaysideAPI.mockReset(); });
afterEach(() => { vi.useRealTimers(); });

describe('useSpeakerVolume', () => {
  it.each([
    ['no answer', () => Promise.reject(new Error('timeout'))],
    ['an answer without a level', () => Promise.resolve({ ok: false, error: 'off' })],
  ])('asks again after %s, waiting longer each time, until it has the level', async (_name, failing) => {
    api.DaysideAPI.mockImplementation(failing);
    const { result } = renderHook(() => useSpeakerVolume('screen-a', true));
    await flush();
    expect(result.current.level).toBeNull();
    await wait(999); expect(paths()).toHaveLength(1);
    await wait(1); expect(paths()).toHaveLength(2);
    await wait(1999); expect(paths()).toHaveLength(2);
    api.DaysideAPI.mockResolvedValue({ ok: true, level: 30 });
    await wait(1);
    expect(result.current).toMatchObject({ level: 30, words: null });
    await wait(120000);
    expect(paths()).toEqual([READ, READ, READ]);
  });

  it('stops asking once it is closed', async () => {
    api.DaysideAPI.mockRejectedValue(new Error('timeout'));
    const { unmount } = renderHook(() => useSpeakerVolume('screen-a', true));
    await flush();
    unmount();
    await wait(60000);
    expect(paths()).toHaveLength(1);
  });

  it('says that the device steps by itself, also while its level is not known', async () => {
    api.DaysideAPI.mockResolvedValue({ ok: false, error: 'off', relativeSteps: true });
    const { result } = renderHook(() => useSpeakerVolume('screen-a', true));
    await flush();
    expect(result.current).toMatchObject({ level: null, relative: true });
  });

  it('reads the level again after a step whose answer does not say it', async () => {
    api.DaysideAPI.mockImplementation((path) => Promise.resolve(path.endsWith('+') ? { ok: true, stepped: 1 } : { ok: true, level: 30, relativeSteps: true }));
    const { result } = renderHook(() => useSpeakerVolume('screen-a', true));
    await flush();
    api.DaysideAPI.mockImplementation((path) => Promise.resolve(path.endsWith('+') ? { ok: true, stepped: 1 } : { ok: true, level: 32, relativeSteps: true }));
    act(() => { result.current.onStep(1); });
    await flush();
    expect(paths()).toEqual([READ, `${READ}/+`, READ]);
    expect(result.current).toMatchObject({ level: 32, disabled: false });
  });
});
