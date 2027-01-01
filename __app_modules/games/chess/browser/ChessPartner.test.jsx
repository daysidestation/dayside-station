import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ChessPartner, { PARTNER_IDLE_MS } from "./ChessPartner.jsx";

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
    expect(act).toHaveBeenCalledWith('join', 'live-1', { player: { id: 'kid-b', name: 'Kid B' }, deviceId: null });
  });

  it('joins as a visitor when the page says so', () => {
    const act = vi.fn(async () => ({ error: null }));
    const offer = { id: 'live-1', state: 'open', host: { id: 'kid-a', name: 'Kid A' }, guest: null, moves: [] };
    render(<ChessPartner playerId="visitor-1" playerName="Jo" visitor live={liveWith([offer], act)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    expect(act).toHaveBeenCalledWith('join', 'live-1', { player: { id: 'visitor-1', name: 'Jo', visitor: true }, deviceId: null });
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

  it('still shows the pieces each side took when the piece pictures are not installed', () => {
    const fen = 'rnbqkbnr/ppp1pppp/8/3P4/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2';
    render(<ChessPartner playerId="kid-b" live={liveWith([playing({ fen, turn: 'b' })])} />);
    const piece = screen.getByRole('img', { name: 'Took 1' }).querySelector('img');
    fireEvent.error(piece);
    expect(piece.getAttribute('src')).toMatch(/^data:image\/svg/);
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

  it('says when a Join is refused: a game that is gone takes Join away, a failure offers Try again', async () => {
    const offer = { id: 'live-1', state: 'open', host: { id: 'kid-a', name: 'Kid A' }, guest: null, moves: [] };
    const refused = vi.fn(async () => ({ error: 'not_open', game: offer }));
    const { unmount } = render(<ChessPartner playerId="kid-b" live={liveWith([offer], refused)} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Join' })); });
    expect(screen.getByText('That game has already started.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
    unmount();

    const failed = vi.fn(async () => ({ error: 'network', game: null }));
    render(<ChessPartner playerId="kid-b" live={liveWith([offer], failed)} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Join' })); });
    expect(screen.getByText("Couldn't join. Try again.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('stops saying this child is here once their own move has gone untouched, and says so again on a touch', async () => {
    vi.useFakeTimers();
    try {
      const act = vi.fn(async () => ({ error: null }));
      const onBeat = vi.fn();
      render(<ChessPartner playerId="kid-b" live={liveWith([playing()], act)} onBeat={onBeat} />);
      const beats = () => act.mock.calls.filter(([what]) => what === 'presence').length;
      expect(beats()).toBe(1);
      vi.advanceTimersByTime(PARTNER_IDLE_MS + 30_000);
      const atIdle = beats();
      const beatsAtIdle = onBeat.mock.calls.length;
      vi.advanceTimersByTime(60_000);
      expect(beats()).toBe(atIdle);
      expect(onBeat.mock.calls.length).toBe(beatsAtIdle);
      fireEvent.pointerDown(square('e2'));
      vi.advanceTimersByTime(10_000);
      expect(beats()).toBeGreaterThan(atIdle);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps saying this child is here while they wait for the partner's move", () => {
    vi.useFakeTimers();
    try {
      const act = vi.fn(async () => ({ error: null }));
      render(<ChessPartner playerId="kid-b" live={liveWith([playing({ fen: AFTER_E4, turn: 'b' })], act)} />);
      const before = act.mock.calls.length;
      vi.advanceTimersByTime(PARTNER_IDLE_MS + 60_000);
      expect(act.mock.calls.filter(([what]) => what === 'presence').length).toBeGreaterThan(before + 10);
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts this child's idle clock when their turn arrives, however long the partner took", () => {
    vi.useFakeTimers();
    try {
      const act = vi.fn(async () => ({ error: null }));
      const theirs = playing({ fen: AFTER_E4, turn: 'b' });
      const view = render(<ChessPartner playerId="kid-b" live={liveWith([theirs], act)} />);
      vi.advanceTimersByTime(PARTNER_IDLE_MS + 60_000); // a long turn at the piano, untouched here
      const mine = playing({ fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2', turn: 'w', revision: 4,
        moves: [{ ply: 0, by: 'kid-b', color: 'w', from: 'e2', to: 'e4', san: 'e4' }, { ply: 1, by: 'kid-a', color: 'b', from: 'e7', to: 'e5', san: 'e5' }] });
      view.rerender(<ChessPartner playerId="kid-b" live={liveWith([mine], act)} />);
      const before = act.mock.calls.filter(([what]) => what === 'presence').length;
      vi.advanceTimersByTime(60_000);
      expect(act.mock.calls.filter(([what]) => what === 'presence').length).toBeGreaterThan(before + 3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the board of a paused game up, and asks for nothing until it goes on', () => {
    vi.useFakeTimers();
    try {
      const act = vi.fn(async () => ({ error: null }));
      const view = render(<ChessPartner playerId="kid-b" live={liveWith([playing()], act)} />);
      const beats = () => act.mock.calls.filter(([what]) => what === 'presence').length;
      fireEvent.click(screen.getByRole('button', { name: 'Resign' }));
      view.rerender(<ChessPartner playerId="kid-b" live={liveWith([playing({ state: 'paused', revision: 3 })], act)} />);
      expect(screen.getByRole('status').textContent).toBe('The game is paused');
      expect(screen.queryAllByRole('button', { name: /resign|end game|done/i })).toEqual([]);
      const before = act.mock.calls.length;
      fireEvent.click(square('e2'));
      fireEvent.click(square('e4'));
      vi.advanceTimersByTime(PARTNER_IDLE_MS + 60_000);
      expect(act.mock.calls).toHaveLength(before);

      // Nobody touched this screen during the pause. Their time on the move starts when the game goes on.
      const atResume = beats();
      view.rerender(<ChessPartner playerId="kid-b" live={liveWith([playing({ revision: 4 })], act)} />);
      expect(screen.getByRole('status').textContent).toBe('Your move');
      expect(screen.getByRole('button', { name: 'Resign' })).toBeTruthy();
      vi.advanceTimersByTime(60_000);
      expect(beats()).toBeGreaterThan(atResume + 3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the page window open while the game is paused, without saying that this child is here', () => {
    vi.useFakeTimers();
    try {
      const act = vi.fn(async () => ({ error: null }));
      const onBeat = vi.fn();
      const show = (game) => <ChessPartner playerId="kid-b" live={liveWith([game], act)} onBeat={onBeat} />;
      const view = render(show(playing({ state: 'paused' })));
      expect(onBeat).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(PARTNER_IDLE_MS + 60_000);
      expect(onBeat.mock.calls.length).toBeGreaterThan(15);
      expect(act).not.toHaveBeenCalled();
      view.rerender(show(playing({ state: 'ended', result: { reason: 'left', by: 'kid-a' } })));
      const atEnd = onBeat.mock.calls.length;
      vi.advanceTimersByTime(60_000);
      expect(onBeat).toHaveBeenCalledTimes(atEnd);
    } finally {
      vi.useRealTimers();
    }
  });
});
