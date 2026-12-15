import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { liveSessionFrom, useLiveChessBoard } from './useLiveChessBoard.js';
import { projectChessAuthorityState } from './chessGameState.js';

const snapshot = (over = {}) => ({
  id: 'live-1', state: 'playing', revision: 3, createdAt: 1, fen: 'x',
  moves: [
    { ply: 0, by: 'kid-a', color: 'w', from: 'e2', to: 'e4', san: 'e4' },
    { ply: 1, by: 'kid-b', color: 'b', from: 'e7', to: 'e5', san: 'e5' },
  ],
  ...over,
});

describe('a live game as the chess screen\'s authority', () => {
  it('is the server\'s move list, replayable by the screen\'s own projection', () => {
    const session = liveSessionFrom(snapshot());
    expect(session.header).toMatchObject({ session_id: 'live-1', revision: 3 });
    expect(Number.isInteger(session.header.seed)).toBe(true);
    const projected = projectChessAuthorityState(session.state, { playerColor: 'w', seed: session.header.seed });
    expect(projected.history.map((m) => m.san)).toEqual(['e4', 'e5']);
    expect(projected.status.turn).toBe('w');
  });

  it('keeps one deal seed for the whole game, so the board is not re-dealt on every move', () => {
    const a = liveSessionFrom(snapshot());
    const b = liveSessionFrom(snapshot({ revision: 9, moves: snapshot().moves.slice(0, 1) }));
    expect(a.header.seed).toBe(b.header.seed);
    expect(liveSessionFrom(snapshot({ id: 'live-2' })).header.seed).not.toBe(a.header.seed);
  });

  it('sends a move to the server with the ply it saw, and answers with the server\'s board', async () => {
    const after = snapshot({ revision: 4, moves: [...snapshot().moves, { ply: 2, by: 'kid-a', color: 'w', from: 'g1', to: 'f3', san: 'Nf3' }] });
    const sendMove = vi.fn(async () => ({ game: after, error: null }));
    const { result } = renderHook(() => useLiveChessBoard({ game: snapshot(), sendMove }));
    expect(result.current.ready).toBe(true);
    let answered;
    await act(async () => { answered = await result.current.move({ from: 'g1', to: 'f3' }); });
    expect(sendMove).toHaveBeenCalledWith({ ply: 2, from: 'g1', to: 'f3' });
    expect(answered.state.history).toHaveLength(3);
  });

  it('throws on a refused move, so the piece stays in hand', async () => {
    const sendMove = vi.fn(async () => ({ game: snapshot(), error: 'not_your_turn' }));
    const { result } = renderHook(() => useLiveChessBoard({ game: snapshot(), sendMove }));
    await expect(result.current.move({ from: 'g1', to: 'f3' })).rejects.toThrow('not_your_turn');
  });

  it('is not ready without a game, and has no takeback', async () => {
    const { result } = renderHook(() => useLiveChessBoard({ game: null, sendMove: vi.fn() }));
    expect(result.current.ready).toBe(false);
    await expect(result.current.takeback(1)).rejects.toThrow();
  });
});
