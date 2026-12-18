// @vitest-environment dayside-dom
// frontend/src/modules/Fitness/widgets/FingerprintManager/useFingerprintManager.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
import { DaysideAPI } from '@/lib/api.mjs';
import { useFingerprintManager } from "./useFingerprintManager.js";

beforeEach(() => { DaysideAPI.mockReset(); });

describe('useFingerprintManager', () => {
  it('loads the user list on refresh', async () => {
    DaysideAPI.mockResolvedValueOnce([{ username: 'test-user', admin: false, fingerprints: [] }]);
    const { result } = renderHook(() => useFingerprintManager());
    await act(async () => { await result.current.refresh(); });
    await waitFor(() => expect(result.current.users).toHaveLength(1));
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/fitness/fingerprints');
  });

  it('enroll posts username/finger/clientToken', async () => {
    DaysideAPI.mockResolvedValueOnce({ success: true, finger: 'right-index' });
    const { result } = renderHook(() => useFingerprintManager());
    let resp;
    await act(async () => { resp = await result.current.enroll({ username: 'test-user', finger: 'right-index', clientToken: 'tok' }); });
    expect(resp).toMatchObject({ success: true });
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/fitness/fingerprints/enroll', { username: 'test-user', finger: 'right-index', clientToken: 'tok' }, 'POST');
  });

  it('remove issues a DELETE keyed by finger name', async () => {
    DaysideAPI.mockResolvedValueOnce({ success: true });
    const { result } = renderHook(() => useFingerprintManager());
    await act(async () => { await result.current.remove({ username: 'test-user', finger: 'right-index' }); });
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/fitness/fingerprints', { username: 'test-user', finger: 'right-index' }, 'DELETE');
  });
});

describe('useFingerprintManager list freshness', () => {
  const list = () => [{ username: 'test-user', fingerprints: [{ finger: 'right-index' }, { finger: 'left-thumb' }] }];

  it('drops a removed print at once, before any refresh', async () => {
    DaysideAPI.mockResolvedValueOnce(list()).mockResolvedValueOnce({ success: true });
    const { result } = renderHook(() => useFingerprintManager());
    await act(async () => { await result.current.refresh(); });
    await act(async () => { await result.current.remove({ username: 'test-user', finger: 'right-index' }); });
    expect(result.current.users[0].fingerprints.map((f) => f.finger)).toEqual(['left-thumb']);
  });

  it('a list requested before a removal cannot put the print back', async () => {
    let answer;
    DaysideAPI.mockResolvedValueOnce(list())
      .mockImplementationOnce(() => new Promise((r) => { answer = r; }))
      .mockResolvedValueOnce({ success: true });
    const { result } = renderHook(() => useFingerprintManager());
    await act(async () => { await result.current.refresh(); });
    let slow;
    act(() => { slow = result.current.refresh(); });
    await act(async () => { await result.current.remove({ username: 'test-user', finger: 'right-index' }); });
    await act(async () => { answer(list()); await slow; });
    expect(result.current.users[0].fingerprints.map((f) => f.finger)).toEqual(['left-thumb']);
  });

  it('treats a print that is already gone as removed', async () => {
    const gone = Object.assign(new Error('HTTP 400'), { status: 400, body: { error: 'unknown-fingerprint' } });
    DaysideAPI.mockResolvedValueOnce(list()).mockRejectedValueOnce(gone);
    const { result } = renderHook(() => useFingerprintManager());
    await act(async () => { await result.current.refresh(); });
    let resp;
    await act(async () => { resp = await result.current.remove({ username: 'test-user', finger: 'right-index' }); });
    expect(resp).toMatchObject({ success: true });
    expect(result.current.users[0].fingerprints.map((f) => f.finger)).toEqual(['left-thumb']);
  });

  it('adds an enrolled print at once and passes on who owns a duplicate', async () => {
    const dup = Object.assign(new Error('HTTP 409'), { status: 409, body: { error: 'duplicate-finger', registeredTo: 'Kid', registeredFinger: 'left-thumb' } });
    DaysideAPI.mockResolvedValueOnce(list()).mockResolvedValueOnce({ success: true }).mockRejectedValueOnce(dup);
    const { result } = renderHook(() => useFingerprintManager());
    await act(async () => { await result.current.refresh(); });
    await act(async () => { await result.current.enroll({ username: 'test-user', finger: 'left-index', clientToken: 't' }); });
    expect(result.current.users[0].fingerprints.map((f) => f.finger)).toContain('left-index');
    let resp;
    await act(async () => { resp = await result.current.enroll({ username: 'test-user', finger: 'right-thumb', clientToken: 't' }); });
    expect(resp).toMatchObject({ success: false, registeredTo: 'Kid', registeredFinger: 'left-thumb' });
  });
});
