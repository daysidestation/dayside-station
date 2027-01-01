import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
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

/** The address decides what a supervised screen's server judges (SupervisionHost `routePath`). */
const Address = () => <output data-testid="address">{useLocation().pathname}</output>;

const GATED = { gameGate: { enabled: true } };
let station;
const pass = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
/** Somebody at the piano the whole time, so the meter's "nobody is here" rule stays out of it. */
const play = async (seconds) => { for (let i = 0; i < seconds; i += 1) { activitySignal.bump(); await pass(1000); } };
const press = async (name) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); await pass(); };
/** The ordinary Chess loads its own chunk. */
const toComputer = async () => { await press('Play the computer instead'); await act(async () => { await vi.dynamicImportSettled(); }); };
const asked = (what) => budget.calls.filter(([call]) => call === what);

async function open(config = {}) {
  const view = render(
    <MemoryRouter initialEntries={['/games/chess-live']}>
      <ActivePianoProvider pianoId="test" basePath="" config={{
        voices: [], videos: { plexCollection: null }, games: {}, midi: { preferredInputName: null }, inactivityMinutes: 10, label: 'Test', ...config,
      }}>
        <PianoUserContext.Provider value={{ currentUser: 'alex', currentProfile: { id: 'alex', name: 'Alex' }, users: [{ id: 'alex', name: 'Alex' }] }}>
          <PianoMidiProvider><Address /><Routes><Route path="games/*" element={<Games />} /></Routes></PianoMidiProvider>
        </PianoUserContext.Provider>
      </ActivePianoProvider>
    </MemoryRouter>,
  );
  await pass(); await pass();
  return view;
}
const friendJoins = async () => {
  await station.chess.join(station.chess.list().find(({ state }) => state === 'open').id, { player: { id: 'robin', name: 'Robin' }, deviceId: 'tablet' });
  await pass(5_000);
};

beforeEach(() => {
  vi.useFakeTimers();
  school.unlocked = true;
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
