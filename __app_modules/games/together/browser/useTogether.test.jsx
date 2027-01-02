import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const subscribers = [];
vi.mock('../../../../frontend/src/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (topic, callback) => { subscribers.push({ topic, callback }); },
}));

import { useTogether } from './useTogether.js';

const invitation = { id: 'i1', title: 'chess', state: 'waiting', from: { screenId: 'kiosk', screenName: 'Piano' }, to: { screenId: 'office', screenName: 'Office' } };

describe('useTogether', () => {
  it('reads the screen\'s queue, takes a pushed frame for this screen and ignores one for another', async () => {
    const api = { screen: vi.fn(async () => ({ error: null, shown: invitation, queued: 1, out: null })) };
    const { result } = renderHook(() => useTogether({ screenId: 'office', api, pollMs: 60_000 }));
    await waitFor(() => expect(result.current.shown).toEqual(invitation));
    expect(result.current.queued).toBe(1);
    const push = () => subscribers.at(-1).callback;
    expect(subscribers.at(-1).topic).toBe('game-together');
    act(() => push()({ event: 'screen', screenId: 'kiosk', state: { shown: null, queued: 0, out: null } }));
    expect(result.current.shown).toEqual(invitation);
    act(() => push()({ event: 'screen', screenId: 'office', state: { shown: null, queued: 0, out: null } }));
    expect(result.current.shown).toBeNull();
  });

  it('reads again on its interval so a lost frame is caught, and reads nothing while disabled', async () => {
    vi.useFakeTimers();
    const api = { screen: vi.fn(async () => ({ error: null, shown: null, queued: 0, out: null })) };
    const { rerender } = renderHook(({ enabled }) => useTogether({ screenId: 'office', api, enabled, pollMs: 1000 }), { initialProps: { enabled: true } });
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(api.screen.mock.calls.length).toBeGreaterThanOrEqual(3);
    rerender({ enabled: false });
    const before = api.screen.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(api.screen).toHaveBeenCalledTimes(before);
    vi.useRealTimers();
  });
});
