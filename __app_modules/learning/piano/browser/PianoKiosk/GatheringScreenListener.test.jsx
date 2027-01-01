import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useContext, useEffect, useSyncExternalStore } from 'react';
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { gatheringActivity } from '../../../../../__capabilities/gathering/server/public.mjs';
import { chessGatheringStation } from '../../../../../tests/_lib/chessGatheringStation.mjs';

/**
 * A gathering at the piano: the real listener, Games host, school lock and live chess, against the station's own
 * gathering and referee. Only the board's drawing, the exercise's own screen and the network are stand-ins.
 */
const school = vi.hoisted(() => {
  const listeners = new Set();
  const open = { status: 'ready', state: 'complete', unlocked: true, pass: null, offers: [], refresh() {} };
  const state = { open, access: open, posts: [],
    set(next) { state.access = next; for (const listener of listeners) listener(); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } };
  return state;
});
let station;
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(async (path, body, method) => { if (path.includes('/passes/')) school.posts.push([path.split('/').at(-1), body, method]); return { parsed: { games: {} } }; }),
}));
vi.mock('../../../../../frontend/src/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (topic, listener) => { useEffect(() => (typeof topic === 'string' ? station.subscribe(topic, listener) : undefined), [topic, listener]); },
}));
vi.mock('./useSchoolGameAccess.js', () => ({ default: () => useSyncExternalStore(school.subscribe, () => school.access) }));
vi.mock('../ask/usePianoChallengeProfile.js', () => ({ default: () => ({ loading: false, startLevel: null }) }));
vi.mock('./modes/Games/GameGate.jsx', async () => {
  const { useMatchOfGathering } = await import('./gatheringGame.js');
  function Gate({ gameId, learnerId, onPassed }) {
    useMatchOfGathering({ gameId, learnerId, onPassed });
    return <button type="button" onClick={() => onPassed({ score: 1 })}>gate-pass</button>;
  }
  return { default: Gate };
});
vi.mock('../PianoChessGame/PianoChessGame.jsx', async () => {
  const { default: MatchGateContext } = await import('./modes/Games/MatchGateContext.js');
  function Board({ live }) {
    useContext(MatchGateContext);
    return <p>{`Board of ${live?.game.id ?? 'the computer'}, ${live?.game.state}`}</p>;
  }
  return { PianoChessGame: Board, default: Board };
});

const { PianoMidiProvider } = await import('./PianoMidiContext.jsx');
const { ActivePianoProvider } = await import('./PianoConfig.jsx');
const { default: PianoUserContext } = await import('./PianoUserContext.jsx');
const { PianoPlaybackProvider } = await import('./PianoPlaybackContext.jsx');
const { usePianoPlayback } = await import('./usePianoPlayback.js');
await import('../PianoChessGame/PianoLiveChess.jsx');
const { Games } = await import('./modes/Games/Games.jsx');
const { default: GatheringScreenListener } = await import('./GatheringScreenListener.jsx');
const { forgetGatheringGame } = await import('./gatheringGame.js');

const lesson = () => gatheringActivity({ kind: 'lesson', parts: [{ id: 'student', capacity: 1, leads: false, watches: false }],
  open: ({ activityId }) => activityId, view: ({ part }) => ({ screen: part && { open: 'score', contentId: 'files:song.mxl' } }),
  act() {}, assign() {}, pause() {}, resume() {}, close() {}, release() {}, save: () => null, onChange() {} });

const pass = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const settle = async () => { for (let i = 0; i < 6; i += 1) { await pass(); await act(async () => { await vi.dynamicImportSettled(); }); } };
const press = async name => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); await settle(); };
const address = () => window.location.pathname;
let go;
const board = () => screen.queryByText(/^Board of/)?.textContent ?? null;
const alex = { id: 'alex', name: 'Alex' };
const GATED = { gameGate: { enabled: true } };

function Home() {
  go = useNavigate();
  const { playing, setPlaying } = usePianoPlayback();
  const { pathname } = useLocation();
  return <><button type="button" onClick={() => setPlaying(true)}>listen</button><output data-testid="playing">{String(playing)}</output><i>{pathname}</i></>;
}

/** The piano's page. `at: null` is a reload: the same address, with what the browser kept for it. */
async function piano(config = {}, { at = '/' } = {}) {
  forgetGatheringGame();
  if (at) window.history.replaceState(null, '', at);
  const view = render(
    <StrictMode><BrowserRouter>
      <ActivePianoProvider pianoId="test" basePath="" config={{
        voices: [], videos: { plexCollection: null }, games: {}, midi: { preferredInputName: null }, inactivityMinutes: 10, label: 'Test', ...config,
      }}>
        <PianoUserContext.Provider value={{ currentUser: 'alex', currentProfile: alex, users: [alex] }}>
          <PianoMidiProvider><PianoPlaybackProvider>
            <GatheringScreenListener deviceId="piano-1" />
            <Home />
            <Routes><Route path="games/*" element={<Games />} /><Route path="*" element={null} /></Routes>
          </PianoPlaybackProvider></PianoMidiProvider>
        </PianoUserContext.Provider>
      </ActivePianoProvider>
    </BrowserRouter></StrictMode>,
  );
  await settle();
  return view;
}

/** Robin starts a gathering on a page, as the friends page does, and brings in Alex's piano. */
async function start() {
  const { service } = station;
  let { visit, gathering } = await service.start({ attendee: { person: 'robin', name: 'Robin' }, screen: { id: 'page' } });
  const { id } = gathering;
  const robin = gathering.you.attendeeId;
  const view = () => service.viewFor(id, visit);
  const alexId = () => view().attendees.find(({ person }) => person === 'alex').id;
  await service.join(id, { attendee: { person: 'alex', name: 'Alex' }, screen: { id: 'piano-1' } });
  const now = { visit, activityId: null };
  return {
    id, view, alexId,
    async chess() {
      ({ activity: { id: now.activityId } } = await service.openActivity(id, { visit, kind: 'chess' }));
      await service.takePart(id, { ...now, part: 'guest', attendeeId: robin });
      await service.takePart(id, { ...now, part: 'host', attendeeId: alexId() });
      await settle();
      return now.activityId;
    },
    async lesson() {
      const { activity } = await service.openActivity(id, { visit, kind: 'lesson' });
      await service.takePart(id, { visit, activityId: activity.id, part: 'student', attendeeId: alexId() });
      await settle();
      return activity.id;
    },
    close: async activityId => { await service.closeActivity(id, { visit, activityId }); await settle(); },
    act: async action => { await service.act(id, { ...now, action }); await settle(); },
    end: async () => { await service.end(id, { visit }); await settle(); },
    game: () => view().activity?.view.game,
    isPaid: () => station.gatherings.kept.get(id).activities.find(({ id: each }) => each === now.activityId).saved.paid,
    isAlexReady: () => view().attendees.find(({ person }) => person === 'alex').ready,
  };
}
const leaves = () => station.live.writes().filter(({ path }) => path.endsWith('/leave'));

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  school.access = school.open;
  school.posts = [];
  station = chessGatheringStation({ others: [lesson()], people: [alex, { id: 'robin', name: 'Robin' }] });
  vi.stubGlobal('fetch', station.fetch);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('the piano opens the game the gathering names, once', async () => {
  await piano();
  fireEvent.click(screen.getByText('listen'));
  expect(screen.getByTestId('playing').textContent).toBe('true');
  const together = await start();
  await together.chess();
  expect(address()).toBe('/games/chess-live');
  expect(board()).toBe(`Board of ${together.game().id}, playing`);
  // What was playing is silent.
  expect(screen.getByTestId('playing').textContent).toBe('false');
  // Alex goes somewhere else. Neither the reads nor what happens in the game bring them back.
  act(() => go('/listen'));
  await settle();
  expect(leaves()).toEqual([]);
  expect(together.game().state).toBe('playing');
  if (together.game().guest.color === 'w') await together.act({ type: 'move', ply: 0, from: 'e2', to: 'e4' });
  else await together.act({ type: 'presence' });
  await pass(20_000);
  expect(address()).toBe('/listen');
});

it('finds its gathering also when nobody told it of a change', async () => {
  await piano();
  station.gatherings.deaf = true;
  await (await start()).chess();
  expect(address()).toBe('/');
  await pass(5_000);
  await settle();
  expect(address()).toBe('/games/chess-live');
});

it('stays out of a gathering of other people, and makes no noise about it', async () => {
  await piano();
  const { visit, gathering } = await station.service.start({ attendee: { person: 'robin', name: 'Robin' }, screen: { id: 'page' } });
  await settle();
  const { number } = station.service.viewFor(gathering.id, visit);
  await pass(20_000);
  const now = station.service.viewFor(gathering.id, visit);
  expect(now.attendees.map(({ person }) => person)).toEqual(['robin']);
  expect(now.number).toBe(number);
  expect(address()).toBe('/');
});

it('a reload of the piano comes back with no second exercise', async () => {
  const first = await piano(GATED);
  const together = await start();
  await together.chess();
  expect(board()).toBeNull();
  expect(together.isPaid()).toBe(false);
  await press('gate-pass');
  expect(board()).toBe(`Board of ${together.game().id}, playing`);
  expect(together.isPaid()).toBe(true);
  // A browser that loads again runs none of the page's goodbyes.
  station.lose(true); first.unmount(); station.lose(false);
  for (const at of [null, '/']) {
    const again = await piano(GATED, { at });
    expect(address()).toBe('/games/chess-live');
    expect(screen.queryByText('gate-pass')).toBeNull();
    expect(board()).toBe(`Board of ${together.game().id}, playing`);
    station.lose(true); again.unmount(); station.lose(false);
  }
});

it('asks for the exercise again before another game in the same gathering', async () => {
  await piano(GATED);
  const together = await start();
  const first = await together.chess();
  await press('gate-pass');
  await together.act({ type: 'resign' });
  expect(board()).toMatch(/ended/);
  await together.close(first);
  await together.chess();
  expect(board()).toBeNull();
  await press('gate-pass');
  expect(board()).toBe(`Board of ${together.game().id}, playing`);
});

it('chess is paused before the piano leaves it', async () => {
  await piano(GATED);
  const together = await start();
  await together.chess();
  await press('gate-pass');
  const { id } = together.game();
  let when = null;
  const pushed = vi.spyOn(window.history, 'pushState').mockImplementation(function (...args) {
    when ??= station.chess.get(id).state;
    return History.prototype.pushState.apply(window.history, args);
  });
  const lessonId = await together.lesson();
  pushed.mockRestore();
  expect(address()).toBe('/sheetmusic/view/files:song.mxl');
  expect(when).toBe('paused');
  expect(leaves()).toEqual([]);
  expect(station.chess.get(id).state).toBe('paused');
  // The same game comes back, and its exercise was already played.
  await together.close(lessonId);
  expect(address()).toBe('/games/chess-live');
  expect(screen.queryByText('gate-pass')).toBeNull();
  expect(board()).toBe(`Board of ${id}, playing`);
});

it('coming back while school is not done waits, then opens the game', async () => {
  await piano();
  const together = await start();
  await together.chess();
  const { id } = together.game();
  const lessonId = await together.lesson();
  school.access = { ...school.open, state: 'incomplete', unlocked: false };
  await together.close(lessonId);
  expect(address()).toBe('/games/chess-live');
  expect(screen.getByText('Games are locked')).toBeTruthy();
  expect(together.isAlexReady()).toBe(false);
  // It stays said for as long as the lock is there.
  await pass(60_000);
  expect(together.isAlexReady()).toBe(false);
  await act(async () => { school.set(school.open); });
  await settle();
  expect(board()).toBe(`Board of ${id}, playing`);
  expect(together.isAlexReady()).toBe(true);
});

it.each([
  ['the school lock', () => { school.access = { ...school.open, state: 'incomplete', unlocked: false }; }, {}],
  ['the exercise', () => {}, GATED],
])('the game waits for a player who is held up by %s for a long time', async (_what, hold, config) => {
  hold();
  await piano(config);
  const together = await start();
  await together.chess();
  // The page of the other player is there the whole time.
  for (let minute = 0; minute < 15; minute += 1) { await pass(60_000); await together.act({ type: 'presence' }); await station.chess.sweep(); }
  expect(together.game()).toMatchObject({ state: 'playing', host: { away: false } });
});

it('an early pass ends when its game is left for a lesson', async () => {
  school.access = { ...school.open, state: 'incomplete', via: 'pass', pass: { passId: 'pass-1', learnerId: 'alex', state: 'active' } };
  await piano();
  const together = await start();
  await together.chess();
  expect(board()).toMatch(/playing/);
  await pass(90_000);
  const lessonId = await together.lesson();
  expect(school.posts).toMatchObject([['consume', { playedMs: expect.any(Number) }, 'POST']]);
  expect(school.posts[0][1].playedMs).toBeGreaterThanOrEqual(60_000);
  // The bank says it is used up, so the game waits for school like any other.
  school.access = { ...school.open, state: 'incomplete', unlocked: false };
  await together.close(lessonId);
  expect(board()).toBeNull();
  expect(together.isAlexReady()).toBe(false);
  expect(together.game().state).toBe('playing');
});

it('does not open a game that is over, and lets go of it when the gathering ends', async () => {
  const first = await piano();
  const together = await start();
  await together.chess();
  await together.act({ type: 'resign' });
  station.lose(true); first.unmount(); station.lose(false);
  await piano();
  expect(address()).toBe('/');
  await together.end();
  const next = await start();
  await next.chess();
  expect(board()).toBe(`Board of ${next.game().id}, playing`);
});
