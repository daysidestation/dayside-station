import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ChessPartner from "./ChessPartner.jsx";

vi.mock("../../../../frontend/src/hooks/useWebSocket.js", () => ({ useWebSocketSubscription: () => {} }));

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
const square = (name) => document.querySelector(`[data-square="${name}"]`);

function playing(over = {}) {
  return {
    id: 'live-1', state: 'playing', fen: START, turn: 'w', check: false, moves: [], revision: 2,
    host: { id: 'kid-a', name: 'Kid A', color: 'b', away: false, awayMs: 0 },
    guest: { id: 'kid-b', name: 'Kid B', color: 'w', away: false, awayMs: 0 },
    result: null, timing: { endOfferAfterMs: 120000 }, createdAt: '2026-12-15T16:00:00Z', ...over,
  };
}

const liveWith = (games, act = vi.fn(async () => ({ error: null }))) => ({ games, act });

describe('the tablet side of a live chess game', () => {
  it('shows nothing with no offer and no game: no chess alone on the tablet', () => {
    const { container } = render(<ChessPartner playerId="kid-b" live={liveWith([])} />);
    expect(container.textContent).toBe('');
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
  });

  it('offers to join a game from the piano, and joins as this player', async () => {
    const act = vi.fn(async () => ({ error: null }));
    const offer = { id: 'live-1', state: 'open', host: { id: 'kid-a', name: 'Kid A' }, guest: null, moves: [] };
    render(<ChessPartner playerId="kid-b" playerName="Kid B" live={liveWith([offer], act)} />);
    expect(screen.getByRole('status').textContent).toBe('Kid A wants to play chess');
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    expect(act).toHaveBeenCalledWith('join', 'live-1', { player: { id: 'kid-b', name: 'Kid B' }, deviceId: 'tablet' });
  });

  it('says why not, with no Join, when the host page does not allow it', () => {
    const offer = { id: 'live-1', state: 'open', host: { id: 'kid-a', name: 'Kid A' }, guest: null, moves: [] };
    render(<ChessPartner playerId="kid-b" live={liveWith([offer])} canJoin={false} lockedReason="School first." />);
    expect(screen.getByText('School first.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
  });

  it('sends a tapped move with the ply it saw, and beats presence while playing', async () => {
    const act = vi.fn(async () => ({ error: null }));
    render(<ChessPartner playerId="kid-b" live={liveWith([playing()], act)} />);
    expect(screen.getByRole('status').textContent).toBe('Your move');
    expect(act).toHaveBeenCalledWith('presence', 'live-1', { by: 'kid-b' });
    fireEvent.click(square('e2'));
    await act.mock.results.at(-1)?.value;
    await (async () => { fireEvent.click(square('e4')); })();
    expect(act).toHaveBeenCalledWith('move', 'live-1', { by: 'kid-b', ply: 0, from: 'e2', to: 'e4' });
  });

  it('does not move on the partner\'s turn', () => {
    const act = vi.fn(async () => ({ error: null }));
    render(<ChessPartner playerId="kid-b" live={liveWith([playing({ fen: AFTER_E4, turn: 'b' })], act)} />);
    expect(screen.getByRole('status').textContent).toBe('Kid A is thinking...');
    fireEvent.click(square('d2'));
    fireEvent.click(square('d4'));
    expect(act.mock.calls.filter(([a]) => a === 'move')).toEqual([]);
  });

  it('moves by keys or a game pad: arrows walk a cursor, Enter taps', async () => {
    const act = vi.fn(async () => ({ error: null }));
    render(<ChessPartner playerId="kid-b" live={liveWith([playing()], act)} />);
    fireEvent.keyDown(window, { key: 'ArrowUp' }); // cursor appears on e2, then steps to e3
    fireEvent.keyDown(window, { key: 'ArrowDown' }); // back to e2
    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    await vi.waitFor(() => expect(square('e2').className).toContain('selected'));
    fireEvent.keyDown(window, { key: 'Enter' });
    await vi.waitFor(() => expect(act).toHaveBeenCalledWith('move', 'live-1', { by: 'kid-b', ply: 0, from: 'e2', to: 'e4' }));
  });

  it('can always resign; can end the game once the partner has been away long enough', async () => {
    const act = vi.fn(async () => ({ error: null }));
    const { rerender } = render(<ChessPartner playerId="kid-b" live={liveWith([playing()], act)} />);
    expect(screen.queryByRole('button', { name: 'End game' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Resign' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, resign' }));
    expect(act).toHaveBeenCalledWith('resign', 'live-1', { by: 'kid-b' });

    const away = playing({ host: { id: 'kid-a', name: 'Kid A', color: 'b', away: true, awayMs: 130000 } });
    rerender(<ChessPartner playerId="kid-b" live={liveWith([away], act)} />);
    expect(screen.getByText('Stepped away')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    expect(act).toHaveBeenCalledWith('end', 'live-1', { by: 'kid-b' });
  });

  it('shows how it ended, and Done puts the game away', async () => {
    const ended = playing({ state: 'ended', result: { reason: 'resigned', winner: 'w', by: 'kid-a' } });
    const { container } = render(<ChessPartner playerId="kid-b" live={liveWith([ended])} />);
    expect(screen.getByRole('status').textContent).toBe('Kid A resigned. You won!');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Done' })); });
    expect(container.textContent).toBe('');
  });
});
