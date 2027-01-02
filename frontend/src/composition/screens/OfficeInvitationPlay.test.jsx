// @vitest-environment dayside-dom
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEVICE_SCREENS_TOPIC } from '@shared-contracts/media/topics.mjs';
import { ScreenPairService } from '../../../../__backend/src/3_applications/devices/services/ScreenPairService.mjs';
import { ScreenGrantService } from '../../../../__backend/src/3_applications/devices/services/ScreenGrantService.mjs';
import { wsService } from '../../services/WebSocketService.js';
import { peekHandoff, setHandoff } from '../../../../__app_modules/games/together/browser/handoff.js';
import { ScreenRenderer } from './ScreenRenderer.jsx';

/**
 * Play at the office, on the real screen: the two pages of the office device (the TV and the desk monitor), the real
 * pairing and piano grant, the real invitation layer answered by the keyboard's `midi` messages, and the real piano
 * widget. The chess game itself is a probe that says which game it was handed.
 */
const h = vi.hoisted(() => ({ api: vi.fn(), configs: {} }));
vi.mock('./useScreenConfig.js', () => ({ useScreenConfig: id => ({ data: h.configs[id], status: 'ready' }) }));
vi.mock('../../lib/api.mjs', async original => ({ ...await original(), DaysideAPI: h.api }));
vi.mock('../../../../__app_modules/learning/piano/browser/PianoChessGame/PianoLiveChess.jsx', async () => {
  const { takeHandoff } = await import('../../../../__app_modules/games/together/browser/handoff.js');
  function PianoLiveChess({ activeNotes }) {
    const [handoff] = React.useState(() => takeHandoff());
    const [moves, setMoves] = React.useState(0);
    const held = activeNotes?.size ?? 0;
    React.useEffect(() => { if (held) setMoves(n => n + 1); }, [held]);
    return <div className="live-chess-probe" data-game-id={handoff?.gameId ?? ''} data-moves={moves} />;
  }
  return { PianoLiveChess, default: PianoLiveChess };
});

const TV = 'office-tv';
const DESK = 'office-monitor';
const tick = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
let refuseGrant = false;
let hangPractice = false;
let power, pair, grants, pages, shown, answers, reports, leaves;
const log = { info() {}, warn() {}, error() {}, debug() {} };

function boot() {
  grants = new ScreenGrantService({ householdId: 'home', answer: id => pair.answer(id), logger: log,
    clock: { elapsed: () => Date.now(), epoch: () => Date.now() } });
  pair = new ScreenPairService({ grants, logger: log, pairs: () => [{ tv: TV, monitor: DESK, display: TV }],
    readPower: async () => ({ [TV]: power }), readReport: () => ({ online: true, report: { displays: [{ id: TV, connected: true }] } }),
    activitiesOf: () => [], sessions: { getSnapshot: () => null }, scheduler: {}, clock: Date,
    onLead: (id, data) => wsService._dispatch({ topic: DEVICE_SCREENS_TOPIC(id), data }) });
}

async function api(url, body) {
  const id = url.match(/device\/([\w-]+)\/(?:screens|piano)/)?.[1];
  if (id) {
    if (!body) return pair.view(id);
    grants.observe(id);
    if (refuseGrant && body.op !== 'observe') throw Object.assign(new Error('Conflict'), { status: 409 });
    if (body.op === 'release') return grants.release({ householdId: 'home', deviceId: id, ...body });
    if (body.op === 'observe') return {};
    const grant = grants.claim(id, body.instanceId, body.generation);
    if (!grant) throw Object.assign(new Error('Conflict'), { status: 409 });
    const { epoch, revision } = pair.answer(id);
    return { epoch, revision, ...grant };
  }
  if (url.includes('paired-practice')) return hangPractice ? new Promise(() => {}) : { sequence: 0, checkpoint: null };
  // A grown-up School does not track: games are open to them whatever the day's schoolwork.
  if (url.endsWith('/users')) return [{ id: 'kid-b', name: 'Kid B', schoolLearner: false }];
  if (url.endsWith('/display-config')) return { parsed: {}, visualizer: { keyboard: { startNote: 28, endNote: 103 } } };
  return {};
}

/** The together routes: the office's queue, and its answers. */
async function togetherFetch(url, init = {}) {
  const reply = body => ({ ok: true, status: 200, json: async () => body });
  const answered = /\/invitations\/([^/]+)\/answer$/.exec(url);
  if (answered) {
    const { play } = JSON.parse(init.body);
    answers.push({ id: answered[1], play });
    const invitation = { ...shown, state: play ? 'accepted' : 'declined', ...(play && { gameId: 'game-42' }) };
    shown = null;
    return reply({ invitation });
  }
  const left = /\/chess\/live\/([^/]+)\/leave$/.exec(url);
  if (left) { leaves.push({ id: left[1], ...JSON.parse(init.body) }); return reply({ game: { id: left[1], state: 'ended' } }); }
  const reported = /\/invitations\/([^/]+)\/report$/.exec(url);
  if (reported) { reports.push({ id: reported[1], ...JSON.parse(init.body) }); shown = null; return reply({ invitation: { id: reported[1], state: 'blocked' } }); }
  if (url.includes('/piano-games/together/screens/')) return reply({ shown, queued: 0, out: null });
  return reply({});
}

function mount(id) {
  h.configs[id] = { screen: id, websocket: { guardrails: { device: id } }, layout: { direction: 'row', children: [] },
    subscriptions: { midi: { on: { event: 'session_start' }, response: { overlay: 'piano', mode: 'pip' } } } };
  pages[id] = render(<MemoryRouter><ScreenRenderer screenId={id} /></MemoryRouter>);
}

function note(n, velocity = 80) {
  act(() => wsService._dispatch({ topic: 'midi', source: 'piano', type: 'note', data: { event: velocity ? 'note_on' : 'note_off', note: n, velocity } }));
}
async function tap(n) { note(n); await tick(450); note(n, 0); await tick(0); }

async function setup(initial, beforeMount) {
  power = initial;
  boot();
  await pair.tick();
  await tick(24000);
  beforeMount?.();
  mount(DESK);
  mount(TV);
  await tick(0);
  await act(async () => { await vi.dynamicImportSettled(); });
  await tick(100);
}

const realFetch = globalThis.fetch;
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(wsService, 'connect').mockImplementation(() => {});
  const subscribe = wsService.onStatusChange.bind(wsService);
  vi.spyOn(wsService, 'onStatusChange').mockImplementation(listener => {
    const off = subscribe(listener);
    listener({ connected: true });
    return off;
  });
  window.localStorage.setItem('dayside.piano.launcher.user', 'kid-b');
  pages = {};
  refuseGrant = false;
  answers = [];
  reports = [];
  leaves = [];
  hangPractice = false;
  setHandoff(null);
  shown = null;
  h.api.mockReset().mockImplementation(api);
  globalThis.fetch = vi.fn(togetherFetch);
});
afterEach(async () => { cleanup(); window.localStorage.clear(); await tick(0); vi.restoreAllMocks(); vi.useRealTimers(); globalThis.fetch = realFetch; });

const invite = async () => {
  shown = { id: 'inv-1', title: 'chess', state: 'waiting', from: { screenId: 'yellow-room-tablet', screenName: 'Piano', player: { id: 'kid-a', name: 'Kid A' } }, to: { screenId: TV, screenName: 'Office' } };
  await tick(1100);
  await tick(1000);
};
const board = id => pages[id].container.querySelector('.live-chess-probe');

for (const [main, other, power_] of [[DESK, TV, 'off'], [TV, DESK, 'on']]) {
  it(`Play at the office opens that game's board on the main page (${main})`, async () => {
    await setup(power_);
    expect(pair.answer(TV).lead).toBe(main === TV);
    await invite();
    expect(pages[main].container.querySelector('.game-invitation')).toBeTruthy();
    expect(pages[other].container.querySelector('.game-invitation')).toBeNull();
    await tap(96);
    expect(answers).toEqual([{ id: 'inv-1', play: true }]);
    await tick(500);
    await act(async () => { await vi.dynamicImportSettled(); });
    await tick(2000);
    await act(async () => { await vi.dynamicImportSettled(); });
    await tick(500);
    expect(pages[main].container.querySelector('.game-invitation')).toBeNull();
    expect(board(main)?.dataset.gameId).toBe('game-42');
    expect(board(other)).toBeNull();
  });
}

const play = async () => {
  await invite();
  await tap(96);
  expect(answers).toEqual([{ id: 'inv-1', play: true }]);
  await tick(500);
  await act(async () => { await vi.dynamicImportSettled(); });
};

it('Play while an earlier page still holds the piano shows that the keyboard is getting ready, then opens the board when the grant arrives, and a key moves a piece', async () => {
  // The page reloaded a moment ago: its earlier instance still holds the lease, so this page's claims are refused (409).
  await setup('on', () => expect(grants.claim(TV, 'page-before-the-reload')).toBeTruthy());
  await tick(2500);
  await play();
  await tick(500);
  expect(pages[TV].container.textContent).toContain('Getting the keyboard ready');
  expect(board(TV)).toBeNull();
  await tick(25000);
  await act(async () => { await vi.dynamicImportSettled(); });
  await tick(500);
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(pages[TV].container.textContent).not.toContain('Getting the keyboard ready');
  expect(board(TV)?.dataset.gameId).toBe('game-42');
  await tap(60);
  expect(board(TV).dataset.moves).toBe('1');
});

it('the keyboard never comes: after 30 s the waiting state says so and the Back key closes it', async () => {
  await setup('on', () => expect(grants.claim(TV, 'page-before-the-reload')).toBeTruthy());
  refuseGrant = true;
  await tick(2500);
  await play();
  await tick(31000);
  expect(pages[TV].container.textContent).toContain('keyboard is not ready');
  await tap(91);
  await tick(500);
  expect(pages[TV].container.textContent).not.toContain('keyboard is not ready');
  expect(pages[TV].container.textContent).not.toContain('Getting the keyboard ready');
});

it('Back from the waiting seat leaves the accepted game as the office player and clears the handoff', async () => {
  await setup('on', () => expect(grants.claim(TV, 'page-before-the-reload')).toBeTruthy());
  refuseGrant = true;
  await tick(2500);
  await play();
  await tick(31000);
  expect(leaves).toEqual([]);
  await tap(91);
  await tick(500);
  expect(leaves).toEqual([{ id: 'game-42', by: 'kid-b' }]);
  expect(peekHandoff()).toBeNull();
  await tick(5000);
  expect(leaves).toHaveLength(1);
});

it('losing the grant while the seat has not opened its board leaves the game once', async () => {
  hangPractice = true;
  await setup('on');
  await tick(2500);
  await play();
  await tick(1500);
  expect(board(TV)).toBeNull();
  expect(leaves).toEqual([]);
  refuseGrant = true;
  await tick(26000);
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(leaves).toEqual([{ id: 'game-42', by: 'kid-b' }]);
  expect(peekHandoff()).toBeNull();
});

it('with the grant already held, Play opens the board at once', async () => {
  await setup('on');
  await tick(2500);
  await play();
  await tick(1500);
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(pages[TV].container.textContent).not.toContain('Getting the keyboard ready');
  expect(board(TV)?.dataset.gameId).toBe('game-42');
});

it('losing the piano to the other page closes the board', async () => {
  await setup('on');
  await tick(2500);
  await play();
  await tick(1500);
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(board(TV)).not.toBeNull();
  refuseGrant = true;
  await tick(26000);
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(board(TV)).toBeNull();
  expect(pages[TV].container.textContent).not.toContain('Getting the keyboard ready');
});

it('a pip piano started by a midi session_start while the invited board is open does not mount a second game', async () => {
  await setup('on');
  await tick(2500);
  await play();
  await tick(1500);
  await act(async () => { await vi.dynamicImportSettled(); });
  const visualizers = () => pages[TV].container.querySelectorAll('.piano-visualizer, .live-chess-probe').length;
  const before = visualizers();
  expect(board(TV)).not.toBeNull();
  act(() => wsService._dispatch({ topic: 'midi', source: 'piano', type: 'session', data: { event: 'session_start' } }));
  await tap(60);
  await tick(1500);
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(pages[TV].container.querySelectorAll('.live-chess-probe').length).toBe(1);
  expect(visualizers()).toBe(before);
});

it('nobody picked at the office: the invitation says a player is needed first, and the inviter is told the office cannot play', async () => {
  window.localStorage.clear();
  await setup('on');
  await invite();
  const layer = pages[TV].container.querySelector('.game-invitation');
  expect(layer.textContent).toContain('Pick who is playing first');
  expect(pages[TV].container.querySelector('.game-invitation__answer--play')).toBeNull();
  await tap(96);
  expect(answers).toEqual([]);
  await tap(91);
  await tick(1500);
  expect(answers).toEqual([]);
  expect(reports).toEqual([{ id: 'inv-1', by: TV, blocked: { reason: 'Pick who is playing first' } }]);
  expect(board(TV)).toBeNull();
});
