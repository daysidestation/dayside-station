import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

let pushed = null;
vi.mock("../../../../frontend/src/hooks/useWebSocket.js", () => ({
  useWebSocketSubscription: (topic, cb) => { if (topic === 'chess-live') pushed = cb; },
}));
const { useLiveChessGames, useLivePresence } = await import('./useLiveChess.js');

const g = (over) => ({ id: 'live-1', state: 'open', revision: 1, createdAt: 'a', ...over });

function fakeApi(games) {
  return {
    list: vi.fn(async () => ({ games, error: null })),
    move: vi.fn(async () => ({ game: g({ revision: 5, state: 'playing' }), error: 'not_your_turn', status: 409 })),
    get: vi.fn(async () => ({ game: null, error: 'not_found', status: 404 })),
    presence: vi.fn(async () => ({ game: null, error: null })),
  };
}

describe('useLiveChessGames', () => {
  it('reads the games, follows the topic, and never goes back to an older board', async () => {
    const api = fakeApi([g({ revision: 2 })]);
    const { result } = renderHook(() => useLiveChessGames({ api, pollMs: 60_000 }));
    await waitFor(() => expect(result.current.games[0]?.revision).toBe(2));
    act(() => pushed({ topic: 'chess-live', event: 'joined', game: g({ revision: 3, state: 'playing' }) }));
    expect(result.current.games[0].state).toBe('playing');
    act(() => pushed({ topic: 'chess-live', event: 'replay', game: g({ revision: 1 }) }));
    expect(result.current.games[0].revision).toBe(3);
  });

  it('merges the board a refusal carries, and forgets a game the server does not have', async () => {
    const api = fakeApi([g({ revision: 2 })]);
    const { result } = renderHook(() => useLiveChessGames({ api, pollMs: 60_000 }));
    await waitFor(() => expect(result.current.games).toHaveLength(1));
    let answer;
    await act(async () => { answer = await result.current.act('move', 'live-1', {}); });
    expect(answer.error).toBe('not_your_turn');
    expect(result.current.games[0].revision).toBe(5);
    await act(async () => { await result.current.act('get', 'live-1'); });
    expect(result.current.games).toEqual([]);
  });
});

describe('useLivePresence', () => {
  it('beats at once and then on the interval, only while active', () => {
    vi.useFakeTimers();
    const act2 = vi.fn();
    const onBeat = vi.fn();
    const { rerender } = renderHook((p) => useLivePresence(p), {
      initialProps: { gameId: 'live-1', by: 'kid-a', active: true, act: act2, beatMs: 1000, onBeat },
    });
    expect(act2).toHaveBeenCalledWith('presence', 'live-1', { by: 'kid-a' });
    vi.advanceTimersByTime(2000);
    expect(act2).toHaveBeenCalledTimes(3);
    expect(onBeat).toHaveBeenCalledTimes(3);
    rerender({ gameId: 'live-1', by: 'kid-a', active: false, act: act2, beatMs: 1000, onBeat });
    vi.advanceTimersByTime(5000);
    expect(act2).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });
});
