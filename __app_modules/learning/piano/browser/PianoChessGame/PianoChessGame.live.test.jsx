import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

/**
 * Chess with a friend: the same screen, playing a live game held by the server
 * against a player on the tablet (owner, 2026-12-15). It never counts
 * toward the ladder, so nothing here is filed, archived or resumed.
 */

const { mockUsePianoMidi, mockUsePianoMidiNotes } = vi.hoisted(() => ({
  mockUsePianoMidi: vi.fn(() => ({ connected: false, status: 'disconnected' })),
  mockUsePianoMidiNotes: vi.fn(() => ({ activeNotes: new Map(), noteHistory: [] })),
}));

vi.mock('../PianoKiosk/PianoMidiContext.jsx', () => ({
  usePianoMidi: () => mockUsePianoMidi(),
  usePianoMidiNotes: () => mockUsePianoMidiNotes(),
  usePianoMidiOptional: () => mockUsePianoMidi(),
  usePianoMidiNotesOptional: () => mockUsePianoMidiNotes(),
}));

vi.mock('./chessApi.js', () => ({
  requestOpponentMove: vi.fn(async () => null),
  requestOpponentQuip: vi.fn(async () => null),
  requestBestMove: vi.fn(async () => null),
  fetchChessConfig: vi.fn(async () => null),
  saveChessConfig: vi.fn(async () => null),
  saveGameRecord: vi.fn(async () => null),
  archiveGame: vi.fn(async () => null),
  beaconArchive: vi.fn(() => true),
  fetchLadder: vi.fn(async () => null),
  saveGameProgress: vi.fn(async () => null),
  beaconProgress: vi.fn(() => true),
  fetchResumableGame: vi.fn(async () => ({ game: null, window_days: 3 })),
}));

import { PianoChessGame } from './PianoChessGame.jsx';
import { archiveGame, fetchResumableGame, requestOpponentMove, saveGameRecord } from './chessApi.js';
import { DEFAULT_CHORD_SCHEME, squareToChord } from './chordAddress.js';
import MatchGateContext from '../PianoKiosk/modes/Games/MatchGateContext.js';

const notesFor = (square) => squareToChord(square, DEFAULT_CHORD_SCHEME).pitch_classes.map((pc) => 60 + pc);
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function snapshot(over = {}) {
  return {
    id: 'live-1', state: 'playing', revision: 2, createdAt: 1, fen: START, turn: 'w', moves: [],
    host: { id: 'kid-a', name: 'Kid A', color: 'w', away: false },
    guest: { id: 'kid-b', name: 'Kid B', color: 'b', away: false },
    result: null, boardGameDay: {}, ...over,
  };
}

function liveWith(game, over = {}) {
  return {
    game,
    partner: { id: 'kid-b', name: 'Kid B', away: false },
    sendMove: vi.fn(async () => ({ game, error: null })),
    resign: vi.fn(async () => {}),
    newGame: vi.fn(),
    ...over,
  };
}

function harness(element) {
  const view = render(element());
  const play = async (notes) => {
    mockUsePianoMidiNotes.mockReturnValue({ activeNotes: new Map(notes.map((n) => [n, { velocity: 80 }])), noteHistory: [] });
    view.rerender(element());
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    mockUsePianoMidiNotes.mockReturnValue({ activeNotes: new Map(), noteHistory: [] });
    view.rerender(element());
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
  };
  return { ...view, play };
}

describe('chess with a friend on the tablet', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    mockUsePianoMidi.mockReturnValue({ connected: true, status: 'connected' });
    for (const fn of [saveGameRecord, archiveGame, fetchResumableGame, requestOpponentMove]) fn.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    mockUsePianoMidiNotes.mockReturnValue({ activeNotes: new Map(), noteHistory: [] });
  });

  it('plays a move by chords and sends it to the server with the ply it was made on', async () => {
    const live = liveWith(snapshot());
    const { play } = harness(() => <PianoChessGame live={live} currentUser="kid-a" gameConfig={{ addressing: { shuffle: 'never' } }} />);
    await act(async () => {});
    await play(notesFor('e2'));
    await play(notesFor('e2'));
    await play(notesFor('e4'));
    expect(live.sendMove).toHaveBeenCalledWith(expect.objectContaining({ ply: 0, from: 'e2', to: 'e4' }));
    // The computer never moves in a live game, and this screen's resume slot is not used.
    expect(requestOpponentMove).not.toHaveBeenCalled();
    expect(fetchResumableGame).not.toHaveBeenCalled();
    expect(Object.keys(localStorage).filter((k) => k.startsWith('gaming:piano-chess:active'))).toEqual([]);
  });

  it('leaves the piece in the hand when the same board is read again', async () => {
    let live = liveWith(snapshot());
    const { play, rerender } = harness(() => <PianoChessGame live={live} currentUser="kid-a" gameConfig={{ addressing: { shuffle: 'never' } }} />);
    await act(async () => {});
    await play(notesFor('e2'));
    await play(notesFor('e2'));
    // Every few seconds the games are read again, and a partner who steps away changes the game but not its board.
    for (const again of [snapshot(), snapshot({ revision: 3, guest: { id: 'kid-b', name: 'Kid B', color: 'b', away: true } })]) {
      live = { ...live, game: again };
      rerender(<PianoChessGame live={live} currentUser="kid-a" gameConfig={{ addressing: { shuffle: 'never' } }} />);
      await act(async () => {});
      expect(screen.getByText('from e2')).toBeTruthy();
    }
    await play(notesFor('e4'));
    expect(live.sendMove).toHaveBeenCalledWith(expect.objectContaining({ ply: 0, from: 'e2', to: 'e4' }));
  });

  it('shows the partner instead of a computer, with no best move or takeback to ask for', async () => {
    const live = liveWith(snapshot());
    render(<PianoChessGame live={live} currentUser="kid-a" gameConfig={{ addressing: { shuffle: 'never' } }} />);
    await act(async () => {});
    expect(screen.getByText('Playing with you')).toBeTruthy();
    expect(screen.getAllByText('Kid B').length).toBeGreaterThan(0);
    expect(screen.getByText('Waiting for you')).toBeTruthy();
    expect(screen.queryByText('Best move')).toBeNull();
    expect(screen.queryByText('Take it back')).toBeNull();
    expect(screen.getByRole('button', { name: 'Resign' })).toBeTruthy();
  });

  it('resigns on the server, after asking', async () => {
    const live = liveWith(snapshot({ moves: [] }));
    render(<PianoChessGame live={live} currentUser="kid-a" gameConfig={{ addressing: { shuffle: 'never' } }} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    fireEvent.click(screen.getByRole('button', { name: 'Resign' }));
    expect(screen.getByText('Resign this game?')).toBeTruthy();
    expect(screen.getByText('Your friend wins this game.')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Yes, resign' })); });
    expect(live.resign).toHaveBeenCalledTimes(1);
    expect(archiveGame).not.toHaveBeenCalled();
  });

  it('shows how a game the server ended came out, files nothing, and New game asks the tablet again', async () => {
    const ended = snapshot({ state: 'ended', moves: [
      { ply: 0, by: 'kid-a', color: 'w', from: 'e2', to: 'e4', san: 'e4' },
      { ply: 1, by: 'kid-b', color: 'b', from: 'e7', to: 'e5', san: 'e5' },
    ], result: { reason: 'resigned', winner: 'w', by: 'kid-b' } });
    const live = liveWith(ended);
    const onDeactivate = vi.fn();
    render(<PianoChessGame live={live} currentUser="kid-a" onDeactivate={onDeactivate} gameConfig={{ addressing: { shuffle: 'never' } }} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(screen.getByText('Kid B resigned.')).toBeTruthy();
    expect(saveGameRecord).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'New game' }));
    expect(live.newGame).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDeactivate).toHaveBeenCalledTimes(1);
  });

  it('says "Game over", not "Draw", for a game that was left', async () => {
    const live = liveWith(snapshot({ state: 'ended', result: { reason: 'left', winner: null, by: 'kid-b' } }));
    const { container } = render(<PianoChessGame live={live} currentUser="kid-a" gameConfig={{ addressing: { shuffle: 'never' } }} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(container.querySelector('.chess-result__headline').textContent).toBe('Game over');
    expect(screen.getByText('The game was left before the end.')).toBeTruthy();
  });

  it('plays the partner\'s move as it arrives, with the board facing this player', async () => {
    const live = liveWith(snapshot({ host: { id: 'kid-a', name: 'Kid A', color: 'b' }, guest: { id: 'kid-b', name: 'Kid B', color: 'w' } }));
    const element = (game) => <PianoChessGame live={{ ...live, game }} playerColor="b" currentUser="kid-a" gameConfig={{ addressing: { shuffle: 'never' } }} />;
    const view = render(element(live.game));
    await act(async () => {});
    view.rerender(element(snapshot({ revision: 3, moves: [{ ply: 0, by: 'kid-b', color: 'w', from: 'e2', to: 'e4', san: 'e4' }] })));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(view.container.querySelector('[data-square="e4"] img, [data-square="e4"] [data-piece]')).toBeTruthy();
    expect(screen.getByText('Waiting for you')).toBeTruthy();
  });

  it('offers End game once the friend has been away long enough, and ends it on the server', async () => {
    const live = liveWith(snapshot(), { mayEnd: true, end: vi.fn(async () => {}) });
    render(<PianoChessGame live={live} currentUser="kid-a" gameConfig={{ addressing: { shuffle: 'never' } }} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'End game' })); });
    expect(live.end).toHaveBeenCalledTimes(1);
  });

  it('starts the next game from an octave on the result of a game the server ended, with no takeback toast', async () => {
    const live = liveWith(snapshot({ state: 'ended', result: { reason: 'resigned', winner: 'w', by: 'kid-b' } }));
    const element = () => <PianoChessGame live={live} currentUser="kid-a" gameConfig={{ addressing: { shuffle: 'never' } }} />;
    const { play } = harness(element);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    await play([60, 72]);
    expect(live.newGame).toHaveBeenCalled();
    expect(screen.queryByText('No takebacks in a game with a friend.')).toBeNull();
  });

  it('hands a rematch to an armed match gate instead of offering again itself', async () => {
    const live = liveWith(snapshot({ state: 'ended', result: { reason: 'resigned', winner: 'w', by: 'kid-b' } }));
    const gate = { armed: true, requestRematch: vi.fn(), registerCompletion: vi.fn() };
    render(
      <MatchGateContext.Provider value={gate}>
        <PianoChessGame live={live} currentUser="kid-a" gameConfig={{ addressing: { shuffle: 'never' } }} />
      </MatchGateContext.Provider>,
    );
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    fireEvent.click(screen.getByRole('button', { name: 'New game' }));
    expect(gate.requestRematch).toHaveBeenCalledTimes(1);
    expect(live.newGame).not.toHaveBeenCalled();
    expect(gate.registerCompletion).not.toHaveBeenCalled();
  });

  it('says that the game is paused, on either turn, and takes no move, resignation or takeback until it goes on', async () => {
    let live = liveWith(snapshot({ state: 'paused' }));
    const element = () => <PianoChessGame live={live} currentUser="kid-a" gameConfig={{ addressing: { shuffle: 'never' } }} />;
    const { play, rerender, container } = harness(element);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(screen.getByText('The game is paused.')).toBeTruthy();
    expect(screen.getByText('Paused')).toBeTruthy();
    expect(container.querySelector('[data-game-phase]').dataset.gamePhase).toBe('paused');
    expect(screen.queryByRole('button', { name: 'Resign' })).toBeNull();
    await play(notesFor('e2'));
    await play(notesFor('e2'));
    await play(notesFor('e4'));
    await play([60, 61, 62, 63, 64, 65]);
    expect(screen.queryByText('Resign this game?')).toBeNull();
    expect(live.sendMove).not.toHaveBeenCalled();

    live = { ...live, game: snapshot({ state: 'paused', revision: 3, moves: [{ ply: 0, by: 'kid-a', color: 'w', from: 'e2', to: 'e4', san: 'e4' }] }) };
    rerender(element());
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(screen.getByText('The game is paused.')).toBeTruthy();
    expect(screen.queryByText('Kid B is thinking.')).toBeNull();

    live = { ...live, game: snapshot({ revision: 4 }) };
    rerender(element());
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(screen.queryByText('The game is paused.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Resign' })).toBeTruthy();
  });
});
