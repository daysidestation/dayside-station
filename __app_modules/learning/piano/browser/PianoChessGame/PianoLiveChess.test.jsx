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

import { ANSWER_AFTER_MS, PianoLiveChess, playerIdOf } from './PianoLiveChess.jsx';
import MatchGateContext from '../PianoKiosk/modes/Games/MatchGateContext.js';
import { forgetGatheringGame, nameGame } from '../PianoKiosk/gatheringGame.js';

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
  const state = { game: initial, calls: [], down: false, slowOffer: null, restores: null };
  const json = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
  globalThis.fetch = vi.fn((url, init = {}) => {
    if (state.down) return Promise.reject(new TypeError('down'));
    const body = init.body ? JSON.parse(init.body) : null;
    state.calls.push([init.method || 'GET', url, body]);
    if (url.endsWith('/chess/live') && (init.method || 'GET') === 'GET') return json({ games: state.game ? [state.game] : [] });
    if (body?.restore && state.restores) {
      const error = state.restores();
      if (error === 'network') return Promise.reject(new TypeError('down'));
      if (error) return json({ error }, error === 'approval_required' ? 409 : 400);
    }
    if (url.endsWith('/chess/live')) return Promise.resolve(state.slowOffer).then(() => json({ game: state.game }));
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
    expect(screen.getByText('Your friend can join on the tablet or in a browser.')).toBeTruthy();
    const offered = srv.calls.find(([m, url]) => m === 'POST' && url.endsWith('/chess/live'));
    expect(offered[2]).toMatchObject({ host: { id: 'kid-a', name: 'Kid A' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Play the computer instead' })); });
    expect(onSocialChange.mock.calls).toEqual([[false]]);
    // The host opens the other game in this one's place.
    view.unmount();
    expect(srv.calls.some(([m, url, body]) => m === 'POST' && url.endsWith('/live-1/leave') && body.by === 'kid-a')).toBe(true);
  });

  it('outside a gathering, leaving chess still leaves', async () => {
    const srv = server(playing());
    const left = () => srv.calls.filter(([m, url]) => m === 'POST' && url.endsWith('/live-1/leave'));
    const view = render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" />);
    await waitFor(() => expect(screen.queryByText('Waiting for a friend')).toBeNull());
    view.unmount();
    expect(left()).toMatchObject([['POST', expect.any(String), { by: 'kid-a' }]]);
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
    ['the offer failed', () => { globalThis.fetch = vi.fn(async () => { throw new TypeError('down'); }); }, "Couldn't offer the game"],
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
    expect(await screen.findByText('Playing with you')).toBeTruthy();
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
    await screen.findByText('Playing with you');
    await act(async () => {});
    expect(registerCompletion).toHaveBeenCalledTimes(1);
    await expect(registerCompletion.mock.calls[0][0]).resolves.toEqual({
      boardGameDay: { studyDate: '2026-12-15', completedGames: 3, counted: true },
    });
  });

  it('leaves the game when the screen is left', async () => {
    const srv = server(playing());
    const view = render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" gameConfig={{ addressing: { shuffle: 'never' } }} />);
    await screen.findByText('Playing with you');
    view.unmount();
    expect(srv.calls.some(([m, url]) => m === 'POST' && url.endsWith('/live-1/leave'))).toBe(true);
  });

  it('puts a game the server lost back, from its own copy', async () => {
    const moved = playing({ revision: 3, moves: [{ ply: 0, by: 'kid-a', color: 'w', from: 'e2', to: 'e4', san: 'e4' }] });
    const srv = server(moved);
    render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" gameConfig={{ addressing: { shuffle: 'never' } }} />);
    await screen.findByText('Playing with you');
    srv.game = null; // the server restarted and forgot it
    await act(async () => { await new Promise((r) => { setTimeout(r, 5200); }); });
    const restore = srv.calls.find(([m, url, body]) => m === 'POST' && url.endsWith('/chess/live') && body?.restore);
    expect(restore[2].restore).toEqual({
      id: 'live-1', guest: { id: 'kid-b', name: 'Kid B' }, guestDeviceId: 'tablet', hostColor: 'w',
      moves: [{ from: 'e2', to: 'e4' }],
    });
  }, 10000);

  describe('handing back a game that the server lost', () => {
    const SECOND = 1000;
    const pass = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const VISITOR = { id: 'visitor-1', name: 'Sam', color: 'b', away: false, deviceId: null, visitor: true };
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });
    /** The board is up, and the server starts again. `answer(nth)` is the error each hand-back gets, or null. */
    async function lost(answer, over = {}) {
      const srv = server(playing(over));
      const view = render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" gameConfig={{ addressing: { shuffle: 'never' } }} />);
      await pass(100);
      srv.game = null;
      const tries = [];
      srv.restores = () => {
        tries.push(Date.now());
        const error = answer(tries.length);
        if (!error) srv.game = playing({ ...over, createdAt: 2 });
        return error;
      };
      return { srv, view, tries };
    }

    it('tries until it is taken, with a longer pause each time, 30 seconds at most, and keeps the board up', async () => {
      // No connection, then a server that cannot read who lives here, and so takes everybody for a visitor.
      const { tries } = await lost((nth) => (nth < 3 ? 'network' : nth < 6 ? 'invalid_visitor' : nth < 9 ? 'approval_required' : null));
      for (let second = 0; second < 240; second += 1) {
        await pass(SECOND);
        expect(screen.getByText('Playing with you')).toBeTruthy();
      }
      expect(tries).toHaveLength(9);
      const pauses = tries.slice(1).map((at, nth) => at - tries[nth]);
      expect(pauses).toEqual([...pauses].sort((a, b) => a - b));
      expect(pauses[0]).toBeLessThan(5 * SECOND);
      expect(pauses.at(-1)).toBe(30 * SECOND);
    });

    it.each([
      ['the visitor has to be let in again', 'approval_required', { guest: VISITOR }],
      ['the moves make no game', 'invalid_restore', {}],
    ])('stops when the server says for certain that it takes no such game: %s', async (_what, error, over) => {
      const { tries } = await lost(() => error, over);
      await pass(120 * SECOND);
      expect(tries).toHaveLength(1);
      expect(screen.getByText('Playing with you')).toBeTruthy();
    });

    it('stops when the game was over by its moves', async () => {
      const { srv, tries } = await lost(() => null);
      const before = srv.restores;
      srv.restores = () => { before(); srv.game = { ...srv.game, state: 'ended', result: { reason: 'checkmate', winner: 'w', by: null } }; return null; };
      await pass(120 * SECOND);
      expect(tries).toHaveLength(1);
    });

    it('stops when the screen goes', async () => {
      const { view, tries } = await lost(() => 'network');
      for (let second = 0; second < 10; second += 1) await pass(SECOND);
      const before = tries.length;
      expect(before).toBeGreaterThan(1);
      view.unmount();
      await pass(120 * SECOND);
      expect(tries).toHaveLength(before);
    });
  });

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
    await screen.findByText('Playing with you');
    srv.game = null;
    await act(async () => { await new Promise((r) => { setTimeout(r, 5200); }); });
    const restore = srv.calls.find(([m, url, body]) => m === 'POST' && url.endsWith('/chess/live') && body?.restore);
    expect(restore[2].restore.guest).toEqual({ id: 'visitor-1', name: 'Teacher', visitor: true });
  }, 10000);

  it('says nothing for this player while the game is paused, and that they are here once it goes on', async () => {
    vi.useFakeTimers();
    try {
      const srv = server(playing());
      render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" gameConfig={{ addressing: { shuffle: 'never' } }} />);
      const pass = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      const beats = () => srv.calls.filter(([m, url]) => m === 'POST' && url.endsWith('/live-1/presence')).length;
      await pass(5_000);
      srv.game = playing({ state: 'paused', revision: 3 });
      await pass(5_000);
      const atPause = beats();
      for (let i = 0; i < 36; i += 1) await pass(5_000);
      expect(beats()).toBe(atPause);
      // Nobody touched the piano during the pause. Their time on the move starts when the game goes on.
      srv.game = playing({ revision: 4 });
      for (let i = 0; i < 12; i += 1) await pass(5_000);
      expect(beats()).toBeGreaterThan(atPause + 3);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('when a visitor asks to play', () => {
    const SAM = { id: 'visitor-1', name: 'Sam' };
    const PAT = { id: 'visitor-2', name: 'Pat' };
    const answers = (srv) => srv.calls.filter(([, url]) => url.endsWith('/answer')).map(([, url, body]) => [url.split('/').at(-2), body.visitor, body.yes]);
    const press = async (name) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };
    /** The card takes no answer in its first moment, so a tap meant for what was there before says nothing. */
    const settle = () => act(async () => { await new Promise((r) => { setTimeout(r, ANSWER_AFTER_MS + 50); }); });
    beforeEach(() => { sessionStorage.clear(); });

    it('shows who it is, and answers with the key the game was offered with', async () => {
      const srv = server(open({ asking: [SAM] }));
      render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" onSocialChange={() => {}} onDeactivate={() => {}} />);
      expect((await screen.findByText('Sam wants to play')).getAttribute('role')).toBe('status');
      expect(screen.queryByText('Waiting for a friend')).toBeNull();
      await settle();
      srv.game = playing({ guest: { ...SAM, visitor: true, color: 'b', away: false, deviceId: null } });
      await press('Yes');
      expect(answers(srv)).toEqual([['live-1', 'visitor-1', true]]);
      const { key } = srv.calls.find(([m, url]) => m === 'POST' && url.endsWith('/chess/live'))[2];
      expect(key).toMatch(/^[\w-]{32}$/);
      expect(srv.calls.find(([, url]) => url.endsWith('/answer'))[2].key).toBe(key);
      expect(await screen.findByText('Playing with you')).toBeTruthy();
    });

    it('No goes on to whoever is next, and then back to waiting', async () => {
      const srv = server(open({ asking: [SAM, PAT] }));
      render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" />);
      await screen.findByText('Sam wants to play');
      expect(screen.getByText(/1 more is asking/)).toBeTruthy();
      await settle();
      srv.game = open({ revision: 2, asking: [PAT] });
      await press('No');
      expect(screen.getByRole('status').textContent).toBe('Pat wants to play');
      // The second half of a double tap does not answer for the next one.
      await press('No');
      expect(answers(srv)).toEqual([['live-1', 'visitor-1', false]]);
      await settle();
      srv.game = open({ revision: 3, asking: [] });
      await press('No');
      expect(answers(srv)).toHaveLength(2);
      expect(screen.getByText('Waiting for a friend')).toBeTruthy();
    });

    it('says so when the answer did not get through, and can be pressed again', async () => {
      const srv = server(open({ asking: [SAM] }));
      render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" />);
      await screen.findByText('Sam wants to play');
      await settle();
      srv.down = true;
      await press('Yes');
      expect(screen.getByRole('alert').textContent).toBe("That didn't get through. Try again.");
      expect(screen.getByRole('button', { name: 'Yes' }).disabled).toBe(false);
    });

    const offers = (srv) => srv.calls.filter(([m, url]) => m === 'POST' && url.endsWith('/chess/live')).map(([, , body]) => body);
    const lone = { gameConfig: { addressing: { shuffle: 'never' } } };

    it('takes up the key it kept when the app starts again', async () => {
      const key = 'kept-key-0123456789';
      localStorage.setItem('piano-chess-live:key', JSON.stringify({ hostId: 'kid-a', key }));
      const srv = server(open({ asking: [SAM] }));
      render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" />);
      await screen.findByText('Sam wants to play');
      await settle();
      await press('Yes');
      expect(offers(srv)[0].key).toBe(key);
      expect(srv.calls.find(([, url]) => url.endsWith('/answer'))[2].key).toBe(key);
    });

    it('plays a game that its gathering made with the gathering\'s key, and keeps its own key for its own offers', async () => {
      const key = 'gathering-key-0123456789';
      const srv = server(playing({ guest: { ...SAM, visitor: true, color: 'b', away: false, deviceId: null } }));
      nameGame({ gameId: 'live-1', learnerId: 'kid-a', paid: true, key }, 'gathering-1');
      try {
        const view = render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" {...lone} />);
        await screen.findByText('Playing with you');
        expect(offers(srv)[0].key).toBe(key);
        expect(localStorage.getItem('piano-chess-live:key')).toBeNull();
        view.unmount();
      } finally {
        forgetGatheringGame();
      }
      render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" {...lone} />);
      await act(async () => {});
      expect(offers(srv).at(-1).key).toMatch(/^[\w-]{32}$/);
    });

    it.each([['and nobody came back', false], ['but the same player is back already', true]])(
      'takes back an offer that is answered after the screen has gone, %s', async (_what, back) => {
        const srv = server(open());
        let goOn;
        srv.slowOffer = new Promise((resolve) => { goOn = resolve; });
        const view = render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" />);
        await act(async () => {});
        view.unmount();
        if (back) { render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" />); await act(async () => {}); }
        await act(async () => { goOn(); await new Promise((r) => { setTimeout(r, 20); }); });
        expect(srv.calls.filter(([, url]) => url.endsWith('/leave'))).toHaveLength(back ? 0 : 1);
        expect(localStorage.getItem('piano-chess-live:key') === null).toBe(!back);
      },
    );

    it.each(['before the answer, on a screen of their own', 'before the answer', 'after the answer'])(
      'takes back the offer of a player when another one opens the same screen: %s', async (when) => {
        const srv = server(open());
        let goOn = () => {};
        if (when !== 'after the answer') srv.slowOffer = new Promise((resolve) => { goOn = resolve; });
        const first = render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" />);
        await act(async () => { await new Promise((r) => { setTimeout(r, 20); }); });
        const next = <PianoLiveChess currentUser="kid-c" playerName="Kid C" />;
        if (when.endsWith('own')) { first.unmount(); render(next); } else first.rerender(next);
        await act(async () => { goOn(); await new Promise((r) => { setTimeout(r, 20); }); });
        expect(offers(srv).map(({ host: { id } }) => id)).toEqual(['kid-a', 'kid-c']);
        expect(srv.calls.filter(([, url]) => url.endsWith('/leave')).map(([, , body]) => body.by)).toEqual(['kid-a']);
        expect(JSON.parse(localStorage.getItem('piano-chess-live:key'))).toEqual({ hostId: 'kid-c', key: offers(srv)[1].key });
      },
    );

    it('keeps its key while the offer or game lasts, and hands a lost game back with it', async () => {
      const srv = server(playing());
      const view = render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" {...lone} />);
      await screen.findByText('Playing with you');
      srv.game = null;
      await act(async () => { await new Promise((r) => { setTimeout(r, 5200); }); });
      const [first, back] = offers(srv);
      expect(back.restore).toBeTruthy();
      expect(back.key).toBe(first.key);
      expect(localStorage.getItem('piano-chess-live:key')).toContain(first.key);
      view.unmount();
      expect(localStorage.getItem('piano-chess-live:key')).toBeNull();
    }, 10000);

    it('has done with its key when the game is over', async () => {
      server(playing({ state: 'ended', result: { reason: 'resigned', winner: 'w', by: 'kid-b' } }));
      render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" {...lone} />);
      await screen.findByText('Playing with you');
      await act(async () => {});
      expect(localStorage.getItem('piano-chess-live:key')).toBeNull();
    });

    it('asks for the rematch of the game just played, also past the exercise in between, and once', async () => {
      const srv = server(playing({ state: 'ended', result: { reason: 'checkmate', winner: 'w', by: null } }));
      const gate = { armed: true, requestRematch: vi.fn(), registerCompletion: vi.fn(), rematch: { current: null } };
      const at = () => <MatchGateContext.Provider value={gate}><PianoLiveChess currentUser="kid-a" playerName="Kid A" {...lone} /></MatchGateContext.Provider>;
      const view = render(at());
      await screen.findByText('Playing with you');
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'New game' })); });
      expect(gate.requestRematch).toHaveBeenCalledTimes(1);
      // The host takes the game away for the exercise, and then mounts the next one.
      view.unmount();
      const [first] = offers(srv);
      const next = render(at());
      await act(async () => {});
      expect(offers(srv)[1].rematch).toEqual({ id: 'live-1', key: first.key });
      expect(offers(srv)[1].key).not.toBe(first.key);
      next.unmount();
      render(at());
      await act(async () => {});
      expect(offers(srv)[2].rematch).toBeUndefined();
    });

    it('asks for the rematch itself where no exercise comes first', async () => {
      const srv = server(playing({ state: 'ended', result: { reason: 'checkmate', winner: 'w', by: null } }));
      render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" {...lone} />);
      await screen.findByText('Playing with you');
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'New game' })); });
      const [first, next] = offers(srv);
      expect(next.rematch).toEqual({ id: 'live-1', key: first.key });
      expect(next.key).not.toBe(first.key);
    });

    it('says so when this player has a game open at another piano, and does not take it over', async () => {
      server(null);
      const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
      globalThis.fetch = vi.fn(async (_url, init = {}) => (init.method === 'POST' ? json(409, { error: 'open_elsewhere', game: open() }) : json(200, { games: [open()] })));
      render(<PianoLiveChess currentUser="kid-a" playerName="Kid A" />);
      expect(await screen.findByText('Your game is open on another screen')).toBeTruthy();
      expect(screen.getByText('Close it there, or try again in half a minute.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Ask again' })).toBeTruthy();
    });
  });
});
