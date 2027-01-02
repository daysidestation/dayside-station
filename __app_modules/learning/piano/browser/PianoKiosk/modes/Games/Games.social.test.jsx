import { act, fireEvent, render, screen } from '@testing-library/react';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chessStation } from '../../../../../../games/chess/browser/friends/__fixtures__/chessStation.mjs';

/**
 * Chess with a friend uses no game time; the computer does. The real host, meter, waiting card and referee: only the
 * board's drawing, the challenge's own screen and the network are stand-ins.
 */
const school = vi.hoisted(() => ({ unlocked: true }));
const budget = vi.hoisted(() => ({ calls: [], secondsLeft: 600 }));
vi.mock('../../../../../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(async (path, body) => {
    if (!path.includes('/game-budget/')) return { parsed: { games: {} } };
    budget.calls.push([path.split('/').at(-1), body.cumulativeSeconds ?? null]);
    return {
      enabled: true, sessionId: 's1', cumulativeSeconds: 0, limited: true, learnerLimited: true, learnerSecondsToday: 0,
      secondsLeft: budget.secondsLeft, learnerSecondsLeft: budget.secondsLeft, warnAtSeconds: 60, settleIntervalSec: 60, idleAfterSeconds: 90,
    };
  }),
}));
vi.mock('../../../../../../../frontend/src/hooks/useWebSocket.js', () => ({ useWebSocketSubscription: () => {} }));
vi.mock('../../useSchoolGameAccess.js', () => ({
  default: () => ({ status: 'ready', state: school.unlocked ? 'complete' : 'incomplete', unlocked: school.unlocked, pass: null, offers: [], refresh() {} }),
}));
vi.mock('../../../ask/usePianoChallengeProfile.js', () => ({ default: () => ({ loading: false, startLevel: null }) }));
vi.mock('./GameGate.jsx', () => ({ default: ({ onPassed }) => <button type="button" onClick={() => onPassed({ score: 1 })}>gate-pass</button> }));
vi.mock('../../../PianoChessGame/PianoChessGame.jsx', async () => {
  const { useContext } = await import('react');
  const { default: MatchGateContext } = await import('./MatchGateContext.js');
  function Board({ live }) {
    const gate = useContext(MatchGateContext);
    return <div><p>{live ? `Against ${live.partner.name}` : 'Against the computer'}</p>
      <button type="button" onClick={() => gate.requestRematch()}>rematch</button></div>;
  }
  return { PianoChessGame: Board, default: Board };
});

import { PianoMidiProvider } from '../../PianoMidiContext.jsx';
import { ActivePianoProvider } from '../../PianoConfig.jsx';
import PianoUserContext from '../../PianoUserContext.jsx';
import { activitySignal } from '../../activitySignal.js';
import '../../../PianoChessGame/PianoLiveChess.jsx';
import { Games } from './Games.jsx';
import { SupervisionHost } from '../../../../../../household/supervision/browser/index.js';

/** The address decides what a supervised screen's server judges (SupervisionHost `routePath`). */
const Address = () => <output data-testid="address">{useLocation().pathname}</output>;

/** A screen whose every activity the server allows. As in the app, its host is inside the router and above the piano. */
let permit;
const supervision = async (path) => {
  if (path.endsWith('/bootstrap')) return { enabled: true, deviceId: 'tablet', commandRevision: 1 };
  if (path.includes('/catalog?')) return { activities: [], learners: [], currentActivityId: `piano:game:${new URLSearchParams(path.split('?')[1]).get('path').split('/').at(-1)}` };
  if (path.includes('/access?')) await permit;
  if (path.includes('/access?')) return { allowed: true, epoch: 1, issuedAt: 0, expiresAt: 5000 };
  return {};
};
const nothing = () => () => {};
const Supervised = ({ children }) => <SupervisionHost routePath={useLocation().pathname} api={supervision} subscribe={nothing}>{children}</SupervisionHost>;
const Alone = ({ children }) => children;

const GATED = { gameGate: { enabled: true } };
let station;
const pass = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
/** Somebody at the piano the whole time, so the meter's "nobody is here" rule stays out of it. */
const play = async (seconds) => { for (let i = 0; i < seconds; i += 1) { activitySignal.bump(); await pass(1000); } };
const press = async (name) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); await pass(); };
/** The ordinary Chess loads its own chunk. */
const toComputer = async () => { await press('Play the computer instead'); await act(async () => { await vi.dynamicImportSettled(); }); };
const asked = (what) => budget.calls.filter(([call]) => call === what);

/** `at: null` is a reload: the same address, with what the browser kept for it. */
async function open(config = {}, { at = '/games/chess-live', Host = Alone, player = { id: 'alex', name: 'Alex' } } = {}) {
  if (at) window.history.replaceState(null, '', at);
  const view = render(
    <BrowserRouter><Host>
      <ActivePianoProvider pianoId="test" basePath="" config={{
        voices: [], videos: { plexCollection: null }, games: {}, midi: { preferredInputName: null }, inactivityMinutes: 10, label: 'Test', ...config,
      }}>
        <PianoUserContext.Provider value={{ currentUser: player.id, currentProfile: player, users: [player] }}>
          <PianoMidiProvider><Address /><Routes><Route path="games/*" element={<Games />} /></Routes></PianoMidiProvider>
        </PianoUserContext.Provider>
      </ActivePianoProvider>
    </Host></BrowserRouter>,
  );
  for (let i = 0; i < 5; i += 1) await pass();
  return view;
}
const friendJoins = async () => {
  await station.chess.join(station.chess.list().find(({ state }) => state === 'open').id, { player: { id: 'robin', name: 'Robin' }, deviceId: 'tablet' });
  await pass(5_000);
};

beforeEach(() => {
  vi.useFakeTimers();
  school.unlocked = true;
  permit = null;
  budget.calls = []; budget.secondsLeft = 600;
  localStorage.clear();
  station = chessStation();
  vi.stubGlobal('fetch', station.fetch);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('chess with a friend', () => {
  it('uses no game time, waiting or playing, and leaves no session behind', async () => {
    const view = await open();
    expect(screen.getByText('Waiting for a friend')).toBeTruthy();
    await play(70);
    await friendJoins();
    expect(screen.getByText('Against Robin')).toBeTruthy();
    await play(130);
    view.unmount();
    await pass();
    expect(budget.calls).toEqual([]);
  });

  it('is open to a child with no time left, from the offer to the board', async () => {
    budget.secondsLeft = 0;
    await open();
    expect(screen.getByText('Waiting for a friend')).toBeTruthy();
    await friendJoins();
    await play(70);
    expect(screen.getByText('Against Robin')).toBeTruthy();
  });

  it('a paused game starts no game clock', async () => {
    const view = await open();
    await friendJoins();
    const { id } = station.chess.list().find(({ state }) => state === 'playing');
    await station.chess.pause(id);
    await play(130);
    expect(screen.getByText('Against Robin')).toBeTruthy();
    // Opening another screen takes this one away, and the game still waits. Coming back finds the same one.
    view.unmount();
    await pass();
    await open();
    await play(70);
    expect(screen.getByText('Against Robin')).toBeTruthy();
    expect(station.chess.list()).toMatchObject([{ id, state: 'paused', boardGameDay: {} }]);
    expect(budget.calls).toEqual([]);
  });

  it('starts the clock at the switch to the computer, and counts nothing from before it', async () => {
    const view = await open();
    await play(70);
    expect(budget.calls).toEqual([]);
    await toComputer();
    expect(screen.getByText('Against the computer')).toBeTruthy();
    expect(asked('session')).toHaveLength(1);
    await play(30);
    view.unmount();
    await pass();
    expect(asked('close')).toEqual([['close', 30]]);
  });

  it('closes the computer to a child with no time left', async () => {
    budget.secondsLeft = 0;
    await open();
    await toComputer();
    expect(screen.queryByText('Against the computer')).toBeNull();
    expect(screen.getByText(/done for today/i)).toBeTruthy();
  });

  it('moves to the ordinary chess game at the switch, so a supervised screen is judged as that game', async () => {
    await open();
    expect(screen.getByTestId('address').textContent).toBe('/games/chess-live');
    await toComputer();
    expect(screen.getByTestId('address').textContent).toBe('/games/chess');
    expect(station.chess.list().filter(({ state }) => state !== 'ended')).toEqual([]);
  });

  it('asks for no second exercise at the switch, and for one again at the next match', async () => {
    await open(GATED);
    await press('gate-pass');
    await toComputer();
    expect(screen.getByText('Against the computer')).toBeTruthy();
    await play(10);
    await press('rematch');
    expect(asked('close')).toEqual([['close', 10]]);
    expect(screen.getByRole('button', { name: 'gate-pass' })).toBeTruthy();
  });

  describe('on a supervised screen, which takes the page away while it checks the new game', () => {
    const toComputerThere = async () => { await toComputer(); for (let i = 0; i < 5; i += 1) await pass(); };

    it('asks for no second exercise at the switch', async () => {
      await open(GATED, { Host: Supervised });
      await press('gate-pass');
      await toComputerThere();
      expect(screen.getByTestId('address').textContent).toBe('/games/chess');
      expect(screen.getByText('Against the computer')).toBeTruthy();
      await press('rematch');
      expect(screen.getByRole('button', { name: 'gate-pass' })).toBeTruthy();
    });

    it('asks for one after a reload', async () => {
      const view = await open(GATED, { Host: Supervised });
      await press('gate-pass');
      await toComputerThere();
      view.unmount();
      await open(GATED, { at: null, Host: Supervised });
      expect(screen.getByRole('button', { name: 'gate-pass' })).toBeTruthy();
    });

    it('asks another player for their own', async () => {
      const view = await open(GATED, { Host: Supervised });
      await press('gate-pass');
      permit = new Promise(() => {});
      await press('Play the computer instead');
      expect(screen.queryByText('Against the computer')).toBeNull();
      // The page goes before the new game has opened, and somebody else picks their picture.
      view.unmount();
      permit = null;
      await open(GATED, { at: null, Host: Supervised, player: { id: 'robin', name: 'Robin' } });
      expect(screen.getByRole('button', { name: 'gate-pass' })).toBeTruthy();
    });
  });

  it('offers the computer only to a player who has the ordinary game', async () => {
    const view = await open({ gameAccess: { disabledFor: ['alex'], allow: { alex: ['chess-live'] } } });
    expect(screen.getByText('Waiting for a friend')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Play the computer instead' })).toBeNull();
    view.unmount();
    await open({ gameAccess: { disabledFor: ['alex'], allow: { alex: ['chess-live', 'chess'] } } });
    expect(screen.getByRole('button', { name: 'Play the computer instead' })).toBeTruthy();
  });

  it('lets the same visitor in again past the exercise for a rematch, and nobody else', async () => {
    const jo = { id: 'visitor-1', name: 'Jo', secret: 'visitor-secret-0123456789' };
    const offer = () => station.chess.list().find(({ state }) => state === 'open');
    await open(GATED);
    await press('gate-pass');
    await pass(1_000);
    await station.chess.join(offer().id, { player: jo });
    await pass(5_000);
    await pass(1_000);
    await press('Yes');
    await pass(5_000);
    expect(screen.getByText('Against Jo')).toBeTruthy();
    const [game] = station.chess.list();
    await station.chess.resign(game.id, { by: jo.id });
    await pass(5_000);
    await press('rematch');
    await press('gate-pass');
    await pass(1_000);
    expect((await station.chess.join(offer().id, { player: { ...jo, secret: 'somebody-else-0123456789' } })).state).toBe('open');
    expect((await station.chess.join(offer().id, { player: { ...jo, id: 'visitor-2' } })).state).toBe('open');
    expect((await station.chess.join(offer().id, { player: jo })).state).toBe('playing');
  });

  it('still asks for school work, and the exercise before a match', async () => {
    school.unlocked = false;
    const view = await open(GATED);
    expect(screen.getByText('Games are locked')).toBeTruthy();
    expect(station.writes()).toEqual([]);
    view.unmount();
    school.unlocked = true;
    await open({ gameGate: { enabled: true, games: ['chess'] } });
    expect(screen.getByRole('button', { name: 'gate-pass' })).toBeTruthy();
    expect(station.writes()).toEqual([]);
  });
});
