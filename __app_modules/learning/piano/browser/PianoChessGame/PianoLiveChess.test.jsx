import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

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

vi.mock('../../../../../frontend/src/hooks/useWebSocket.js', () => ({ useWebSocketSubscription: () => {} }));

import { PianoLiveChess, playerIdOf } from './PianoLiveChess.jsx';
import MatchGateContext from '../PianoKiosk/modes/Games/MatchGateContext.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const host = { id: 'kid-a', name: 'Kid A', color: null };
const open = (over = {}) => ({
  id: 'live-1', state: 'open', revision: 1, createdAt: 1, fen: START, turn: 'w', moves: [],
  host, guest: null, result: null, boardGameDay: {}, ...over,
});
const playing = (over = {}) => open({
  state: 'playing', revision: 2,
  host: { ...host, color: 'w', away: false }, guest: { id: 'kid-b', name: 'Kid B', color: 'b', away: false, deviceId: 'tablet' }, ...over,
});

/** A server that answers every live chess call from one mutable board. */
function server(initial) {
  const state = { game: initial, calls: [] };
  const json = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
  globalThis.fetch = vi.fn((url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    state.calls.push([init.method || 'GET', url, body]);
    if (url.endsWith('/chess/live') && (init.method || 'GET') === 'GET') return json({ games: state.game ? [state.game] : [] });
    if (url.endsWith('/chess/live')) return json({ game: state.game });
    return json({ game: state.game });
  });
  return state;
}

describe('chess with a friend, at the piano', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { globalThis.fetch = realFetch; });

  it('knows the player from a slug or a profile', () => {
    expect(playerIdOf('kid-a')).toBe('kid-a');
    expect(playerIdOf({ id: 'kid-a', name: 'Kid A' })).toBe('kid-a');
    expect(playerIdOf(null)).toBeNull();
  });

  it('offers a game to the tablet and waits, and hands over to the computer on request', async () => {
    const srv = server(open());
    const onSocialChange = vi.fn();
    const view = render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" onSocialChange={onSocialChange} />);
    expect(await screen.findByText('Waiting for a friend')).toBeTruthy();
    expect(onSocialChange).not.toHaveBeenCalled();
    expect(screen.getByText('On the tablet: tap your picture, then Join.')).toBeTruthy();
    const offered = srv.calls.find(([m, url]) => m === 'POST' && url.endsWith('/chess/live'));
    expect(offered[2]).toMatchObject({ host: { id: 'kid-a', name: 'Kid A' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Play the computer instead' })); });
    expect(onSocialChange.mock.calls).toEqual([[false]]);
    // The host opens the other game in this one's place.
    view.unmount();
    expect(srv.calls.some(([m, url, body]) => m === 'POST' && url.endsWith('/live-1/leave') && body.by === 'kid-a')).toBe(true);
  });

  it('says nobody joined, and can ask again, when the offer ran out', async () => {
    const srv = server(open({ state: 'ended', result: { reason: 'expired', winner: null, by: null } }));
    render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" />);
    expect(await screen.findByText('Nobody joined')).toBeTruthy();
    const before = srv.calls.filter(([m, url]) => m === 'POST' && url.endsWith('/chess/live')).length;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Ask again' })); });
    expect(srv.calls.filter(([m, url]) => m === 'POST' && url.endsWith('/chess/live')).length).toBe(before + 1);
  });

  it.each([
    ['nobody joined', () => server(open({ state: 'ended', result: { reason: 'expired', winner: null, by: null } })), 'Nobody joined'],
    ['the offer failed', () => { globalThis.fetch = vi.fn(async () => { throw new TypeError('down'); }); }, "Couldn't ask the tablet"],
  ])('does not speak of the computer to a player who has no game against it: %s', async (_what, start, title) => {
    start();
    render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" onDeactivate={() => {}} />);
    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.queryByText(/computer/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Ask again' })).toBeTruthy();
  });

  it('asks who is playing when nobody is picked, and offers nothing', async () => {
    const srv = server(null);
    render(<PianoLiveChess currentUser={null} />);
    expect(screen.getByText('Who is playing?')).toBeTruthy();
    await act(async () => {});
    expect(srv.calls.filter(([m]) => m === 'POST')).toEqual([]);
  });

  it('becomes the chess screen once the tablet joins, and says this player is here', async () => {
    const srv = server(playing());
    render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" gameConfig={{ addressing: { shuffle: 'never' } }} />);
    expect(await screen.findByText('Playing on the tablet')).toBeTruthy();
    await waitFor(() => expect(srv.calls.some(([m, url, body]) => m === 'POST' && url.endsWith('/live-1/presence') && body.by === 'kid-a')).toBe(true));
  });

  it("hands this player's record of the day to the match gate once the game ends, and leaves nothing behind", async () => {
    const ended = playing({
      state: 'ended', result: { reason: 'checkmate', winner: 'w', by: null },
      boardGameDay: { 'kid-a': { studyDate: '2026-12-15', completedGames: 3, counted: true } },
    });
    server(ended);
    const registerCompletion = vi.fn((request) => request);
    render(
      <MatchGateContext.Provider value={{ armed: false, requestRematch: vi.fn(), registerCompletion }}>
        <PianoLiveChess currentUser="kid-a" playerName="Kid A" gameConfig={{ addressing: { shuffle: 'never' } }} />
      </MatchGateContext.Provider>,
    );
    await screen.findByText('Playing on the tablet');
    await act(async () => {});
    expect(registerCompletion).toHaveBeenCalledTimes(1);
    await expect(registerCompletion.mock.calls[0][0]).resolves.toEqual({
      boardGameDay: { studyDate: '2026-12-15', completedGames: 3, counted: true },
    });
  });

  it('leaves the game when the screen is left', async () => {
    const srv = server(playing());
    const view = render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" gameConfig={{ addressing: { shuffle: 'never' } }} />);
    await screen.findByText('Playing on the tablet');
    view.unmount();
    expect(srv.calls.some(([m, url]) => m === 'POST' && url.endsWith('/live-1/leave'))).toBe(true);
  });

  it('puts a game the server lost back, from its own copy', async () => {
    const moved = playing({ revision: 3, moves: [{ ply: 0, by: 'kid-a', color: 'w', from: 'e2', to: 'e4', san: 'e4' }] });
    const srv = server(moved);
    render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" gameConfig={{ addressing: { shuffle: 'never' } }} />);
    await screen.findByText('Playing on the tablet');
    srv.game = null; // the server restarted and forgot it
    await act(async () => { await new Promise((r) => { setTimeout(r, 5200); }); });
    const restore = srv.calls.find(([m, url, body]) => m === 'POST' && url.endsWith('/chess/live') && body?.restore);
    expect(restore[2].restore).toEqual({
      id: 'live-1', guest: { id: 'kid-b', name: 'Kid B' }, guestDeviceId: 'tablet', hostColor: 'w',
      moves: [{ from: 'e2', to: 'e4' }],
    });
  }, 10000);

  it('offers again when the server lost an offer nobody had joined', async () => {
    const srv = server(open());
    render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" />);
    await screen.findByText('Waiting for a friend');
    const offers = () => srv.calls.filter(([m, url]) => m === 'POST' && url.endsWith('/chess/live')).length;
    const before = offers();
    srv.game = null;
    await act(async () => { await new Promise((r) => { setTimeout(r, 5200); }); });
    expect(offers()).toBeGreaterThan(before);
  }, 10000);

  it('puts a visitor back as a visitor', async () => {
    const srv = server(playing({ guest: { id: 'visitor-1', name: 'Teacher', color: 'b', away: false, deviceId: null, visitor: true } }));
    render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" gameConfig={{ addressing: { shuffle: 'never' } }} />);
    await screen.findByText('Playing on the tablet');
    srv.game = null;
    await act(async () => { await new Promise((r) => { setTimeout(r, 5200); }); });
    const restore = srv.calls.find(([m, url, body]) => m === 'POST' && url.endsWith('/chess/live') && body?.restore);
    expect(restore[2].restore.guest).toEqual({ id: 'visitor-1', name: 'Teacher', visitor: true });
  }, 10000);
});
