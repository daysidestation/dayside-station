import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, cleanup } from '@testing-library/react';

const api = vi.fn();
const info = vi.hoisted(() => vi.fn());
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: (...a) => api(...a), DaysideMediaPath: (p) => p }));
vi.mock('../../../../../frontend/src/lib/logging/Logger.js', () => ({ default: () => ({ child: () => ({ info, debug() {}, warn() {}, error() {} }) }) }));
vi.mock('../../../../../frontend/src/services/WebSocketService.js', () => ({ wsService: { subscribe: vi.fn(() => () => {}) } }));
vi.mock('../core/saveClient.js', () => ({ createSaveClient: () => ({ journal: {} }) }));

const sendKeptSaves = vi.hoisted(() => vi.fn());
vi.mock('../core/keptSaves.js', () => ({ sendKeptSaves }));

const save = vi.hoisted(() => ({ guard: null, props: null, mounts: 0 }));
vi.mock('../EmulatorConsole.jsx', async () => {
  const { useEffect } = await import('react');
  return { EmulatorConsole: (props) => {
    save.props = props;
    useEffect(() => { save.mounts += 1; props.onExitGuardReady(() => save.guard()); return () => props.onExitGuardReady(null); }, []);
    return <div data-testid="console" data-game={props.game.id} data-user={props.persistence?.userId || ''} />;
  } };
});

import { createScope } from '../../../../../__capabilities/screen-host/portable/runtime/scope.mjs';
import { Presentation } from '../../../../../__capabilities/screen-host/browser/runtime.mjs';
import { wsService } from '../../../../../frontend/src/services/WebSocketService.js';
import { ScreenGame, MESSAGE_MS } from './ScreenGame.jsx';
import { runActivityControl } from '../../../../../__capabilities/screen-host/browser/activity.mjs';
import { entries } from '../../../../../frontend/src/lib/deviceActivity/useDeviceActivity.js';
import { controlsOf } from '../../../../../shared/contracts/device-activity/contexts.mjs';
import { validate } from '../../../../../shared/contracts/device-activity/registry.mjs';

const sent = { sendId: 'send-1', system: 'gb', gameId: 'sample-game', player: 'child-a', startedBy: 'adult-a', start: 'resume' };
const library = (viewer = {}, game = {}) => ({
  systems: { gb: { core: 'gb' } }, consoles: [{ system: 'gb', label: 'Game Boy' }], input: {}, settings: {},
  games: [
    { id: 'other-game', system: 'gb', title: 'Other Game', catalogId: 'gb/other-game-usa', saveMode: 'battery', savesHere: true },
    { id: 'sample-game', system: 'gb', title: 'Sample Game', catalogId: 'gb/sample-game-usa', saveMode: 'battery', savesHere: true, ...game },
  ],
  viewer: { userId: null, screen: 'office-tv', admitted: true, sent, ...viewer },
});

function open(answer = library(), game = 'gb/sample-game-usa', start = { allowed: true }) {
  api.mockImplementation((path) => Promise.resolve(path === 'api/v1/emulator/library' ? answer : path.endsWith('/start') ? start : {}));
  if (answer instanceof Error) api.mockRejectedValue(answer);
  const closed = vi.fn();
  const scope = createScope(closed);
  const view = render(<Presentation scope={scope} needs={{ requires: [], optional: [] }} bindings={{}} mode="remote"><ScreenGame game={game} /></Presentation>);
  return { ...view, scope, closed };
}

beforeEach(() => { api.mockReset(); info.mockClear(); sendKeptSaves.mockReset(); save.guard = async () => ({ status: 'ok' }); save.props = null; save.mounts = 0; window.__DAYSIDE_DEVICE_ID = 'office-tv'; });
afterEach(() => { cleanup(); vi.useRealTimers(); delete window.__DAYSIDE_DEVICE_ID; });

const shown = () => [...entries.values()].map(({ value }) => value).filter(({ schema }) => schema === 'game.session');

describe('ScreenGame', () => {
  it('starts an unsaved send without asking the person at the screen to press Play again', async () => {
    open(library({}, { savesHere: false }));
    await screen.findByTestId('console');
    expect(save.props.confirmUnsaved).toBe(false);
    expect(await screen.findByText(/Progress won’t be saved/)).toBeTruthy();
  });

  it('shows what is played, by whom, and how long, counting only while it is played', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    open(); await screen.findByTestId('console');
    await waitFor(() => expect(shown()).toHaveLength(1));
    const now = () => { const entry = shown()[0]; const { sample, ...rest } = entry; const at = { ...rest, ...sample(1000) }; expect(validate(at)).toBe(true); return at; };
    expect(now()).toMatchObject({ label: 'Sample Game', focused: true,
      payload: { gameId: 'arcade:gb/sample-game-usa', title: 'Sample Game', phase: 'paused', systemId: 'gb', systemLabel: 'Game Boy' },
      audience: { activity: 'game', people: [{ id: 'child-a', role: 'player' }] } });
    await act(async () => { save.props.onArcadeGameSessionStateChange('playing'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(now().progress[0]).toMatchObject({ key: 'played', sampledAt: 1000, advancing: true, rate: 1 });
    await act(async () => { save.props.onArcadeGameSessionStateChange('paused'); });
    const played = now().progress[0].current;
    expect(played).toBeGreaterThanOrEqual(30); expect(played).toBeLessThan(40);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(now()).toMatchObject({ payload: { phase: 'paused' }, progress: [{ current: played, advancing: false }] });
  });

  it('opens the game the address names by its catalogue id, for the player it was sent for, and never shows a grid', async () => {
    open();
    const game = await screen.findByTestId('console');
    expect(game.dataset).toMatchObject({ game: 'sample-game', user: 'child-a' });
    expect(save.props.persistence.checkpoint.sendId).toBe('send-1');
    await waitFor(() => expect(save.mounts).toBe(1));
    expect(screen.queryByText('Other Game')).toBeNull();
    expect(api.mock.calls.filter(([path]) => path === 'api/v1/emulator/library')).toHaveLength(1);
  });

  it('holds the place of the cover and the title until the library is read', async () => {
    let answer;
    const { container } = open(new Promise((resolve) => { answer = resolve; }));
    expect(container.querySelector('.screen-game__opening[aria-hidden] .screen-game__cover')).not.toBeNull();
    expect(screen.queryByText(/Loading/)).toBeNull();
    await act(async () => { answer(library()); });
    expect(await screen.findByTestId('console')).toBeTruthy();
    expect(container.querySelector('.screen-game__cover')).toBeNull();
  });

  it('plays as nobody when another game was the last one sent here', async () => {
    open(library({ sent: { ...sent, gameId: 'other-game' } }));
    expect((await screen.findByTestId('console')).dataset.user).toBe('');
  });

  it.each([
    ['a game that is not here', library(), 'gb/no-such-game', /not on this server/],
    ['a screen the server does not know', library({ admitted: false, sent: null }), 'gb/sample-game-usa', /not allowed to open this game/],
    ['a game that belongs to someone else', library({}, { saveOwner: 'child-b' }), 'gb/sample-game-usa', /belongs to one person/],
    ['a server that does not answer', new Error('down'), 'gb/sample-game-usa', /could not be read/],
  ])('says so and closes for %s', async (_what, answer, game, words) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { closed } = open(answer, game);
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByTestId('console')).toBeNull();
    expect(screen.queryByText('Other Game')).toBeNull();
    expect(closed).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(MESSAGE_MS); });
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a game that is not here', library(), 'gb/no-such-game', 'NO_COPY'],
    ['a screen the server does not know', library({ admitted: false, sent: null }), 'gb/sample-game-usa', 'ROM_REFUSED'],
  ])('reports %s once, under the id it was sent by', async (_what, answer, game, code) => {
    open(answer, game);
    await screen.findByRole('alert');
    const reports = () => api.mock.calls.filter(([path]) => path.endsWith('/observations')).map(([, body]) => body);
    await waitFor(() => expect(reports()).toHaveLength(1));
    expect(reports()[0]).toMatchObject({ deviceId: 'office-tv', observation: { loaded: false, failure: { code }, content: { contentId: `arcade:${game}` } } });
  });

  it('says when games open again, closes, and reports no failed start, outside the play hours', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { closed } = open(library({ sent: null }), 'gb/sample-game-usa', { allowed: false, code: 'OUTSIDE_SCHEDULE', opensAgain: 'today at 3:00 PM' });
    expect((await screen.findByRole('alert')).textContent).toContain('They open again today at 3:00 PM.');
    expect(screen.queryByTestId('console')).toBeNull();
    expect(api.mock.calls.some(([path]) => path.endsWith('/observations'))).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(MESSAGE_MS); });
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('opens a game that belongs to the player it was sent for', async () => {
    open(library({}, { saveOwner: 'Child-A' }));
    expect((await screen.findByTestId('console')).dataset.user.toLowerCase()).toBe('child-a');
  });

  it('closes only after the last save is answered', async () => {
    let answer; save.guard = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    const { scope, closed } = open(); await screen.findByTestId('console');
    const closing = scope.close();
    await act(async () => {});
    expect(save.guard).toHaveBeenCalledTimes(1);
    expect(closed).not.toHaveBeenCalled();
    answer({ status: 'ok' });
    expect(await closing).toBe('closed');
  });

  it('stays when the save is refused, and may be closed once it works', async () => {
    save.guard = async () => ({ status: 'error' });
    const { scope, closed } = open(); await screen.findByTestId('console');
    expect(await scope.close()).toBe('blocked');
    expect(closed).not.toHaveBeenCalled();
    expect(screen.getByTestId('console')).toBeTruthy();
    save.guard = async () => ({ status: 'deferred' });
    expect(await scope.close()).toBe('closed');
  });

  it('closes after Exit game, showing nothing of the arcade on the way', async () => {
    const { closed, container } = open(); await screen.findByTestId('console');
    await act(async () => { await save.props.onExit(); });
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('console')).toBeNull();
    expect(container.textContent).toBe('');
    expect(save.mounts).toBe(1);
  });

  describe('the end of the send', () => {
    const reports = () => api.mock.calls.filter(([path]) => path.endsWith('/observations')).map(([, body]) => body.observation);
    const closes = () => reports().flatMap((seen) => (seen.closed ? [seen.closed] : []));
    // A host takes the page away once the scope is closed.
    const hosted = async (...args) => {
      const view = open(...args);
      view.closed.mockImplementation(() => view.unmount());
      await screen.findByTestId('console');
      await waitFor(() => expect(shown()).toHaveLength(1));
      return view;
    };

    it('Exit game in the menu: closed by the player, and nothing is left open', async () => {
      await hosted();
      await act(async () => { await save.props.onExit(); });
      await waitFor(() => expect(closes()).toEqual([{ sendId: 'send-1', why: 'player' }]));
      expect(reports().at(-1)).toMatchObject({ loaded: false });
    });

    it('Back, or another item: closed on the screen, after the save', async () => {
      let answer; save.guard = () => new Promise((resolve) => { answer = resolve; });
      const { scope } = await hosted();
      let closing;
      await act(async () => { closing = scope.close(); });
      expect(closes()).toEqual([]);
      await act(async () => { answer({ status: 'ok' }); await closing; });
      await waitFor(() => expect(closes()).toEqual([{ sendId: 'send-1', why: 'screen' }]));
    });

    it('Save and stop on a remote: asks first, answers after the save, and is closed by the sender', async () => {
      let answer; save.guard = () => new Promise((resolve) => { answer = resolve; });
      const { closed } = await hosted();
      const [entry] = shown();
      expect(controlsOf(entry)).toEqual([{ id: 'save-and-stop', label: 'Save and stop', confirm: true, saves: true }]);
      let result = null;
      await act(async () => { void runActivityControl({ activityId: entry.id, action: 'save-and-stop' }).then((r) => { result = r; }); });
      expect([result, closed.mock.calls.length]).toEqual([null, 0]);
      await act(async () => { answer({ status: 'ok' }); });
      await waitFor(() => expect(result).toEqual({ ok: true }));
      expect(sendKeptSaves).not.toHaveBeenCalled();
      expect(shown()).toEqual([]);
      await waitFor(() => expect(closes()).toEqual([{ sendId: 'send-1', why: 'sender' }]));
    });

    it.each([
      ['the server is down or slow', 'ECHECKPOINTSLOW', 'The save is still on that screen. It goes to the server later, by itself.'],
      ['its send has ended', 'game_not_sent', 'The save is still on that screen. Send the game there again to save it on the server.'],
    ])('Save and stop says where the save is when %s, and it is sent later', async (_what, code, note) => {
      save.guard = async () => ({ status: 'deferred', code });
      const { closed } = await hosted();
      let result;
      await act(async () => { result = await runActivityControl({ activityId: shown()[0].id, action: 'save-and-stop' }); });
      expect(result).toEqual({ ok: true, note });
      expect(closed).toHaveBeenCalledTimes(1);
      expect(sendKeptSaves).toHaveBeenCalledTimes(1);
    });

    it('a save kept here is sent later after any other close too', async () => {
      save.guard = async () => ({ status: 'deferred', code: 'ECHECKPOINTUNAVAILABLE' });
      const { scope } = await hosted();
      await act(async () => { await scope.close(); });
      expect(sendKeptSaves).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a console whose games cannot be saved', library({}, { savesHere: false })],
      ['a game that keeps nothing', library({}, { saveMode: 'none', savesHere: false })],
      ['a game nobody plays by name', library({ sent: { ...sent, player: null } })],
    ])('says Stop, and what is lost, for %s', async (_what, answer) => {
      const { closed } = await hosted(answer);
      const [entry] = shown();
      expect(controlsOf(entry)).toEqual([{ id: 'stop', label: 'Stop', confirm: true, warning: 'This game does not keep progress.' }]);
      let result;
      await act(async () => { result = await runActivityControl({ activityId: entry.id, action: 'stop' }); });
      expect(result).toEqual({ ok: true });
      expect(closed).toHaveBeenCalledTimes(1);
    });

    it('Save and stop says so when the save is refused, and the game stays', async () => {
      save.guard = async () => ({ status: 'error' });
      const { scope, closed } = await hosted();
      let result;
      await act(async () => { result = await runActivityControl({ activityId: shown()[0].id, action: 'save-and-stop' }); });
      expect(result).toMatchObject({ ok: false, code: 'SAVE_FAILED' });
      expect(closed).not.toHaveBeenCalled();
      save.guard = async () => ({ status: 'ok' });
      await act(async () => { await scope.close(); });
      await waitFor(() => expect(closes()).toEqual([{ sendId: 'send-1', why: 'screen' }]));
    });

    it('time up: the game saves and closes by itself', async () => {
      const { closed } = await hosted();
      const [, hear] = wsService.subscribe.mock.calls.at(-1);
      await act(async () => { hear({ event: 'arcade.session.progress', sessionId: 's1', state: 'playing', playedMs: 9, remainingMs: 0 }); });
      await waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(closes()).toEqual([{ sendId: 'send-1', why: 'time-up' }]));
    });

    it('a save that is refused keeps the send, also when the time is up', async () => {
      save.guard = async () => ({ status: 'error' });
      const { scope, closed } = await hosted();
      const [, hear] = wsService.subscribe.mock.calls.at(-1);
      await act(async () => { hear({ event: 'arcade.session.progress', sessionId: 's1', state: 'playing', playedMs: 9, remainingMs: 0 }); });
      expect(closed).not.toHaveBeenCalled();
      save.guard = async () => ({ status: 'ok' });
      await act(async () => { await scope.close(); });
      await waitFor(() => expect(closes()).toEqual([{ sendId: 'send-1', why: 'screen' }]));
    });

    it('a page that goes away without closing, as at a reload, says nothing of it', async () => {
      const { unmount } = await hosted();
      unmount();
      await waitFor(() => expect(reports().at(-1)).toMatchObject({ loaded: false }));
      expect(closes()).toEqual([]);
    });

    it('a game nobody sent has no send to close', async () => {
      const { scope } = await hosted(library({ sent: null }));
      await act(async () => { await scope.close(); });
      await waitFor(() => expect(reports().at(-1)).toMatchObject({ loaded: false }));
      expect(closes()).toEqual([]);
    });
  });
});

it('holds the opening shape for the automatic start check and retries transport errors', async () => {
  const held = Promise.withResolvers();
  const view = open(library(), undefined, held.promise);
  await waitFor(() => expect(api.mock.calls.some(([path]) => path.endsWith('/start'))).toBe(true));
  expect(view.container.querySelector('.ds-slot--loading .screen-game__cover')).toBeTruthy();
  await act(async () => { held.reject(new Error('offline')); });
  api.mockImplementation(async path => path.endsWith('/library') ? library() : { allowed: true });
  await act(async () => screen.getByText('Retry').click());
  expect(await screen.findByTestId('console')).toBeTruthy();
  expect(info.mock.calls.filter(([e]) => e === 'ui.loading.complete')
    .map(([, d]) => [d.regionId, d.outcome])).toEqual([
    ['library', 'loaded'], ['start', 'failed'], ['library', 'loaded'], ['start', 'loaded'],
  ]);
});

it('rechecks a changed sent player while the first anonymous screen permission is pending', async () => {
  const intervals = vi.spyOn(globalThis, 'setInterval');
  try {
    const first = Promise.withResolvers(), second = Promise.withResolvers();
    open(library(), undefined, first.promise);
    await act(async () => {});
    const [refresh] = intervals.mock.calls.find(([, ms]) => ms === 21600000);
    api.mockImplementation(async path => {
      if (path.endsWith('/library')) return library({ sent: { ...sent, player: 'child-b' } });
      if (path.endsWith('/start')) return second.promise;
      return {};
    });
    await act(async () => refresh());
    await act(async () => { first.resolve({ allowed: true }); });
    expect(screen.queryByTestId('console')).toBeNull();
    expect(api.mock.calls.filter(([path]) => path.endsWith('/start'))).toHaveLength(2);
    await act(async () => { second.resolve({ allowed: true }); });
    expect(screen.getByTestId('console').dataset.user).toBe('child-b');
    expect(info.mock.calls.filter(([event, data]) => event === 'ui.loading.complete' && data.regionId === 'start')
      .map(([, data]) => data.outcome)).toEqual(['cancelled', 'loaded']);
  } finally { intervals.mockRestore(); }
});
