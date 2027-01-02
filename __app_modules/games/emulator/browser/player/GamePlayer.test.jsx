import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, cleanup, screen, waitFor, fireEvent, act } from '@testing-library/react';

const api = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...a) => api(...a), DaysideMediaPath: (p) => p }));
vi.mock("../../../../../frontend/src/lib/logging/Logger.js", () => ({ default: () => ({ child: () => ({ info(){}, debug(){}, warn(){}, error(){} }) }) }));
vi.mock("../../../../../frontend/src/services/WebSocketService.js", () => ({ wsService: { subscribe: vi.fn(() => () => {}) } }));
const devHost = { value: false };
vi.mock('@/lib/kioskEnv.js', () => ({ isKioskEnv: () => false, isLocalDevHost: () => devHost.value }));
vi.mock("../core/saveClient.js", () => ({ createSaveClient: () => ({ loadResume: vi.fn(), persistResume: vi.fn(), clearResume: vi.fn() }) }));

const consoleProps = vi.hoisted(() => ({ last: null }));
vi.mock("../EmulatorConsole.jsx", () => ({
  EmulatorConsole: (props) => {
    consoleProps.last = props;
    return (
      <>
        <div
          data-testid="console"
          data-game={props.game?.id}
          data-persist={props.persistence?.persist ? '1' : '0'}
          data-user={props.persistence?.userId || ''}
          data-gate={props.governanceGate?.mode}
          data-effects={props.createEffects ? '1' : '0'}
          data-bt={props.bluetooth ? props.bluetooth.name : ''}
        />
        {props.menuSection && <div data-testid="menu">{props.menuSection({ closeMenu: () => {} })}</div>}
      </>
    );
  },
}));

import GamePlayer from "./GamePlayer.jsx";
import { describePads, standardPad } from "../../../../../frontend/src/lib/input/standardPads.js";

function library(saveMode, extra = {}) {
  return {
    systems: { gb: { core: 'gb' } },
    consoles: [{ system: 'gb', label: 'Game Boy' }],
    games: [{ id: 'example-quest', system: 'gb', title: 'Example Quest', saveMode, ...extra }],
    input: { keyboard: { up: 'ArrowUp' } },
  };
}

const shell = ({ library: lib, onSelectGame, inputEnabled }) => (
  <div data-testid="shell" data-input={inputEnabled ? '1' : '0'}>
    {lib.games.map((g) => <button key={g.id} onClick={() => onSelectGame(g)}>{g.title}</button>)}
  </div>
);

beforeEach(() => {
  api.mockReset();
  devHost.value = false;
  consoleProps.last = null;
});

describe('GamePlayer with the standalone host', () => {
  it('launches anonymous: no admin gate, no persistence, no effects, open gate, no reporter without a device', async () => {
    api.mockImplementation((path) => (path === 'api/v1/emulator/library' ? Promise.resolve(library('battery')) : Promise.resolve({})));
    render(<GamePlayer host={{ deviceId: null }} renderShell={shell} />);
    fireEvent.click(await screen.findByText('Example Quest'));
    const c = await screen.findByTestId('console');
    expect(c.dataset.persist).toBe('0');
    expect(c.dataset.user).toBe('');
    expect(c.dataset.effects).toBe('0');
    // No meter (no device), so the server-metered gate never hears a budget: free play.
    expect(c.dataset.gate).toBe('server-metered');
    expect(consoleProps.last.governanceGate.isPlayable()).toBe(true);
    // The play hours are asked. No save list fetch (nobody can be verified) and no play observations.
    expect(api.mock.calls.map(([p]) => p)).toEqual(['api/v1/emulator/library', 'api/v1/emulator/games/gb/example-quest/start']);
  });

  it('reports the game as open when the console says so, and tells the host nothing new', async () => {
    api.mockImplementation((path) => (path === 'api/v1/emulator/library' ? Promise.resolve(library('none')) : Promise.resolve({})));
    const onPlayState = vi.fn();
    render(<GamePlayer host={{ deviceId: 'den-tv', onPlayState }} renderShell={shell} />);
    fireEvent.click(await screen.findByText('Example Quest'));
    await screen.findByTestId('console');
    const reports = () => api.mock.calls.filter(([p]) => p.endsWith('/observations')).map(([, body]) => body.observation);
    expect(reports()).toEqual([expect.objectContaining({ state: 'paused', loaded: true, opened: false })]);
    await act(async () => { consoleProps.last.onArcadeGameOpened(); });
    await waitFor(() => expect(reports()).toHaveLength(2));
    expect(reports()[1]).toMatchObject({ state: 'paused', loaded: true, opened: true });
    expect(onPlayState).not.toHaveBeenCalled();
  });

  it('reports a game that did not start by its code, with the game it was', async () => {
    api.mockImplementation((path) => (path === 'api/v1/emulator/library' ? Promise.resolve(library('none')) : Promise.resolve({})));
    render(<GamePlayer host={{ deviceId: 'den-tv' }} renderShell={shell} />);
    fireEvent.click(await screen.findByText('Example Quest'));
    await screen.findByTestId('console');
    const reports = () => api.mock.calls.filter(([p]) => p.endsWith('/observations')).map(([, body]) => body.observation);
    await act(async () => { consoleProps.last.onStartFailed('CORE_FAILED'); });
    await waitFor(() => expect(reports()).toHaveLength(2));
    expect(reports()[1]).toMatchObject({ loaded: false, failure: { code: 'CORE_FAILED' }, content: reports()[0].content });
  });

  it('a library re-read that answers after a launch does not close and reopen the game', async () => {
    const intervals = vi.spyOn(globalThis, 'setInterval');
    let answer;
    let reads = 0;
    api.mockImplementation((path) => {
      if (path !== 'api/v1/emulator/library') return Promise.resolve({});
      reads += 1;
      return reads === 1 ? Promise.resolve(library('none')) : new Promise((resolve) => { answer = resolve; });
    });
    render(<GamePlayer host={{ deviceId: 'den-tv' }} renderShell={shell} />);
    const cover = await screen.findByText('Example Quest');
    intervals.mock.calls.find(([, ms]) => ms === 6 * 60 * 60 * 1000)[0]();
    intervals.mockRestore();
    fireEvent.click(cover);
    await screen.findByTestId('console');
    await act(async () => { answer(library('none')); });
    const reports = api.mock.calls.filter(([p]) => p.endsWith('/observations')).map(([, body]) => body.observation.loaded);
    expect(reports).toEqual([true]);
  });

  it('a signed-in current user boots a save game into their own save', async () => {
    api.mockImplementation((path) => (path === 'api/v1/emulator/library' ? Promise.resolve(library('battery')) : Promise.resolve({})));
    render(<GamePlayer host={{ deviceId: null, identity: { current: () => 'user_5' } }} renderShell={shell} />);
    fireEvent.click(await screen.findByText('Example Quest'));
    const c = await screen.findByTestId('console');
    expect(c.dataset.persist).toBe('1');
    expect(c.dataset.user).toBe('user_5');
  });
});

describe('GamePlayer calls through the host', () => {
  function makeHost(overrides = {}) {
    return {
      deviceId: 'garage-tv',
      identity: {
        current: vi.fn(() => null),
        canVerify: vi.fn(() => true),
        verify: vi.fn(() => Promise.resolve({ matched: true, userId: 'user_5' })),
        cancel: vi.fn(),
        resolvePerson: vi.fn((id) => (id ? { userId: id, name: `Name ${id}` } : null)),
      },
      admission: { admit: vi.fn(() => Promise.resolve({ matched: true })) },
      createGate: vi.fn(() => ({ mode: 'test-gate', isPlayable: () => true, getStatus: () => ({ state: 'playing' }), onChange: () => () => {} })),
      useBluetooth: vi.fn(() => ({ name: 'host-bt' })),
      createEffects: vi.fn(),
      renderPrompt: vi.fn(({ view, onCancel }) => (view === 'admin' || view === 'identify'
        ? <button data-testid="prompt" onClick={onCancel}>{view}</button>
        : null)),
      chrome: { fullscreenClass: vi.fn(() => 'host-fullscreen'), onExit: vi.fn() },
      ...overrides,
    };
  }

  it('admits through the host, builds the gate, grants effects and Bluetooth, uses the host chrome', async () => {
    api.mockImplementation((path) => (path === 'api/v1/emulator/library' ? Promise.resolve(library('none')) : Promise.resolve({})));
    const host = makeHost({ admission: { admit: vi.fn(() => new Promise((resolve) => { setTimeout(() => resolve({ matched: true })); })) } });
    const { baseElement } = render(<GamePlayer host={host} renderShell={shell} />);
    fireEvent.click(await screen.findByText('Example Quest'));
    const c = await screen.findByTestId('console');
    expect(host.admission.admit).toHaveBeenCalledWith(expect.objectContaining({ id: 'example-quest' }), { settings: expect.any(Object) });
    expect(host.createGate).toHaveBeenCalledWith(expect.objectContaining({ id: 'example-quest' }), expect.objectContaining({ userId: null, subscribeBudget: expect.any(Function) }));
    expect(c.dataset.gate).toBe('test-gate');
    expect(c.dataset.effects).toBe('1');
    // The host's factory, called with the console's logger and the host-identified fetch.
    const playLogger = { info() {} };
    consoleProps.last.createEffects({ logger: playLogger });
    expect(host.createEffects).toHaveBeenCalledWith({ logger: playLogger, fetchImpl: expect.any(Function) });
    expect(c.dataset.bt).toBe('host-bt');
    expect(host.useBluetooth).toHaveBeenCalled();
    expect(baseElement.querySelector('.host-fullscreen')).toBeTruthy();
    // The admin prompt was the host's, shown while admission was pending.
    expect(host.renderPrompt.mock.calls.some(([a]) => a.view === 'admin' && a.pendingGame?.id === 'example-quest')).toBe(true);
  });

  // The deep link used to launch straight past the admin gate: an open door
  // to every game from any browser that typed the URL.
  it('a deep link goes through admission like a tap; refused means nothing boots', async () => {
    api.mockImplementation((path) => (path === 'api/v1/emulator/library' ? Promise.resolve(library('none')) : Promise.resolve({})));
    const host = makeHost({ admission: { admit: vi.fn(() => Promise.resolve({ matched: false })) } });
    render(<GamePlayer host={host} renderShell={shell} directLaunch={{ system: 'gb', game: 'example-quest' }} />);
    await waitFor(() => expect(host.admission.admit).toHaveBeenCalledWith(expect.objectContaining({ id: 'example-quest' }), { settings: expect.any(Object) }));
    await screen.findByTestId('shell');
    expect(screen.queryByTestId('console')).toBeNull();
  });

  it('asks the server as the host\'s screen, and hands the signed-in viewer to identity', async () => {
    api.mockImplementation((path) => (path === 'api/v1/emulator/library'
      ? Promise.resolve({ ...library('battery'), viewer: { userId: 'user_5', screen: null, admitted: true } })
      : Promise.resolve({ users: [] })));
    const current = vi.fn(({ viewer } = {}) => viewer?.userId ?? null);
    const host = makeHost({ requestDevice: 'fleet:garage-tv', admission: null, identity: { ...makeHost().identity, current } });
    render(<GamePlayer host={host} renderShell={shell} />);
    fireEvent.click(await screen.findByText('Example Quest'));
    const c = await screen.findByTestId('console');
    expect(api).toHaveBeenCalledWith('api/v1/emulator/library', {}, 'GET', { headers: { 'X-Dayside-Device': 'fleet:garage-tv' } });
    expect(current).toHaveBeenCalledWith({ viewer: { userId: 'user_5', screen: null, admitted: true }, game: expect.objectContaining({ id: 'example-quest' }) });
    expect(c.dataset.user).toBe('user_5');
  });

  it('a page the server does not admit never boots a console, and says why', async () => {
    api.mockImplementation((path) => (path === 'api/v1/emulator/library'
      ? Promise.resolve({ ...library('none'), viewer: { userId: null, screen: null, admitted: false } })
      : Promise.resolve({})));
    const host = makeHost({ admission: null });
    render(<GamePlayer host={host} renderShell={shell} />);
    fireEvent.click(await screen.findByText('Example Quest'));
    expect(await screen.findByRole('status')).toHaveTextContent(/Sign in to play/);
    expect(screen.queryByTestId('console')).toBeNull();
  });

  it('a library that does not load is explained in plain words', async () => {
    api.mockRejectedValue(new Error('HTTP 404 {"error":"nope"}'));
    render(<GamePlayer host={{ deviceId: null }} renderShell={shell} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load games');
    api.mockResolvedValueOnce(library('none'));
    fireEvent.click(screen.getByText('Retry'));
    expect(await screen.findByTestId('shell')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('404');
  });

  it('a refused admission returns to the shell with nothing mounted', async () => {
    api.mockImplementation((path) => (path === 'api/v1/emulator/library' ? Promise.resolve(library('none')) : Promise.resolve({})));
    const host = makeHost({ admission: { admit: vi.fn(() => Promise.resolve({ matched: false })) } });
    render(<GamePlayer host={host} renderShell={shell} />);
    fireEvent.click(await screen.findByText('Example Quest'));
    await waitFor(() => expect(host.admission.admit).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByTestId('console')).toBeNull();
    expect(screen.getByTestId('shell').dataset.input).toBe('1');
  });

  describe('the play hours', () => {
    const answering = (start) => api.mockImplementation((path) => (path === 'api/v1/emulator/library' ? Promise.resolve(library('none'))
      : path.endsWith('/start') ? start() : Promise.resolve({})));
    const closed = () => Promise.resolve({ allowed: false, code: 'OUTSIDE_SCHEDULE', opensAgain: 'tomorrow at 3:00 PM' });

    it('refuse a game before anyone is asked to unlock it, and say when games open again', async () => {
      answering(closed);
      const host = makeHost({ requestDevice: 'fleet:garage-tv' });
      render(<GamePlayer host={host} renderShell={shell} />);
      fireEvent.click(await screen.findByText('Example Quest'));
      expect(await screen.findByRole('status')).toHaveTextContent('Games are closed now. They open again tomorrow at 3:00 PM.');
      expect(api).toHaveBeenCalledWith('api/v1/emulator/games/gb/example-quest/start', {}, 'GET', { headers: { 'X-Dayside-Device': 'fleet:garage-tv' } });
      expect(host.admission.admit).not.toHaveBeenCalled();
      expect(screen.queryByTestId('console')).toBeNull();
    });

    it('go to a host that shows them itself', async () => {
      answering(closed);
      const onStartRefused = vi.fn();
      render(<GamePlayer host={makeHost({ onStartRefused })} renderShell={shell} />);
      fireEvent.click(await screen.findByText('Example Quest'));
      await waitFor(() => expect(onStartRefused).toHaveBeenCalledWith({ title: 'Games are closed now', detail: 'They open again tomorrow at 3:00 PM.' }));
      expect(screen.queryByRole('status')).toBeNull();
    });

    it('are not asked about by the one arcade that checks who is there itself, and by no other host', async () => {
      answering(closed);
      const first = render(<GamePlayer host={makeHost({ playHours: 'fitness-arcade' })} renderShell={shell} />);
      fireEvent.click(await screen.findByText('Example Quest'));
      await screen.findByTestId('console');
      expect(api.mock.calls.some(([path]) => path.endsWith('/start'))).toBe(false);
      first.unmount();
      for (const host of [makeHost({ playHours: 'none' }), makeHost({ playHours: 'fitness-arcade', admission: null })]) {
        const view = render(<GamePlayer host={host} renderShell={shell} />);
        fireEvent.click(await screen.findByText('Example Quest'));
        expect(await screen.findByRole('status')).toHaveTextContent('Games are closed now');
        expect(screen.queryByTestId('console')).toBeNull();
        view.unmount();
      }
    });

    it('that cannot be asked about start nothing', async () => {
      answering(() => Promise.reject(new Error('HTTP 502 <html>')));
      render(<GamePlayer host={makeHost()} renderShell={shell} />);
      fireEvent.click(await screen.findByText('Example Quest'));
      expect(await screen.findByRole('status')).toHaveTextContent('The game did not start. The server did not answer. Try again in a moment.');
      expect(screen.queryByTestId('console')).toBeNull();
    });

    it('never end a game that is running, nor ask again when a saved game is loaded in it', async () => {
      answering(() => Promise.resolve({ allowed: true }));
      api.mockImplementation((path) => (path === 'api/v1/emulator/library' ? Promise.resolve(library('battery')) : path.endsWith('/start') ? Promise.resolve({ allowed: true }) : Promise.resolve({ users: ['user_5'] })));
      render(<GamePlayer host={makeHost()} renderShell={shell} />);
      fireEvent.click(await screen.findByText('Example Quest'));
      await screen.findByTestId('console');
      answering(closed);
      fireEvent.click(await screen.findByText('Name user_5'));
      await waitFor(() => expect(screen.getByTestId('console').dataset.user).toBe('user_5'));
      expect(api.mock.calls.filter(([path]) => path.endsWith('/start'))).toHaveLength(1);
    });
  });

  it('claims through host identity: verify, then persist under the verified user', async () => {
    api.mockImplementation((path) => {
      if (path === 'api/v1/emulator/library') return Promise.resolve(library('battery'));
      if (path.startsWith('api/v1/emulator/saves/')) return Promise.resolve({ users: [] });
      return Promise.resolve({});
    });
    const host = makeHost();
    render(<GamePlayer host={host} renderShell={shell} />);
    fireEvent.click(await screen.findByText('Example Quest'));
    await screen.findByTestId('console');
    await waitFor(() => expect(api).toHaveBeenCalledWith('api/v1/emulator/saves/gb/example-quest', {}, 'GET', expect.anything()));
    fireEvent.click(await screen.findByRole('button', { name: /save as me/i }));
    await waitFor(() => expect(host.identity.verify).toHaveBeenCalledWith('Save my game'));
    await waitFor(() => expect(screen.getByTestId('console').dataset.user).toBe('user_5'));
    expect(screen.getByTestId('console').dataset.persist).toBe('1');
    expect(host.identity.resolvePerson).toHaveBeenCalledWith('user_5', { viewer: null });
  });

  it('cancelling the host prompt asks the host to cancel', async () => {
    api.mockImplementation((path) => (path === 'api/v1/emulator/library' ? Promise.resolve(library('none')) : Promise.resolve({})));
    const host = makeHost({ admission: { admit: vi.fn(() => new Promise(() => {})) } });
    render(<GamePlayer host={host} renderShell={shell} />);
    fireEvent.click(await screen.findByText('Example Quest'));
    fireEvent.click(await screen.findByTestId('prompt'));
    expect(host.identity.cancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('prompt')).toBeNull();
  });

  it('forgets the pads of an earlier library once one is read that describes none', async () => {
    const pad = { id: 'Example Pad', mapping: '', index: 0, connected: true, timestamp: 1, axes: [], buttons: [{ pressed: true }] };
    describePads([{ match: /Example/, buttons: { 9: 0 } }]);
    let answer;
    api.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    render(<GamePlayer host={makeHost()} renderShell={shell} />);
    // Nothing read yet says nothing about the pads.
    expect(standardPad(pad)).not.toBe(pad);
    await act(async () => { answer(library('none')); });
    expect(standardPad(pad)).toBe(pad);
  });

  it('reports play for the host device', async () => {
    api.mockImplementation((path) => (path === 'api/v1/emulator/library' ? Promise.resolve(library('none')) : Promise.resolve({})));
    render(<GamePlayer host={makeHost()} renderShell={shell} />);
    fireEvent.click(await screen.findByText('Example Quest'));
    await screen.findByTestId('console');
    await waitFor(() => {
      const observation = api.mock.calls.find(([p]) => p === 'api/v1/arcade-game-sessions/observations');
      expect(observation?.[1]).toMatchObject({ deviceId: 'garage-tv', surface: 'browser-emulator', userId: null });
    });
  });

  it.each([['gbc/sample-usa', 'arcade:gbc/sample-usa'], [null, null]])('reports a game with the catalog id %s under its one id', async (catalogId, reported) => {
    const lib = library('none');
    lib.games[0].catalogId = catalogId;
    api.mockImplementation((path) => (path === 'api/v1/emulator/library' ? Promise.resolve(lib) : Promise.resolve({})));
    render(<GamePlayer host={makeHost()} renderShell={shell} />);
    fireEvent.click(await screen.findByText('Example Quest'));
    await waitFor(() => {
      const observation = api.mock.calls.find(([p]) => p === 'api/v1/arcade-game-sessions/observations');
      // The console stays the library's own: it is what the page runs.
      expect(observation?.[1].observation.content).toMatchObject({
        contentId: reported ?? `arcade:${lib.games[0].system}/${lib.games[0].id}`, console: lib.games[0].system,
      });
    });
  });
});

describe('GamePlayer for a game that was sent', () => {
  const viewer = { userId: null, screen: 'office-tv', admitted: true, sent: { sendId: 'send-1', system: 'gb', gameId: 'example-quest', player: 'child-a', startedBy: 'adult-a', start: 'resume' } };
  const host = (rest = {}) => ({ deviceId: null, identity: { current: ({ viewer: seen, game }) => (game ? seen?.sent?.player ?? null : null) },
    sent: ({ viewer: seen }) => ({ sendId: seen.sent.sendId, start: seen.sent.start }), leaveWhenKept: true, escapeOpensMenu: true, ...rest });
  const open = async (props = {}, extra = {}) => {
    api.mockImplementation((path) => (path === 'api/v1/emulator/library' ? Promise.resolve({ ...library('battery', extra), viewer }) : Promise.resolve({})));
    render(<GamePlayer host={host(props)} renderShell={shell} />);
    fireEvent.click(await screen.findByText('Example Quest'));
    return screen.findByTestId('console');
  };

  it('asks the host about this very game, and hands the send on to every save', async () => {
    expect((await open()).dataset.user).toBe('child-a');
    expect(consoleProps.last.persistence.checkpoint).toMatchObject({ sendId: 'send-1', leaveWhenKept: true });
    expect(consoleProps.last.escapeOpensMenu).toBe(true);
  });

  it('tells the console whose game it is and who sent it, by name, and nothing about a sender who is the player', async () => {
    const names = { sent: ({ viewer: seen }) => seen.sent };
    viewer.names = { 'child-a': 'Child A', 'adult-a': 'Adult A' };
    await open(names);
    expect(consoleProps.last.nowPlaying.name).toBe('Child A');
    expect(consoleProps.last.startedBy.name).toBe('Adult A');
    expect(screen.getByTestId('menu').textContent).toContain('Child A');
    cleanup();
    await open({ sent: () => ({ ...viewer.sent, startedBy: 'Child-A' }) });
    expect(consoleProps.last.startedBy).toBeNull();
  });

  it('starts a new game when the send says so, and only for the player it was sent for', async () => {
    const sentNew = (player) => ({ sent: () => ({ sendId: 'send-1', player, start: 'new' }) });
    await open(sentNew('child-a'));
    expect(consoleProps.last.persistence.intent).toBe('new');
    cleanup();
    await open(sentNew('child-b'));
    expect(consoleProps.last.persistence.intent).toBe('resume');
  });

  it('keeps a game for its owner on every other page, also when it cannot be saved here', async () => {
    api.mockImplementation((path) => (path === 'api/v1/emulator/library' ? Promise.resolve({ ...library('battery', { savesHere: false, saveOwner: 'child-b' }), viewer }) : Promise.resolve({})));
    render(<GamePlayer host={host({ identity: { current: () => null } })} renderShell={shell} />);
    fireEvent.click(await screen.findByText('Example Quest'));
    await act(async () => {});
    expect(screen.queryByTestId('console')).toBeNull();
  });

  it('says nothing of a send on a page without one', async () => {
    await open({ sent: undefined, leaveWhenKept: undefined, escapeOpensMenu: undefined });
    expect(consoleProps.last.persistence.checkpoint).toMatchObject({ sendId: null, leaveWhenKept: false });
    expect(consoleProps.last.escapeOpensMenu).toBe(false);
  });

  it.each([['child-a', 'child-a'], [null, '']])('plays a game that cannot be saved here without saving, whoever it belongs to, as whom the host knows: %s', async (known, user) => {
    const c = await open({ unsavable: 'anyone', identity: { current: () => known } }, { savesHere: false, saveOwner: 'child-b' });
    expect(c.dataset.user).toBe(user);
    expect(c.dataset.persist).toBe('0');
    expect(consoleProps.last.cannotSaveHere).toBe(true);
    expect(screen.queryByTestId('menu')).toBeNull();
  });

  it('Exit game ends the play when the last save is kept on this device', async () => {
    const onLaunchEnded = vi.fn();
    await open({ onLaunchEnded });
    act(() => consoleProps.last.onExitGuardReady(async () => ({ status: 'deferred' })));
    await act(async () => { await consoleProps.last.onExit(); });
    expect(onLaunchEnded).toHaveBeenCalledWith('ended');
  });

  it('tells the page when the games could not be read', async () => {
    api.mockRejectedValue(new Error('down'));
    const onMount = vi.fn();
    render(<GamePlayer host={host()} renderShell={shell} onMount={onMount} />);
    await waitFor(() => expect(onMount).toHaveBeenCalledWith({ failed: true }));
  });
});

it('retries a failed save list without offering an earlier game’s saves', async () => {
  const first = Promise.withResolvers(), next = Promise.withResolvers();
  const lib = library('battery');
  lib.games.push({ ...lib.games[0], id: 'b', title: 'Second' });
  api.mockImplementation(async path => {
    if (path.endsWith('/library')) return lib;
    if (path.includes('/saves/')) return path.endsWith('/b') ? next.promise : first.promise;
    return {};
  });
  const identity = { canVerify: () => true, resolvePerson: userId => userId && ({ userId, name: userId }) };
  render(<GamePlayer host={{ identity }} renderShell={shell} />);
  fireEvent.click(await screen.findByText('Example Quest'));
  await screen.findByTestId('console');
  await act(async () => { first.reject(new Error('offline')); });
  expect(screen.getByRole('alert')).toBeTruthy();
  api.mockResolvedValueOnce({ users: ['first'] });
  fireEvent.click(screen.getByText('Retry'));
  await screen.findByText('first');
  await act(async () => consoleProps.last.onExit());
  fireEvent.click(screen.getByText('Second'));
  await screen.findByTestId('console');
  expect(screen.queryByText('first')).toBeNull();
  await act(async () => { next.resolve({ users: [] }); });
  expect(screen.getByText('No saved games yet')).toBeTruthy();
});
