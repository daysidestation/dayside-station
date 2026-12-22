import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Placeholder ids only: player-a, player-b, parent-a.
const h = vi.hoisted(() => ({
  ctx: null, lifecycle: null, ws: new Map(), activeLock: null, access: null, accessCalls: [], admin: null,
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), sampled: vi.fn() },
}));
vi.mock('../../context/FitnessContext.jsx', () => ({ useFitnessContext: () => h.ctx }));
vi.mock('@/lib/logging/Logger.js', () => ({ default: () => ({ child: () => h.log }) }));
vi.mock('@/lib/api.mjs', () => ({ DaysideMediaPath: (p) => p, DaysideImagePath: (p) => p }));
vi.mock('@/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (filter, callback) => { h.ws.set(String(filter), callback); },
}));
vi.mock('../../identity/useIdentity.js', () => ({ useIdentity: () => ({
  get activeLock() { return h.activeLock; },
  registerAdmin: async () => h.admin,
  clearUnlock: () => {},
  unlockState: 'idle', unlockedUser: null,
}) }));
vi.mock('../../player/overlays/UnlockPrompt.jsx', () => ({ default: ({ open }) => (open ? <div data-testid="unlock-prompt" /> : null) }));
// The school-day gate: the real hook reads entitlements; here each test sets the verdict.
vi.mock('../SkylineGlider/useSkylineAccess.js', () => ({
  default: (riderId, options) => {
    h.accessCalls.push([riderId, options]);
    if (!riderId || riderId === 'guest') return { riderId, status: 'locked', state: 'no_identity', unlocked: false, refresh: () => {} };
    return { riderId, ...h.access, refresh: () => {} };
  },
}));
vi.mock('../../player/useFitnessModule.js', () => {
  const useFitnessModule = () => ({ registerLifecycle: (callbacks) => { h.lifecycle = callbacks; } });
  return { default: useFitnessModule, useFitnessModule };
});
vi.mock('../../lib/useGamepadKeys.js', () => ({ useGamepadKeys: () => {} }));

import ReflexBall from './ReflexBall.jsx';
import { ROUND_2026_12_18_EXPECT, roundFrames } from '../../../shared/fixtures/reflexBallRound20261218.mjs';
import { rallyFrames } from '../../../shared/fixtures/reflexBallRallyLinkDrop20261218.mjs';
import { validateRunRecord } from '../../../shared/reflexBall.mjs';
import { manifest } from './index.jsx';

const T0 = Date.parse('2026-12-17T18:00:00.000Z');
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
let posted;
let refused;
let board;
let windows;

function makeCtx(over = {}) {
  const riders = {};
  return {
    // Screen-flow timings here are written against a 1 s streak window and a
    // round that ends after 1 s idle; the engine's own tests cover the defaults.
    fitnessConfiguration: { fitness: { reflex_ball: { summary_ms: 4000, streak_window_ms: 1000, round_idle_ms: 1000, link_wait_ms: 1000, force_floor: 280 } } },
    equipment: [{ id: 'punching_ball', type: 'punching_ball', name: 'Punching Ball' }, { id: 'bike', cadence: 7 }],
    users: [{ id: 'player-a', name: 'Player A' }, { id: 'player-b', name: 'Player B' }, { id: 'parent-a', name: 'Parent A' }],
    participantRoster: [{ id: 'player-a', name: 'Player A', heartRate: 120 }],
    fitnessSessionInstance: { sessionId: 'fs-test', setEquipmentUser: vi.fn((id, user) => { riders[id] = user; }), getEquipmentRider: (id) => riders[id] || null },
    setGovernanceSuspended: vi.fn(),
    ...over,
  };
}

const logged = (name, method = 'info') => h.log[method].mock.calls.filter(([event]) => event === name).map(([, data]) => data);
const pressKey = (position) => act(async () => { fireEvent.click(document.querySelector(`.reflex-ball__key[data-position="${position}"]`)); });
const keyLabels = () => [...document.querySelectorAll('.reflex-ball__keys .reflex-ball__key')].map((k) => k.textContent);
const screenOf = () => document.querySelector('[data-testid="reflex-ball"]')?.getAttribute('data-screen');
const tap = (testId) => act(async () => { fireEvent.click(screen.getByTestId(testId)); });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
let seq = 0;
let counter = 6;
let mono = 0;
/** One ball frame through the fitness topic, `gap` ms after the last. */
async function punch(force, gap = 300, extra = {}) {
  vi.advanceTimersByTime(gap);
  mono += gap;
  seq += 1;
  counter = (counter + 1 + (extra.unseen || 0)) % 256;
  await act(async () => {
    h.ws.get('fitness')?.({
      topic: 'fitness', type: 'ble_punching_ball', deviceId: 'punching_ball', equipmentId: 'punching_ball', bootId: 'boot-1',
      data: { event: 'punch', punch: { force, hitCounter: counter, receivedAt: new Date(Date.now()).toISOString(), receivedAtMono: mono, unseen: 0, counterReset: false, afterReconnect: false, seq, checksumOk: true, ...extra } },
    });
  });
}
const link = (event) => act(async () => { h.ws.get('fitness')?.({ topic: 'fitness', type: 'ble_punching_ball', equipmentId: 'punching_ball', data: { event } }); });
const scan = (msg) => act(async () => { h.ws.get('fitness.identity.detected')?.({ topic: 'fitness.identity.detected', ...msg }); });
const wait = (ms) => act(async () => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(T0);
  h.ws = new Map();
  h.activeLock = null;
  h.access = { status: 'ready', state: 'complete', unlocked: true };
  h.accessCalls = [];
  h.admin = { matched: true, userId: 'parent-a' };
  Object.values(h.log).forEach((fn) => fn.mockClear());
  h.ctx = makeCtx();
  posted = [];
  refused = [];
  windows = [];
  board = { best: { run_id: 'old', user_id: 'player-a', streak: 3 }, weekBest: null, week: [{ run_id: 'r9', user_id: 'player-b', streak: 7 }] };
  global.fetch = vi.fn(async (url, options) => {
    const path = String(url);
    if (path.includes('/reflex-ball/board')) return json(board);
    // Saves go through the server's own validator, as in production: a record
    // it would refuse comes back 400 and is never counted as posted.
    if (path.includes('/reflex-ball/runs') && options?.method === 'POST') {
      const { record } = JSON.parse(options.body);
      if (!validateRunRecord(record)) { refused.push(record); return json({ error: 'invalid Reflex Ball run' }, 400); }
      posted.push(record);
      return json({ created: true }, 201);
    }
    if (path.includes('/reflex-ball/scan-window')) { windows.push(JSON.parse(options.body)); return json({ open: true }); }
    return json({}, 404);
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); expect(refused).toEqual([]); });

describe('Reflex Ball', () => {
  it('is a fullscreen fitness game', () => {
    expect(manifest).toMatchObject({ id: 'reflex_ball', name: 'Reflex Ball', category: 'games', fullscreen: true });
  });

  it('starts on the picker: the workout\'s people, Guest and Someone else; a pick goes to Ready with the board', async () => {
    render(<ReflexBall onClose={() => {}} />);
    expect(screenOf()).toBe('who');
    expect(screen.getByText('Who’s playing?')).toBeTruthy();
    expect(screen.getByTestId('reflex-ball-guest')).toBeTruthy();
    await tap('reflex-ball-person-player-a');
    await flush();
    expect(screenOf()).toBe('ready');
    expect(logged('fitness.reflex_ball.player.selected')[0]).toMatchObject({ playerId: 'player-a', by: 'picker', guest: false });
    expect(h.ctx.fitnessSessionInstance.setEquipmentUser).toHaveBeenCalledWith('punching_ball', 'player-a');
    expect(String(global.fetch.mock.calls.find(([u]) => String(u).includes('/board'))[0])).toMatch(/userId=player-a&since=/);
    expect(screen.getByTestId('reflex-ball-best').textContent).toContain('3');
    expect(screen.getByTestId('reflex-ball-week').textContent).toContain('Player B');
    // The week starts Monday 4 am, local.
    const since = new Date(new URL(String(global.fetch.mock.calls.find(([u]) => String(u).includes('/board'))[0]), 'http://x').searchParams.get('since'));
    expect([since.getDay(), since.getHours(), since.getMinutes()]).toEqual([1, 4, 0]);
    // One streak to beat, named.
    expect(screen.getByTestId('reflex-ball-goal').textContent).toBe('Beat 3 in a row');
    expect(screen.getByText('3 is your best ever.')).toBeTruthy();
  });

  it('punches on the picker do nothing: a run needs a player', async () => {
    render(<ReflexBall />);
    await punch(500);
    expect(screenOf()).toBe('who');
  });

  it('a fingerprint on the start screen selects the player and never starts a run', async () => {
    render(<ReflexBall />);
    await scan({ matched: true, userId: 'player-b', authz: { admin: false } });
    await flush();
    expect(screenOf()).toBe('ready');
    expect(logged('fitness.reflex_ball.player.selected')[0]).toMatchObject({ playerId: 'player-b', by: 'fingerprint' });
    expect(logged('fitness.reflex_ball.run.started', 'sampled')).toEqual([]);
    // A grown-up's scan is the app's emergency gesture: never a pick. Nor is an unknown finger, or a scan an open prompt owns.
    await scan({ matched: true, userId: 'parent-a', authz: { admin: true } });
    await scan({ matched: false });
    h.activeLock = 'some-lock';
    await scan({ matched: true, userId: 'player-a', authz: {} });
    expect(logged('fitness.reflex_ball.player.selected')).toHaveLength(1);
    expect(logged('fitness.reflex_ball.fingerprint.ignored').map((d) => d.reason)).toEqual(['admin', 'unrecognized', 'prompt-open']);
  });

  it('the picker tells a registered player to use the reader, and says so when a finger is not recognised', async () => {
    render(<ReflexBall />);
    expect(screen.getByTestId('reflex-ball-fingerprint-hint').textContent).toMatch(/fingerprint reader/i);
    expect(screen.queryByTestId('reflex-ball-scan-note')).toBeNull();
    await scan({ matched: false });
    expect(screen.getByTestId('reflex-ball-scan-note').textContent).toMatch(/didn.t recogni[sz]e/i);
    await wait(4000);
    expect(screen.queryByTestId('reflex-ball-scan-note')).toBeNull();
  });

  // 2026-12-18: a grown-up could not pick themselves; the relay now sends a
  // pick (one touch, no admin power) while the picker is open.
  it('a grown-up\'s pick from the relay selects them on one touch', async () => {
    render(<ReflexBall />);
    await scan({ matched: true, userId: 'parent-a', pick: true, authz: { admin: false } });
    await flush();
    expect(screenOf()).toBe('ready');
    expect(logged('fitness.reflex_ball.player.selected')[0]).toMatchObject({ playerId: 'parent-a', by: 'fingerprint' });
  });

  it('asking for a grown-up closes the pick window first, so that scan is a real admin scan', async () => {
    render(<ReflexBall />);
    await tap('reflex-ball-guest');
    await flush();
    windows.length = 0;
    await pressKey(1);
    await flush();
    expect(windows[0]).toMatchObject({ open: false });
  });

  it('the first hit starts a round; hits and the streak count up; stopping ends it; the best streak is saved with every punch', async () => {
    render(<ReflexBall />);
    await tap('reflex-ball-person-player-a');
    await flush();
    await punch(524, 0);
    expect(screenOf()).toBe('playing');
    await punch(352, 450);
    await punch(279, 200); // under the floor: not a punch
    await punch(603, 200);
    await punch(327, 140);
    expect(screen.getByTestId('reflex-ball-count').textContent).toBe('4');
    expect(screen.getByTestId('reflex-ball-hits').textContent).toBe('4');
    // Every counted punch is a dot; the light tap is not.
    expect(screen.getAllByTestId('reflex-ball-dot')).toHaveLength(4);
    // 4 beat the best of 3: a cheer, then the week's leader is next.
    expect(screen.getByTestId('reflex-ball-cheer').textContent).toBe('You beat 3, your best ever!');
    expect(screen.queryByTestId('reflex-ball-gap')).toBeNull();
    await wait(1300);
    await flush();
    expect(screenOf()).toBe('over');
    expect(screen.getByTestId('reflex-ball-over-streak').textContent).toContain('4');
    expect(screen.getByTestId('reflex-ball-over-hits').textContent).toContain('4');
    expect(screen.queryByTestId('reflex-ball-over-peak')).toBeNull();
    expect(screen.getByTestId('reflex-ball-over-week').textContent).toContain('4');
    expect(screen.getAllByTestId('reflex-ball-dot')).toHaveLength(4);
    expect(screen.getByText('New best!')).toBeTruthy();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ schema: 'reflex-ball-run/v1', rider: { user_id: 'player-a', selected_by: 'picker' }, run: { streak: 4, end_reason: 'fumble', equipment_id: 'punching_ball', fitness_session_id: 'fs-test' } });
    expect(posted[0].run.punches.rows.map((row) => row[2])).toEqual([524, 352, 603, 327]);
    expect(posted[0].round).toMatchObject({ hits: 4, streaks: 1 });
    expect(posted[0].run.hr.rows[0][1]).toBe(120);
    expect(logged('fitness.reflex_ball.round.ended')[0]).toMatchObject({ playerId: 'player-a', hits: 4, streak: 4, reason: 'fumble', newBest: true, previousBest: 3, verdict: { status: 'counted', judged: false } });
    expect(logged('fitness.reflex_ball.best.beaten')[0]).toMatchObject({ playerId: 'player-a', streak: 4, previous: 3 });
    // Then back to Ready on its own.
    await wait(4100);
    expect(screenOf()).toBe('ready');
  });

  // 2026-12-18: the player asked for the ball's count, no countdown, and a
  // round that ends when they stop rather than on every slow punch.
  it('a broken streak flashes "Missed!" and play goes on; the round keeps every hit and saves its best streak', async () => {
    h.ctx = makeCtx({ fitnessConfiguration: { fitness: { reflex_ball: { summary_ms: 4000, streak_window_ms: 1000, round_idle_ms: 3000, link_wait_ms: 1000 } } } });
    render(<ReflexBall />);
    await tap('reflex-ball-person-player-a');
    await flush();
    await punch(500, 0);
    await punch(500, 400);
    await punch(500, 400);
    await punch(500, 1500); // too slow for the streak, well inside the round
    expect(screenOf()).toBe('playing');
    expect(screen.getByTestId('reflex-ball-count').textContent).toBe('1');
    expect(screen.getByTestId('reflex-ball-hits').textContent).toBe('4');
    expect(screen.getByTestId('reflex-ball-streak-label').textContent).toBe('Missed!');
    expect(screen.getByTestId('reflex-ball-round-best').textContent).toContain('3');
    expect(screen.getAllByTestId('reflex-ball-miss')).toHaveLength(1);
    expect(screen.getByTestId('reflex-ball-timeline-best').textContent).toBe('3');
    await wait(950);
    expect(screen.getByTestId('reflex-ball-streak-label').textContent).toBe('in a row');
    await punch(500, 0);
    await wait(3300);
    await flush();
    expect(screenOf()).toBe('over');
    expect(posted).toHaveLength(1);
    expect(posted[0].run.streak).toBe(3);
    expect(posted[0].round).toMatchObject({ hits: 5, streaks: 2 });
    expect(logged('fitness.reflex_ball.streak.broken', 'sampled')[0]).toMatchObject({ streak: 3, hits: 4 });
  });

  it('beating a goal cheers once, then shows the next one; passing the week\'s leader leads the week', async () => {
    board = { best: { run_id: 'old', user_id: 'player-a', streak: 9 }, weekBest: { run_id: 'w', user_id: 'player-a', streak: 2 }, week: [{ run_id: 'r9', user_id: 'player-b', streak: 4 }, { run_id: 'w', user_id: 'player-a', streak: 2 }] };
    render(<ReflexBall />);
    await tap('reflex-ball-person-player-a');
    await flush();
    expect(screen.getByTestId('reflex-ball-goal').textContent).toBe('Beat 2 in a row');
    await punch(500, 0);
    await punch(500, 400);
    expect(screen.queryByTestId('reflex-ball-cheer')).toBeNull(); // equal is not beaten
    await punch(500, 400);
    expect(screen.getByTestId('reflex-ball-cheer').textContent).toBe('You beat 2, your best this week!');
    for (let i = 0; i < 4; i += 1) await punch(500, 900);
    expect(screen.getByTestId('reflex-ball-count').textContent).toBe('7');
    await wait(900);
    await punch(500, 0);
    expect(screen.queryByTestId('reflex-ball-cheer')).toBeNull();
    expect(screen.getByTestId('reflex-ball-goal').textContent).toBe('Beat 9, your best ever');
    expect(logged('fitness.reflex_ball.goal.beaten').map((d) => d.goal)).toEqual([2, 4]);
    await wait(1300);
    await flush();
    expect(screen.getByText('Best of the week!')).toBeTruthy();
    expect(logged('fitness.reflex_ball.round.ended')[0]).toMatchObject({ streak: 8, newBest: false, weekLead: true });
  });

  it('a run the server holds back as unverified is never shown as a new best', async () => {
    global.fetch = vi.fn(async (url, options) => {
      const path = String(url);
      if (path.includes('/reflex-ball/board')) return json(board);
      if (options?.method === 'POST') {
        const record = JSON.parse(options.body).record;
        posted.push(record);
        return json({ created: true, record: { ...record, verification: { ...record.verification, status: 'unverified', suspect: true } } }, 201);
      }
      return json({}, 404);
    });
    render(<ReflexBall />);
    await tap('reflex-ball-person-player-a');
    await flush();
    for (let i = 0; i < 5; i += 1) await punch(500, i ? 300 : 0);
    await wait(1300);
    await flush();
    expect(screenOf()).toBe('over');
    expect(screen.getByTestId('reflex-ball-unverified')).toBeTruthy();
    expect(screen.queryByText('New best!')).toBeNull();
    expect(screen.getByTestId('reflex-ball-over-best').textContent).toContain('3');
  });

  it('a punch after the round-over guard starts the next round straight away', async () => {
    render(<ReflexBall />);
    await tap('reflex-ball-person-player-a');
    await flush();
    await punch(524, 0);
    await wait(1300);
    expect(screenOf()).toBe('over');
    await punch(500, 200); // the trailing swing: ignored
    expect(screenOf()).toBe('over');
    await punch(500, 1200);
    expect(screenOf()).toBe('playing');
  });

  it('a guest is locked like an unknown player until a grown-up unlocks; guest runs then show but are never saved', async () => {
    render(<ReflexBall />);
    await tap('reflex-ball-guest');
    await flush();
    expect(logged('fitness.reflex_ball.player.selected')[0]).toMatchObject({ by: 'guest', guest: true, playerId: null });
    expect(screenOf()).toBe('locked');
    expect(h.ctx.fitnessSessionInstance.setEquipmentUser).toHaveBeenCalledWith('punching_ball', null);
    await punch(524, 0);
    expect(screenOf()).toBe('locked');
    await pressKey(1); // Admin unlock: a grown-up's fingerprint
    await flush();
    expect(screenOf()).toBe('ready');
    expect(logged('fitness.reflex_ball.access.override_granted')[0]).toMatchObject({ guest: true, adminUserId: 'parent-a' });
    await punch(524, 1200);
    await punch(500, 300);
    await wait(1300);
    await flush();
    expect(screenOf()).toBe('over');
    expect(screen.getByText('Guest run: not saved')).toBeTruthy();
    expect(posted).toEqual([]);
    await wait(4100);
    expect(screen.getByTestId('reflex-ball-best').textContent).toContain('2');
  });

  it('the school-day gate: a player whose school day is not done sees the lock; punches do nothing; a grown-up unlocks', async () => {
    h.access = { status: 'ready', state: 'incomplete', unlocked: false };
    render(<ReflexBall onClose={() => {}} />);
    await tap('reflex-ball-person-player-a');
    await flush();
    expect(h.accessCalls.at(-1)).toEqual(['player-a', expect.objectContaining({ capabilityId: 'fitness.reflex-ball', logScope: 'reflex_ball' })]);
    expect(screenOf()).toBe('locked');
    expect(screen.getByText(/Finish today’s school work/)).toBeTruthy();
    await punch(524, 0);
    expect(screenOf()).toBe('locked');
    expect(logged('fitness.reflex_ball.punch.ignored', 'sampled').map((d) => d.reason)).toContain('locked');
    h.admin = { matched: false, reason: 'not-admin' };
    await pressKey(1);
    await flush();
    expect(screenOf()).toBe('locked');
    h.admin = { matched: true, userId: 'parent-a' };
    await pressKey(1);
    await flush();
    expect(screenOf()).toBe('ready');
    // A different player asks again.
    await pressKey(3);
    await tap('reflex-ball-someone-else');
    await tap('reflex-ball-person-player-b');
    await flush();
    expect(screenOf()).toBe('locked');
  });

  it('keeps a scan window open on the server while the picker shows, so a pick never counts toward the lockdown', async () => {
    const { unmount } = render(<ReflexBall />);
    await flush();
    expect(windows[0]).toMatchObject({ open: true });
    const clientId = windows[0].clientId;
    expect(clientId).toMatch(/^[A-Za-z0-9][A-Za-z0-9_-]+$/);
    await wait(45_000);
    expect(windows.filter((w) => w.open)).toHaveLength(2);
    await tap('reflex-ball-person-player-a');
    await flush();
    await punch(524, 0);
    await flush();
    expect(windows.at(-1)).toEqual({ clientId, open: false });
    unmount();
    await flush();
    expect(windows.at(-1)).toEqual({ clientId, open: false });
  });

  it('a one-minute tally of runs goes to the log, and a save is acknowledged as run.save_acked', async () => {
    render(<ReflexBall />);
    await tap('reflex-ball-person-player-a');
    await flush();
    await punch(524, 0);
    await punch(500, 300);
    await wait(1300);
    await flush();
    expect(logged('fitness.reflex_ball.run.save_acked')[0]).toMatchObject({ playerId: 'player-a', streak: 2 });
    expect(logged('fitness.reflex_ball.run.saved')).toEqual([]);
    await wait(60_000);
    expect(logged('fitness.reflex_ball.runs.window')[0]).toMatchObject({ runs: 1, guestRuns: 0, bestStreak: 2, reasons: { fumble: 1 } });
  });

  it('a ball whose frame counter starts over under the same boot is heard again', async () => {
    render(<ReflexBall />);
    await tap('reflex-ball-person-player-a');
    await flush();
    await punch(524, 0);
    await punch(500, 300);
    seq = 0; // the relay's sequence restarted without a new boot id
    await punch(480, 300);
    expect(screen.getByTestId('reflex-ball-count').textContent).toBe('3');
  });

  it('a rehearsal is counted apart from the game and reported: the real round and the screen are untouched', async () => {
    // Counted with the household's own config: here the defaults, as the round was played.
    h.ctx = makeCtx({ fitnessConfiguration: { fitness: { reflex_ball: {} } } });
    render(<ReflexBall />);
    await tap('reflex-ball-person-player-a');
    await flush();
    expect(screenOf()).toBe('ready');
    const frames = roundFrames({ startAt: Date.parse('2026-12-18T16:00:00Z') });
    const send = (msg) => h.ws.get('fitness')({ topic: 'fitness', source: 'fitness-simulator', type: 'reflex_ball_rehearsal', ...msg });
    await act(async () => {
      // Sent in a burst, and every frame twice: the frames' own times and seqs decide.
      for (const frame of frames) { send({ rehearsal: { id: 'r1' }, frame }); send({ rehearsal: { id: 'r1' }, frame }); }
      send({ rehearsal: { id: 'r1', final: true } });
    });
    const [result] = logged('fitness.reflex_ball.rehearsal.result');
    expect(result).toMatchObject({ id: 'r1', ...ROUND_2026_12_18_EXPECT, phase: 'ready' });
    expect(result).toHaveProperty('build');
    expect(window.__reflexBallRehearsal).toMatchObject({ id: 'r1', ...ROUND_2026_12_18_EXPECT });
    expect(screenOf()).toBe('ready');
    expect(screen.queryByTestId('reflex-ball-hits')).toBeNull();
    expect(posted).toEqual([]);
    expect(logged('fitness.reflex_ball.round.started', 'sampled')).toEqual([]);
    // The real game still starts on a real punch.
    await punch(500);
    expect(screenOf()).toBe('playing');
    expect(screen.getByTestId('reflex-ball-hits').textContent).toBe('1');
  });

  it('rehearsals left open never pile up: the oldest is dropped past four', async () => {
    render(<ReflexBall />);
    const [frame] = roundFrames({ startAt: T0 });
    const send = (msg) => h.ws.get('fitness')({ topic: 'fitness', type: 'reflex_ball_rehearsal', ...msg });
    await act(async () => {
      for (const id of ['a', 'b', 'c', 'd', 'e']) send({ rehearsal: { id }, frame });
      send({ rehearsal: { id: 'a', final: true } });
      send({ rehearsal: { id: 'e', final: true } });
      send({ rehearsal: {}, frame });
    });
    const results = logged('fitness.reflex_ball.rehearsal.result');
    expect(results.map((r) => [r.id, r.frames])).toEqual([['a', 0], ['e', 1]]);
    expect(screenOf()).toBe('who');
  });

  it('the run-over card keeps the board beside it, has no Again key, and says a punch goes again', async () => {
    render(<ReflexBall onClose={() => {}} />);
    await tap('reflex-ball-person-player-a');
    await flush();
    expect(screen.getByTestId('reflex-ball-link').textContent).toBe('The ball is asleep: a punch wakes it.');
    await punch(524, 0);
    await wait(1300);
    await flush();
    expect(screenOf()).toBe('over');
    expect(screen.getByTestId('reflex-ball-board')).toBeTruthy();
    expect(screen.getByText('Punch to go again.')).toBeTruthy();
    expect(keyLabels().join(' ')).not.toMatch(/Again/);
  });

  // 2026-12-18: the bridge lost its device list and the screen still read
  // "asleep". The bridge's status frames now name the break.
  it('the Ready screen names the break: a bridge that is not watching the ball says so, and the fault is logged once', async () => {
    render(<ReflexBall onClose={() => {}} />);
    await tap('reflex-ball-person-player-a');
    await flush();
    const status = (devices, extra = {}) => act(async () => {
      h.ws.get('fitness')?.({ topic: 'fitness', source: 'fitness', type: 'ble_device_status', at: new Date(Date.now()).toISOString(), configSource: 'none', configPending: false, devices, bootId: 'boot-1', ...extra });
    });
    await status([{ equipmentId: 'rope', type: 'jumprope', state: 'scanning', restarts: 0, silentMs: 0 }], { configPending: true });
    const line = screen.getByTestId('reflex-ball-link');
    expect(line.textContent).toBe('The garage bridge isn\'t watching the ball.');
    expect(line.dataset.tone).toBe('fault');
    expect(line.dataset.link).toBe('not-watched');
    // A punch would not be heard, so the headline stops asking for one.
    expect(screen.queryByText('Punch the ball to start')).toBeNull();
    expect(screen.getByText('Waiting for the ball')).toBeTruthy();
    await status([{ equipmentId: 'rope', type: 'jumprope', state: 'scanning', restarts: 0, silentMs: 0 }]);
    expect(logged('fitness.reflex_ball.link.fault', 'warn')).toEqual([expect.objectContaining({ cause: 'not-watched', ballId: 'punching_ball', configPending: true })]);
    // The bridge picks the ball back up: the line and the log say so.
    await status([{ equipmentId: 'punching_ball', type: 'punching_ball', state: 'scanning', restarts: 0, silentMs: 0 }]);
    expect(screen.getByTestId('reflex-ball-link').textContent).toBe('The ball is asleep: a punch wakes it.');
    expect(logged('fitness.reflex_ball.link.ok')).toEqual([expect.objectContaining({ cause: 'scanning', from: 'not-watched' })]);
    // No frame for 20 s: the Ready screen's own clock notices.
    await wait(21_000);
    expect(screen.getByTestId('reflex-ball-link').textContent).toBe('No word from the garage bridge.');
  });

  // The bridge stamps `at` with its own clock; staleness is judged by when a
  // report arrives here, so clock skew between the two machines reads as nothing.
  it('a status frame whose clock is a minute off still reads normally', async () => {
    render(<ReflexBall onClose={() => {}} />);
    await tap('reflex-ball-person-player-a');
    await flush();
    for (const skew of [-60_000, 60_000]) {
      await act(async () => {
        h.ws.get('fitness')?.({ topic: 'fitness', type: 'ble_device_status', at: new Date(Date.now() + skew).toISOString(), configSource: 'app-config', configPending: false, devices: [{ equipmentId: 'punching_ball', type: 'punching_ball', state: 'connected', restarts: 0, silentMs: 0 }] });
      });
      expect(screen.getByTestId('reflex-ball-link').textContent).toBe('The ball is ready.');
    }
    expect(logged('fitness.reflex_ball.link.fault', 'warn')).toEqual([]);
  });

  it('punches while the bridge says the link is stuck log the fault once, with no back-and-forth', async () => {
    render(<ReflexBall onClose={() => {}} />);
    await tap('reflex-ball-person-player-a');
    await flush();
    const stuck = () => act(async () => {
      h.ws.get('fitness')?.({ topic: 'fitness', type: 'ble_device_status', at: new Date(Date.now()).toISOString(), configSource: 'app-config', configPending: false, devices: [{ equipmentId: 'punching_ball', type: 'punching_ball', state: 'stuck', restarts: 1, silentMs: 40_000 }] });
    });
    await stuck();
    await punch(524, 0);
    await punch(500, 300);
    await wait(1300);
    await flush();
    await stuck();
    await wait(11_000);
    await stuck();
    expect(logged('fitness.reflex_ball.link.fault', 'warn')).toEqual([expect.objectContaining({ cause: 'stuck' })]);
    expect(logged('fitness.reflex_ball.link.ok')).toEqual([]);
  });

  // 2026-12-18: the ball drops its link every 7-38 s mid-combo, and the
  // frames around the drop are lost; its counter says how many hits landed.
  it('the ball dropping its link mid-round ends nothing: the round waits longer, and the lost hits count on reconnect', async () => {
    h.ctx = makeCtx({ fitnessConfiguration: { fitness: { reflex_ball: { summary_ms: 4000, streak_window_ms: 1000, round_idle_ms: 1000, link_wait_ms: 3000 } } } });
    render(<ReflexBall />);
    await tap('reflex-ball-person-player-a');
    await flush();
    await punch(524, 0);
    await punch(500, 300);
    await link('disconnected');
    await wait(2000); // past the idle limit, inside the link wait
    expect(screenOf()).toBe('playing');
    await link('connected');
    await punch(480, 400, { unseen: 2, afterReconnect: true });
    expect(screenOf()).toBe('playing');
    expect(screen.getByTestId('reflex-ball-hits').textContent).toBe('5');
    expect(screen.getByTestId('reflex-ball-count').textContent).toBe('5');
  });

  // 2026-12-18 18:38: a rally of 22 counted as 19 and 3. The link dropped
  // after the 19th hit and the 20th hit's frame came 2.25 s after the 19th,
  // held back while the link came back up.
  it.each([
    ['an older bridge: link events only', { linkFrames: true, stampDrop: false }],
    ['a newer bridge: the outage stamped on the punch, no link events', { linkFrames: false, stampDrop: true }],
  ])('a link drop mid-rally then the late frame is one rally, and it saves (%s)', async (_name, opts) => {
    h.ctx = makeCtx({ fitnessConfiguration: { fitness: { reflex_ball: { summary_ms: 4000 } } } });
    render(<ReflexBall />);
    await tap('reflex-ball-person-player-a');
    await flush();
    const frames = rallyFrames({ startAt: Date.now() + 100, equipmentId: 'punching_ball', bootId: 'boot-rally', ...opts });
    for (const frame of frames) {
      const at = Date.parse(frame.data.punch?.receivedAt ?? frame.data.at);
      await wait(at - Date.now());
      await act(async () => { h.ws.get('fitness')?.({ topic: 'fitness', deviceId: 'punching_ball', ...frame }); });
    }
    expect(screen.getByTestId('reflex-ball-count').textContent).toBe('22');
    expect(screen.getByTestId('reflex-ball-hits').textContent).toBe('22');
    await wait(13_000);
    await flush();
    expect(posted).toHaveLength(1);
    expect(posted[0].run.streak).toBe(22);
    expect(posted[0].round).toMatchObject({ hits: 22, streaks: 1 });
  });

  it('a counter skip of 1 counts the missed punch when the time fits', async () => {
    render(<ReflexBall />);
    await tap('reflex-ball-person-player-a');
    await flush();
    await punch(524, 0);
    await punch(500, 900, { unseen: 1 });
    expect(screen.getByTestId('reflex-ball-count').textContent).toBe('3');
  });

  it('exit mid-run saves the run as stopped and closes', async () => {
    const onClose = vi.fn();
    render(<ReflexBall onClose={onClose} />);
    await tap('reflex-ball-person-player-a');
    await flush();
    await punch(524, 0);
    await tap('reflex-ball-exit');
    await flush();
    expect(onClose).toHaveBeenCalled();
    expect(posted[0].run).toMatchObject({ end_reason: 'stopped', end_detail: 'exit' });
  });
});
