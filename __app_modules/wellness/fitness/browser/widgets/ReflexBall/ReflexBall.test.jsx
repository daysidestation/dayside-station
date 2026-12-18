import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Placeholder ids only: player-a, player-b, parent-a.
const h = vi.hoisted(() => ({
  ctx: null, lifecycle: null, ws: new Map(), activeLock: null,
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), sampled: vi.fn() },
}));
vi.mock('../../context/FitnessContext.jsx', () => ({ useFitnessContext: () => h.ctx }));
vi.mock('@/lib/logging/Logger.js', () => ({ default: () => ({ child: () => h.log }) }));
vi.mock('@/lib/api.mjs', () => ({ DaysideMediaPath: (p) => p, DaysideImagePath: (p) => p }));
vi.mock('@/hooks/useWebSocket.js', () => ({
  useWebSocketSubscription: (filter, callback) => { h.ws.set(String(filter), callback); },
}));
vi.mock('../../identity/useIdentity.js', () => ({ useIdentity: () => ({ get activeLock() { return h.activeLock; } }) }));
vi.mock('../../player/useFitnessModule.js', () => {
  const useFitnessModule = () => ({ registerLifecycle: (callbacks) => { h.lifecycle = callbacks; } });
  return { default: useFitnessModule, useFitnessModule };
});
vi.mock('../../lib/useGamepadKeys.js', () => ({ useGamepadKeys: () => {} }));

import ReflexBall from './ReflexBall.jsx';
import { manifest } from './index.jsx';

const T0 = Date.parse('2026-12-17T18:00:00.000Z');
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
let posted;
let board;

function makeCtx(over = {}) {
  const riders = {};
  return {
    fitnessConfiguration: { fitness: { reflex_ball: { summary_ms: 4000 } } },
    equipment: [{ id: 'punching_ball', type: 'punching_ball', name: 'Punching Ball' }, { id: 'bike', cadence: 7 }],
    users: [{ id: 'player-a', name: 'Player A' }, { id: 'player-b', name: 'Player B' }, { id: 'parent-a', name: 'Parent A' }],
    participantRoster: [{ id: 'player-a', name: 'Player A', heartRate: 120 }],
    fitnessSessionInstance: { sessionId: 'fs-test', setEquipmentUser: vi.fn((id, user) => { riders[id] = user; }), getEquipmentRider: (id) => riders[id] || null },
    setGovernanceSuspended: vi.fn(),
    ...over,
  };
}

const logged = (name, method = 'info') => h.log[method].mock.calls.filter(([event]) => event === name).map(([, data]) => data);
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
  Object.values(h.log).forEach((fn) => fn.mockClear());
  h.ctx = makeCtx();
  posted = [];
  board = { best: { run_id: 'old', user_id: 'player-a', streak: 3 }, todayBest: null, today: [{ run_id: 'r9', user_id: 'player-b', streak: 7 }] };
  global.fetch = vi.fn(async (url, options) => {
    const path = String(url);
    if (path.includes('/reflex-ball/board')) return json(board);
    if (path.includes('/reflex-ball/runs') && options?.method === 'POST') { posted.push(JSON.parse(options.body).record); return json({ created: true }, 201); }
    return json({}, 404);
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Reflex Ball', () => {
  it('is a fullscreen fitness game', () => {
    expect(manifest).toMatchObject({ id: 'reflex_ball', name: 'Reflex Ball', category: 'games', fullscreen: true });
  });

  it('starts on the picker: the workout\'s people, Guest and Someone else; a pick goes to Ready with the board', async () => {
    render(<ReflexBall onClose={() => {}} />);
    expect(screenOf()).toBe('who');
    expect(screen.getByText('Who’s punching?')).toBeTruthy();
    expect(screen.getByTestId('reflex-ball-guest')).toBeTruthy();
    await tap('invaders-person-player-a');
    await flush();
    expect(screenOf()).toBe('ready');
    expect(logged('fitness.reflex_ball.player.selected')[0]).toMatchObject({ playerId: 'player-a', by: 'picker', guest: false });
    expect(h.ctx.fitnessSessionInstance.setEquipmentUser).toHaveBeenCalledWith('punching_ball', 'player-a');
    expect(String(global.fetch.mock.calls.find(([u]) => String(u).includes('/board'))[0])).toMatch(/userId=player-a&since=/);
    expect(screen.getByTestId('reflex-ball-best').textContent).toContain('3');
    expect(screen.getByTestId('reflex-ball-today').textContent).toContain('Player B');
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

  it('the first punch starts a run; punches within the window extend it; the clock ends it; the run is saved with every punch', async () => {
    render(<ReflexBall />);
    await tap('invaders-person-player-a');
    await flush();
    await punch(524, 0);
    expect(screenOf()).toBe('playing');
    await punch(352, 450);
    await punch(279, 200); // under the floor: not a punch
    await punch(603, 200);
    await punch(327, 140);
    expect(screen.getByTestId('reflex-ball-count').textContent).toBe('4');
    expect(screen.getByTestId('reflex-ball-force').textContent).toContain('327');
    await wait(1300);
    await flush();
    expect(screenOf()).toBe('over');
    expect(screen.getByTestId('reflex-ball-over-streak').textContent).toContain('4');
    expect(screen.getByTestId('reflex-ball-over-peak').textContent).toContain('603');
    expect(screen.getByText('New best!')).toBeTruthy();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ schema: 'reflex-ball-run/v1', rider: { user_id: 'player-a', selected_by: 'picker' }, run: { streak: 4, end_reason: 'fumble', equipment_id: 'punching_ball', fitness_session_id: 'fs-test' } });
    expect(posted[0].run.punches.rows.map((row) => row[2])).toEqual([524, 352, 603, 327]);
    expect(posted[0].run.hr.rows[0][1]).toBe(120);
    expect(logged('fitness.reflex_ball.run.ended')[0]).toMatchObject({ playerId: 'player-a', streak: 4, reason: 'fumble', newBest: true, previousBest: 3, verdict: { status: 'counted', judged: false } });
    expect(logged('fitness.reflex_ball.best.beaten')[0]).toMatchObject({ playerId: 'player-a', streak: 4, previous: 3 });
    // Then back to Ready on its own, the meter full and calm again.
    await wait(4100);
    expect(screenOf()).toBe('ready');
    expect(screen.getByTestId('reflex-ball-gap').getAttribute('data-tone')).toBe('ok');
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
    await tap('invaders-person-player-a');
    await flush();
    for (let i = 0; i < 5; i += 1) await punch(500, i ? 300 : 0);
    await wait(1300);
    await flush();
    expect(screenOf()).toBe('over');
    expect(screen.getByTestId('reflex-ball-unverified')).toBeTruthy();
    expect(screen.queryByText('New best!')).toBeNull();
    expect(screen.getByTestId('reflex-ball-over-best').textContent).toContain('3');
  });

  it('a punch after the run-over guard starts the next run straight away', async () => {
    render(<ReflexBall />);
    await tap('invaders-person-player-a');
    await flush();
    await punch(524, 0);
    await wait(1300);
    expect(screenOf()).toBe('over');
    await punch(500, 200); // the trailing swing: ignored
    expect(screenOf()).toBe('over');
    await punch(500, 1200);
    expect(screenOf()).toBe('playing');
  });

  it('guest runs show on screen but are never saved', async () => {
    render(<ReflexBall />);
    await tap('reflex-ball-guest');
    await flush();
    expect(logged('fitness.reflex_ball.player.selected')[0]).toMatchObject({ by: 'guest', guest: true, playerId: null });
    expect(h.ctx.fitnessSessionInstance.setEquipmentUser).toHaveBeenCalledWith('punching_ball', null);
    await punch(524, 0);
    await punch(500, 300);
    await wait(1300);
    await flush();
    expect(screenOf()).toBe('over');
    expect(screen.getByText('Guest run: not saved')).toBeTruthy();
    expect(posted).toEqual([]);
    await wait(4100);
    expect(screen.getByTestId('reflex-ball-best').textContent).toContain('2');
  });

  it('the ball dropping its link mid-run ends it as interrupted, not a fumble', async () => {
    render(<ReflexBall />);
    await tap('invaders-person-player-a');
    await flush();
    await punch(524, 0);
    await punch(500, 300);
    await link('disconnected');
    await flush();
    expect(screenOf()).toBe('over');
    expect(screen.getByText('Run interrupted')).toBeTruthy();
    expect(posted[0].run).toMatchObject({ end_reason: 'interrupted', end_detail: 'disconnected' });
  });

  it('a counter skip of 1 counts the missed punch when the time fits', async () => {
    render(<ReflexBall />);
    await tap('invaders-person-player-a');
    await flush();
    await punch(524, 0);
    await punch(500, 900, { unseen: 1 });
    expect(screen.getByTestId('reflex-ball-count').textContent).toBe('3');
  });

  it('exit mid-run saves the run as stopped and closes', async () => {
    const onClose = vi.fn();
    render(<ReflexBall onClose={onClose} />);
    await tap('invaders-person-player-a');
    await flush();
    await punch(524, 0);
    await tap('reflex-ball-exit');
    await flush();
    expect(onClose).toHaveBeenCalled();
    expect(posted[0].run).toMatchObject({ end_reason: 'stopped', end_detail: 'exit' });
  });
});
