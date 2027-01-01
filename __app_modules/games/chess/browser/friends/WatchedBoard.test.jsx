import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { entries } from '../../../../../frontend/src/lib/deviceActivity/useDeviceActivity.js';
import { chessStation, gameUnderWay } from './__fixtures__/chessStation.mjs';

let station;
vi.mock('../../../../../frontend/src/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (_topic, listener) => station.onMessage(listener),
}));
const { default: ChessWatch } = await import('./ChessWatch.jsx');

const pass = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const said = () => screen.getByRole('status').textContent;
const pieceOn = at => document.querySelector(`[data-square="${at}"]`)?.getAttribute('aria-label');
const nothingToPress = () => {
  expect(document.querySelectorAll('a, button, input, select, textarea, [tabindex], [contenteditable], [role="button"]')).toHaveLength(0);
};

beforeEach(() => {
  vi.useFakeTimers();
  station = chessStation();
  vi.stubGlobal('fetch', station.fetch);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('watching a live chess game', () => {
  it('shows whose turn it is, the last move and both players, and follows the game', async () => {
    const id = await gameUnderWay(station.chess, { moves: [['e2', 'e4'], ['g8', 'f6']] });
    render(<ChessWatch gameId={id} />);
    await pass(0);
    expect(said()).toBe("Alex's turn");
    expect(screen.getByText('Robin moved a knight to f6')).toBeTruthy();
    expect(screen.getByText('White')).toBeTruthy();
    expect(screen.getByText('Black')).toBeTruthy();
    await act(async () => { await station.chess.move(id, { by: 'alex', ply: 2, from: 'd2', to: 'd4' }); });
    expect(said()).toBe("Robin's turn");
    expect(pieceOn('d4')).toContain('wP');
    nothingToPress();
  });

  it('says so when it was opened without a game', async () => {
    render(<ChessWatch />);
    await pass(0);
    expect(said()).toBe('Looking for the game');
    expect(entries.size).toBe(0);
  });

  it('tells the station which game this screen shows, also when it is over', async () => {
    const shown = () => [...entries.values()].flatMap(({ value }) => value.contexts ?? []).map(({ payload }) => payload);
    const id = await gameUnderWay(station.chess);
    const view = render(<ChessWatch gameId={id} />);
    expect(shown()).toEqual([expect.objectContaining({ sessionId: id, role: 'host' })]);
    await act(async () => { await station.chess.resign(id, { by: 'robin' }); });
    expect(shown()).toEqual([expect.objectContaining({ sessionId: id, role: 'host' })]);
    view.unmount();
    expect(shown()).toEqual([]);
  });

  it('sends nothing for a minute but its reads', async () => {
    const id = await gameUnderWay(station.chess);
    render(<ChessWatch gameId={id} />);
    const before = station.requests.length;
    await pass(60_000);
    expect(station.requests.length).toBeGreaterThan(before + 5);
    expect(station.writes()).toEqual([]);
  });

  it('says who has stepped away, and how it ended for as long as it is open', async () => {
    const id = await gameUnderWay(station.chess);
    render(<ChessWatch gameId={id} />);
    await pass(0);
    expect(screen.queryByText('Stepped away')).toBeNull();
    await pass(25_000);
    await act(async () => { await station.chess.presence(id, { by: 'alex' }); });
    await pass(10_000);
    await act(async () => { await station.chess.sweep(); });
    expect(screen.getAllByText('Stepped away')).toHaveLength(1);

    await act(async () => { await station.chess.resign(id, { by: 'robin' }); });
    expect(said()).toBe('Robin resigned. Alex won!');
    expect(screen.queryByText('Stepped away')).toBeNull();
    station.restart();
    await pass(30 * 60_000);
    expect(said()).toBe('Robin resigned. Alex won!');
    expect(pieceOn('e2')).toContain('wP');
    nothingToPress();
  });

  it('keeps the last board while the station has lost the game, then gives up', async () => {
    const id = await gameUnderWay(station.chess, { moves: [['e2', 'e4']] });
    render(<ChessWatch gameId={id} />);
    await pass(0);
    station.restart();
    await pass(115_000);
    expect(pieceOn('e4')).toContain('wP');
    expect(said()).toBe("Robin's turn");
    await pass(10_000);
    expect(said()).toBe('This game is over');
    expect(pieceOn('e4')).toBeUndefined();
    nothingToPress();
  });

  it('keeps the last board through failed reads, and goes on when the piano hands the game back', async () => {
    const id = await gameUnderWay(station.chess, { moves: [['e2', 'e4']] });
    render(<ChessWatch gameId={id} />);
    await pass(0);
    const lost = station.chess.get(id);
    station.down = true;
    await pass(30_000);
    expect(pieceOn('e4')).toContain('wP');
    station.restart();
    station.down = false;
    await pass(30_000);
    expect(pieceOn('e4')).toContain('wP');
    await act(async () => { await station.restore(lost); });
    await act(async () => { await station.chess.move(id, { by: 'robin', ply: 1, from: 'e7', to: 'e5' }); });
    await pass(115_000);
    expect(said()).toBe("Alex's turn");
    expect(pieceOn('e5')).toContain('bP');
  });

  it('looks for a game it has not seen for two minutes, and shows it if it turns up later', async () => {
    render(<ChessWatch gameId="live-g1" />);
    await pass(115_000);
    expect(said()).toBe('Looking for the game');
    nothingToPress();
    await pass(10_000);
    expect(said()).toBe('This game is over');
    await act(async () => { await gameUnderWay(station.chess); });
    await pass(5_000);
    expect(said()).toBe("Alex's turn");
  });

  it('starts afresh for another game', async () => {
    const first = await gameUnderWay(station.chess, { moves: [['e2', 'e4']] });
    const { rerender } = render(<ChessWatch gameId={first} />);
    await pass(0);
    rerender(<ChessWatch gameId="live-unknown" />);
    expect(said()).toBe('Looking for the game');
    expect(pieceOn('e4')).toBe('e4');
  });
});
