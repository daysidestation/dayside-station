// @vitest-environment daylight-dom
/**
 * A held code's re-ask that THROWS (a client that breaks the never-throw
 * promise) is still an outage: the hold keeps asking rather than dying with
 * the work slot taken and the pad stuck on "One moment…".
 */
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({ resolve: vi.fn() }));

vi.mock('../schoolApi.js', () => ({
  schoolApi: {
    selfServiceResolve: (...args) => h.resolve(...args),
    selfServiceAct: vi.fn(),
    selfServicePrinterStatus: vi.fn(),
  },
}));
vi.mock('../schoolLog.js', () => ({
  schoolLog: { selfService: vi.fn(), selfServiceError: vi.fn(), selfServiceDebug: vi.fn() },
}));

import { useSelfService } from './useSelfService.js';

const CARD = { ok: true, code: '123456', subject: 'math', actions: [{ kind: 'print', label: 'Print it' }] };

describe('useSelfService: a throwing re-ask', () => {
  beforeEach(() => { vi.useFakeTimers(); h.resolve.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });

  it('keeps holding and retrying, then opens the card when the server answers', async () => {
    h.resolve
      .mockResolvedValueOnce({ ok: false, status: 502, data: null })
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({ ok: true, status: 200, data: CARD });
    const { result } = renderHook(() => useSelfService({ idleTimeoutSeconds: 0 }));
    await act(async () => { await result.current.submit('123456'); });
    expect(result.current.waiting).toBe('retrying');
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });   // throws
    expect(result.current.waiting).toBe('retrying');
    expect(result.current.heldCode).toBe('123456');
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });   // answers
    expect(h.resolve).toHaveBeenCalledTimes(3);
    expect(result.current.view).toBe('card');
  });
});
