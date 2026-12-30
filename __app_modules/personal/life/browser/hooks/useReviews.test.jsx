import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { notifySessionChange } from '@/lib/auth.js';
import { renderHook, waitFor, act } from '@testing-library/react';

const api = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...a) => api(...a) }));
import { reviewApi, reviewFailure, useReviews } from "./useReviews.js";

const httpError = (status, code) => Object.assign(new Error(`HTTP ${status}`), { status, body: code ? { error: code } : undefined });
beforeEach(() => api.mockReset());

describe('reviewFailure', () => {
  it.each([
    [401, 'login_required', 'signin'],
    [404, 'not_found', 'missing'],
    [409, 'stale_revision', 'stale'],
    [409, 'frozen', 'refused'],
    [400, 'invalid', 'refused'],
    [500, 'save_failed', 'failed'],
    [undefined, undefined, 'failed'],
  ])('maps %s %s to %s', (status, code, kind) => {
    expect(reviewFailure(httpError(status, code))).toEqual({ kind, code: code ?? null, status: status ?? null });
  });
});

describe('reviewApi', () => {
  it('names a review in the request body and never in the path', async () => {
    api.mockResolvedValue({});
    const period = { start: '2025-06-01', end: '2026-06-01', zone: 'UTC' };
    await reviewApi.list();
    await reviewApi.create('When did the garden do well?', period);
    await reviewApi.load('aaa111');
    await reviewApi.save('aaa111', 2, { cursor: 3, memory: ['m'] });
    await reviewApi.moments('aaa111', 3);
    await reviewApi.seal('aaa111', 4);
    await reviewApi.followUp('aaa111', 5, { saw: 's', affectedDay: 'a', worthIt: 'yes' });
    expect(api.mock.calls).toEqual([
      ['api/v1/life/reviews'],
      ['api/v1/life/reviews', { question: 'When did the garden do well?', period }, 'POST'],
      ['api/v1/life/reviews/load', { id: 'aaa111' }, 'POST'],
      ['api/v1/life/reviews/save', { cursor: 3, memory: ['m'], id: 'aaa111', revision: 2 }, 'POST'],
      ['api/v1/life/reviews/moments', { id: 'aaa111', revision: 3 }, 'POST'],
      ['api/v1/life/reviews/seal', { id: 'aaa111', revision: 4 }, 'POST'],
      ['api/v1/life/reviews/followup', { saw: 's', affectedDay: 'a', worthIt: 'yes', id: 'aaa111', revision: 5 }, 'POST'],
    ]);
    for (const [path] of api.mock.calls) {
      expect(path).not.toContain('aaa111');
      expect(path).not.toContain('?');
    }
  });

  it('turns a refusal into an error with a kind, a code and a status, and no server text', async () => {
    api.mockRejectedValueOnce(httpError(409, 'stale_revision'));
    const error = await reviewApi.save('aaa111', 1, {}).catch((e) => e);
    expect(error).toMatchObject({ kind: 'stale', code: 'stale_revision', status: 409 });
    expect(error.message).toBe('review_request_failed');
  });
});

describe('useReviews', () => {
  it('lists the signed-in account\'s reviews', async () => {
    api.mockResolvedValueOnce({ reviews: [{ id: 'aaa111', question: 'When did the garden do well?' }] });
    const { result } = renderHook(() => useReviews());
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.reviews.map((row) => row.id)).toEqual(['aaa111']);
    expect(api.mock.calls[0]).toEqual(['api/v1/life/reviews']);
  });

  it.each([[401, 'login_required', 'signin'], [404, 'not_found', 'unavailable'], [500, 'save_failed', 'error']])(
    'reports %s as %s', async (status, code, expected) => {
      api.mockRejectedValueOnce(httpError(status, code));
      const { result } = renderHook(() => useReviews());
      await waitFor(() => expect(result.current.status).toBe(expected));
      expect(result.current.reviews).toEqual([]);
    },
  );

  it('reads again on refresh', async () => {
    api.mockRejectedValueOnce(httpError(401, 'login_required'));
    const { result } = renderHook(() => useReviews());
    await waitFor(() => expect(result.current.status).toBe('signin'));
    api.mockResolvedValueOnce({ reviews: [] });
    await act(async () => { await result.current.refresh(); });
    expect(result.current.status).toBe('ready');
  });
});

describe('in the phone app', () => {
  beforeEach(() => { window.dayside = { deviceId: 'phone' }; });
  afterEach(() => { delete window.dayside; });

  it('a refused list is a failed read, never a sign-in, and is read again once the phone is signed in', async () => {
    api.mockRejectedValueOnce(Object.assign(new Error('HTTP 401'), { status: 401 })).mockResolvedValue({ reviews: [{ id: 'a' }] });
    const { result } = renderHook(() => useReviews());
    await waitFor(() => expect(result.current.status).toBe('error'));
    await act(async () => notifySessionChange());
    expect(result.current).toMatchObject({ status: 'ready', reviews: [{ id: 'a' }] });
  });

  it('a refused save is a failed save', async () => {
    expect(reviewFailure({ status: 401 })).toMatchObject({ kind: 'failed', status: 401 });
  });
});

it('retains known reviews after a transient failure and clears them after access is denied', async () => {
  api.mockResolvedValueOnce({ reviews: [{ id: 'one' }] })
    .mockRejectedValueOnce(httpError(500)).mockRejectedValueOnce(httpError(403));
  const { result } = renderHook(() => useReviews());
  await waitFor(() => expect(result.current.status).toBe('ready'));
  await act(() => result.current.refresh());
  expect(result.current).toMatchObject({ status: 'ready', reviews: [{ id: 'one' }], refreshFailed: true });
  await act(() => result.current.refresh());
  expect(result.current).toMatchObject({ status: 'error', reviews: [] });
});
