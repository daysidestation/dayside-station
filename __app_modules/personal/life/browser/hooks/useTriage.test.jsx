import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { notifySessionChange } from '@/lib/auth.js';
import { renderHook, waitFor, act } from '@testing-library/react';

const api = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...a) => api(...a) }));
vi.mock("./useLifeUser.js", () => ({ useLifeUsername: () => 'alice' }));
import { useTriage } from "./useTriage.js";

beforeEach(() => api.mockReset());

describe('useTriage', () => {
  it('loads the summary for the selected user', async () => {
    api.mockResolvedValueOnce({ enrolled: true });
    const { result } = renderHook(() => useTriage());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(api.mock.calls[0][0]).toBe('api/v1/triage/summary?username=alice');
    expect(result.current.summary).toEqual({ enrolled: true });
  });
  it.each([
    [401, 'login_required', true],
    [403, 'session_user_mismatch', true],
    [403, 'forbidden', false],
  ])('handles %s %s on a write (sign in: %s)', async (status, code, needsLogin) => {
    api.mockResolvedValueOnce({ enrolled: true });
    const { result } = renderHook(() => useTriage());
    await waitFor(() => expect(result.current.loading).toBe(false));
    api.mockRejectedValueOnce(Object.assign(new Error(`HTTP ${status}`), { status, body: { error: code } }));
    let err;
    await act(async () => { err = await result.current.skip('c1').catch((e) => e); });
    expect(err.code).toBe(code);
    expect(result.current.needsLogin).toBe(needsLogin);
    expect(result.current.signInReason).toBe(needsLogin ? code : null);
  });
  it('resolve posts happened to the card', async () => {
    api.mockResolvedValueOnce({ enrolled: true });
    const { result } = renderHook(() => useTriage());
    await waitFor(() => expect(result.current.loading).toBe(false));
    api.mockResolvedValueOnce({ outcome: 'reopened' });
    await act(async () => { await result.current.resolve('c1', false); });
    expect(api).toHaveBeenLastCalledWith('api/v1/triage/cards/c1/resolve?username=alice', { happened: false }, 'POST', undefined);
  });
});

describe('in the phone app', () => {
  beforeEach(() => { window.dayside = { deviceId: 'phone' }; });
  afterEach(() => { delete window.dayside; });
  const refused = () => Object.assign(new Error('HTTP 401'), { status: 401, body: { error: 'login_required' } });

  it('a refused answer asks for no sign-in, so the card and its Retry stay', async () => {
    api.mockResolvedValueOnce({ enrolled: true });
    const { result } = renderHook(() => useTriage());
    await waitFor(() => expect(result.current.loading).toBe(false));
    api.mockRejectedValueOnce(refused());
    let err;
    await act(async () => { err = await result.current.skip('c1').catch((e) => e); });
    expect([err.signInReason, result.current.needsLogin]).toEqual([null, false]);
  });

  it('a refused read starts again once the phone is signed in', async () => {
    api.mockRejectedValueOnce(refused()).mockResolvedValue({ enrolled: true });
    const { result } = renderHook(() => useTriage({ withSession: true }));
    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.needsLogin).toBe(false);
    await act(async () => notifySessionChange());
    expect(result.current.summary).toEqual({ enrolled: true });
  });
});
