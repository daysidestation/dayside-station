import React from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildOf, createRefresher, readLiveBuild, SPREAD_MS } from './refreshWhenIdle.js';
import { noteCommand } from './lastCommand.js';
import { QUIET_MS, screenInUse } from './screenInUse.js';

const status = vi.hoisted(() => ({ listeners: new Set(), held: false }));
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => ({ wsService: {
  get autoReloadSuppressed() { return status.held; },
  onStatusChange: listener => { status.listeners.add(listener); return () => status.listeners.delete(listener); },
} }));
const guardedReload = vi.hoisted(() => vi.fn());
vi.mock('../../../../frontend/src/lib/reloadGuard.js', () => ({ guardedReload }));
const { ScreenRefresh } = await import('./ScreenRefresh.jsx');

const page = build => `<head><meta name="dayside-build" content="${build}" /></head>`;

describe('the live build', () => {
  it('is read from the station’s page', async () => {
    expect(buildOf(page('my549wbm'))).toBe('my549wbm');
    expect(buildOf('<html>restarting</html>')).toBeNull();
    expect(await readLiveBuild(async () => ({ ok: true, text: async () => page('new') }))).toBe('new');
    expect(await readLiveBuild(async () => ({ ok: false, text: async () => page('new') }))).toBeNull();
    expect(await readLiveBuild(async () => { throw new TypeError('no line'); })).toBeNull();
  });
});

describe('createRefresher', () => {
  let live, reason, time, kept, reload, log, storage;
  const make = (over = {}) => createRefresher({ running: 'old', readLive: async () => live, inUse: () => reason,
    reload, log, storage, now: () => time, random: () => 0.5, ...over });
  beforeEach(() => {
    live = 'new'; reason = null; time = 0; kept = new Map(); reload = vi.fn();
    log = { info: vi.fn() };
    storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
  });
  const said = event => log.info.mock.calls.filter(([name]) => name === event).map(([, data]) => data);

  it('does nothing on the live build', async () => {
    live = 'old';
    const refresher = make();
    await refresher.look();
    expect(refresher.isWaiting()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
  it('waits its own time, then reloads once and says so', async () => {
    const refresher = make();
    await refresher.look();
    expect(reload).not.toHaveBeenCalled();
    time = SPREAD_MS / 2;
    await refresher.look(); await refresher.look();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(said('screen.refresh.reloading')).toEqual([{ running: 'old', live: 'new' }]);
  });
  it('waits while the screen is in use, and logs each reason once', async () => {
    const refresher = make();
    reason = 'player'; time = SPREAD_MS;
    await refresher.look(); await refresher.look();
    reason = 'touched'; time += SPREAD_MS;
    await refresher.look();
    expect(reload).not.toHaveBeenCalled();
    expect(said('screen.refresh.waiting').map(({ reason: why }) => why)).toEqual(['player', 'touched']);
    reason = null;
    await refresher.look();
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it('does not try a build twice: a page that came back old waits for the next deploy', async () => {
    kept.set('dayside.refresh.tried', 'new');
    const refresher = make({ random: () => 0 });
    await refresher.look();
    expect(reload).not.toHaveBeenCalled();
    expect(said('screen.refresh.still-old')).toHaveLength(1);
    live = 'newer';
    await refresher.look();
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it('never reloads when the station cannot say, or the tab cannot remember having tried', async () => {
    live = null;
    await make({ random: () => 0 }).look();
    live = 'new';
    await make({ random: () => 0, storage: { getItem: () => null, setItem() {} } }).look();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('screenInUse', () => {
  const at = (over = {}) => screenInUse({ now: QUIET_MS, lastTouch: 0, activities: [], players: [], held: false, ...over });
  it('is null on a screen at rest', () => {
    expect(at()).toBeNull();
    expect(at({ activities: [{ schema: 'app.running', payload: { appId: 'screen' } }, { schema: 'art.display' },
      { schema: 'navigation.browse' }, { schema: 'supervision.session' }] })).toBeNull();
    expect(at({ home: 'piano', activities: [{ schema: 'app.running', payload: { appId: 'piano', mode: 'menu' } }] })).toBeNull();
  });
  it.each(['call.session', 'reading.session', 'game.session', 'piano.practice', 'piano.studio', 'fitness.workout',
    'learning.session', 'media.slideshow', 'camera.live', 'agenda.session', 'something.new'])('counts %s', schema => {
    expect(at({ activities: [{ schema, payload: {} }] })).toBe(schema);
  });
  it('counts a shared computer screen, and any other app', () => {
    expect(at({ activities: [{ schema: 'app.running', payload: { appId: 'screen-view' } }] })).toBe('app:screen-view');
  });
  it('counts a player that is only paused, a held page, a recent touch and the page’s own reason', () => {
    expect(at({ players: [{}] })).toBe('player');
    expect(at({ held: true })).toBe('held');
    expect(at({ lastTouch: 1 })).toBe('touched');
    expect(at({ busy: 'open' })).toBe('open');
  });
  it('does not count a player that was stopped and stays up, black and empty', () => {
    const player = (item, state) => ({ player: { getState: () => state }, queueController: { getCurrentItem: () => item } });
    const stopped = player(null, 'ready');
    expect(at({ players: [stopped], busy: 'open' })).toBeNull();
    expect(at({ players: [stopped], busy: 'open', lastTouch: 1 })).toBe('touched');
    expect(at({ players: [stopped], busy: 'workout' })).toBe('workout');
    expect(at({ players: [stopped], busy: 'open', activities: [{ schema: 'piano.studio', payload: {} }] })).toBe('piano.studio');
    expect(at({ players: [stopped, player({ contentId: 'x:1' }, 'paused')], busy: 'open' })).toBe('open');
    expect(at({ players: [player(null, 'loading')] })).toBe('player');
  });
});

describe('ScreenRefresh', () => {
  const line = connected => act(async () => { for (const tell of status.listeners) tell({ connected }); });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => page('new') })));
    sessionStorage.clear(); guardedReload.mockClear(); status.held = false; noteCommand(0);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const deploy = async () => { await line(true); await line(false); await line(true); };

  it('is off unless told', async () => {
    render(<ScreenRefresh running="old" />);
    await deploy();
    await act(() => vi.advanceTimersByTimeAsync(3 * QUIET_MS));
    expect(fetch).not.toHaveBeenCalled();
    expect(guardedReload).not.toHaveBeenCalled();
  });
  it('asks when the line comes back, and reloads after the screen has been left alone', async () => {
    render(<ScreenRefresh enabled running="old" />);
    await deploy();
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(QUIET_MS - 60_000));
    window.dispatchEvent(new Event('pointerdown'));
    await act(() => vi.advanceTimersByTimeAsync(QUIET_MS - 60_000));
    expect(guardedReload).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(90_000));
    expect(guardedReload).toHaveBeenCalledTimes(1);
  });
  it('does not reload under what a phone has just asked this screen to open', async () => {
    render(<ScreenRefresh enabled running="old" />);
    await deploy();
    await act(() => vi.advanceTimersByTimeAsync(QUIET_MS - 5_000));
    noteCommand();
    await act(() => vi.advanceTimersByTimeAsync(QUIET_MS - 60_000));
    expect(guardedReload).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(90_000));
    expect(guardedReload).toHaveBeenCalledTimes(1);
  });
  it('does not take a pointer that stays where it is for somebody', async () => {
    render(<ScreenRefresh enabled running="old" />);
    await deploy();
    // Browsers send these when windows or the page's own parts move under the pointer.
    const move = (screenX, screenY) => window.dispatchEvent(Object.assign(new Event('pointermove'), { screenX, screenY }));
    for (let i = 0; i < 6; i++) { move(10, 10); await act(() => vi.advanceTimersByTimeAsync(QUIET_MS / 5)); }
    expect(guardedReload).toHaveBeenCalledTimes(1);
  });
  it('takes a moving pointer for somebody', async () => {
    render(<ScreenRefresh enabled running="old" />);
    await deploy();
    for (let i = 0; i < 6; i++) { window.dispatchEvent(Object.assign(new Event('pointermove'), { screenX: i, screenY: 10 })); await act(() => vi.advanceTimersByTimeAsync(QUIET_MS / 5)); }
    expect(guardedReload).not.toHaveBeenCalled();
  });
  it('leaves a busy page alone, and one that was closed', async () => {
    const { unmount } = render(<ScreenRefresh enabled running="old" busy="workout" />);
    await deploy();
    await act(() => vi.advanceTimersByTimeAsync(3 * QUIET_MS));
    expect(guardedReload).not.toHaveBeenCalled();
    unmount();
    expect(status.listeners.size).toBe(0);
  });
});
