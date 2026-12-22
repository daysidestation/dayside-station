import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const respond = vi.fn();
const user = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ daysideApiResponse: (...a) => respond(...a) }));
vi.mock("../../../../../frontend/src/lib/auth.js", () => ({ getUser: () => user() }));
import { useReviewDue } from "./useReviewDue.js";

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
beforeEach(() => { respond.mockReset(); user.mockReset(); });

describe('useReviewDue', () => {
  it('asks the review route on the signed-in person\'s own Now', async () => {
    user.mockReturnValue({ sub: 'member', sid: 'session-1' });
    respond.mockResolvedValueOnce(json(200, { due: true }));
    const { result } = renderHook(() => useReviewDue('member'));
    await waitFor(() => expect(result.current).toBe(true));
    expect(respond).toHaveBeenCalledTimes(1);
    expect(respond.mock.calls[0][0]).toBe('api/v1/life/reviews/due');
  });

  it.each([
    ['another member is shown', { sub: 'member', sid: 'session-1' }, 'casey'],
    ['the token has no session id', { sub: 'member' }, 'member'],
    ['nobody is signed in', null, 'member'],
    ['no member is shown', { sub: 'member', sid: 'session-1' }, null],
  ])('asks nothing and shows nothing when %s', async (_label, signedIn, shown) => {
    user.mockReturnValue(signedIn);
    const { result } = renderHook(() => useReviewDue(shown));
    await settle();
    expect(respond).not.toHaveBeenCalled();
    expect(result.current).toBe(false);
  });

  it.each([[401], [404], [500]])('shows nothing on a %s answer', async (status) => {
    user.mockReturnValue({ sub: 'member', sid: 'session-1' });
    respond.mockResolvedValueOnce(json(status, { error: 'x' }));
    const { result } = renderHook(() => useReviewDue('member'));
    await settle();
    expect(result.current).toBe(false);
  });

  it('shows nothing when the request fails', async () => {
    user.mockReturnValue({ sub: 'member', sid: 'session-1' });
    respond.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useReviewDue('member'));
    await settle();
    expect(result.current).toBe(false);
  });

  it('drops the indicator when the selector moves to another member', async () => {
    user.mockReturnValue({ sub: 'member', sid: 'session-1' });
    respond.mockResolvedValueOnce(json(200, { due: true }));
    const { result, rerender } = renderHook(({ shown }) => useReviewDue(shown), { initialProps: { shown: 'member' } });
    await waitFor(() => expect(result.current).toBe(true));
    rerender({ shown: 'casey' });
    await waitFor(() => expect(result.current).toBe(false));
    expect(respond).toHaveBeenCalledTimes(1);
  });
});
