import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const api = vi.fn();
const info = vi.hoisted(() => vi.fn());
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...a) => api(...a), DaysideMediaPath: (p) => p, buildHeaders: () => ({}) }));
vi.mock("../../../../../frontend/src/lib/logging/Logger.js", () => ({ default: () => ({ child() { return this; }, info, debug(){}, warn(){}, error(){} }) }));
vi.mock("../../../../../frontend/src/services/WebSocketService.js", () => ({ wsService: { subscribe: vi.fn(() => () => {}) } }));
vi.mock("../../../../../frontend/src/lib/deviceIdentity.js", () => ({ getDeviceId: () => 'browser:abc123' }));
vi.mock("../../../../../frontend/src/modules/Auth/LoginScreen.jsx", () => ({ default: () => <div data-testid="login" /> }));
vi.mock('@/lib/kioskEnv.js', () => ({ isKioskEnv: () => false, isLocalDevHost: () => false }));
vi.mock("../core/saveClient.js", () => ({ createSaveClient: () => ({}) }));
vi.mock("../EmulatorConsole.jsx", () => ({
  EmulatorConsole: (props) => <div data-testid="console" data-intent={props.persistence?.intent} data-confirm={String(props.confirmUnsaved)} data-effects={props.createEffects ? '1' : '0'} data-user={props.persistence?.userId || ''} data-persist={props.persistence?.checkpoint ? '1' : '0'} data-cannot-save={props.cannotSaveHere ? '1' : '0'} />,
}));

import StandaloneGamePage, { meterDeviceFor } from "./StandaloneGamePage.jsx";

const lib = (viewer) => ({
  systems: { gb: { core: 'gb' } }, consoles: [],
  games: [{ id: 'example-quest', system: 'gb', title: 'Example Quest', saveMode: 'battery' }],
  input: {}, settings: {}, viewer,
});

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/games/play/:system/:game" element={<StandaloneGamePage />} /></Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => { api.mockReset(); info.mockClear(); });
afterEach(() => { delete document.documentElement.requestFullscreen; });

describe('StandaloneGamePage', () => {
  it('a signed-in person starts automatically and plays into their own save, with no household effects', async () => {
    document.documentElement.requestFullscreen = vi.fn();
    api.mockImplementation((p) => Promise.resolve(p === 'api/v1/emulator/library' ? lib({ userId: 'user_5', screen: null, admitted: true, names: { user_5: 'Person Five' } }) : { players: [], mayStartNewFor: [], mayJustPlay: true }));
    renderAt('/games/play/gb/example-quest');
    const c = await screen.findByTestId('console');
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
    expect(screen.queryByText(/turn the phone/i)).toBeNull();
    expect(document.documentElement.requestFullscreen).not.toHaveBeenCalled();
    expect(c.dataset.user).toBe('user_5');
    expect(c.dataset.effects).toBe('0');
  });

  it.each([['Continue as Player Six', 'resume'], ['Start fresh as Player Six', 'new']])('offers %s inside the bezel for a permitted save', async (label, intent) => {
    const answer = lib({ userId: 'user_5', admitted: true });
    Object.assign(answer.games[0], { saveOwner: 'user_6', presentation: { screen: { x: 20, y: 10, width: 60, height: 80 } } });
    const person = { id: 'user_6', name: 'Player Six' };
    api.mockImplementation(async path => path.endsWith('/library') ? answer : { players: [person], mayStartNewFor: [person], mayJustPlay: false });
    renderAt('/games/play/gb/example-quest');
    const choice = await screen.findByRole('button', { name: new RegExp(label) });
    expect(choice.closest('.emulator-start-screen').style.width).toBe('60%');
    expect(screen.queryByTestId('console')).toBeNull();
    fireEvent.click(choice);
    const console = await screen.findByTestId('console');
    expect(console.dataset.user).toBe('user_6');
    expect(console.dataset.intent).toBe(intent);
    expect(console.dataset.persist).toBe('1');
  });

  it('does not open a save the server did not offer', async () => {
    const answer = lib({ userId: 'user_5', admitted: true });
    answer.games[0].saveOwner = 'user_6';
    api.mockImplementation(async path => path.endsWith('/library') ? answer : { players: [], mayStartNewFor: [], mayJustPlay: false });
    renderAt('/games/play/gb/example-quest');
    expect(await screen.findByText(/authorized parent/)).toBeTruthy();
    expect(screen.queryByTestId('console')).toBeNull();
  });

  describe('a game that cannot save here', () => {
    const open = (game, userId = 'user_5') => {
      const answer = lib({ userId, screen: null, admitted: true, names: {} });
      Object.assign(answer.games[0], { savesHere: false }, game);
      api.mockImplementation((p) => Promise.resolve(p === 'api/v1/emulator/library' ? answer : { players: [], mayStartNewFor: [], mayJustPlay: true }));
      renderAt('/games/play/gb/example-quest');
    };
    it.each([['nobody\'s in particular', {}], ['their own', { saveOwner: 'User_5' }]])('is played by the signed-in person, unsaved, with a nonblocking warning: %s', async (_whose, game) => {
      open(game);
      const { user, persist, cannotSave, confirm } = (await screen.findByTestId('console')).dataset;
      expect(confirm).toBe('false');
      expect(screen.getByText(/Progress won’t be saved/)).toBeTruthy();
      expect({ user, persist, cannotSave }).toEqual({ user: 'user_5', persist: '0', cannotSave: '1' });
    });
    it('stays closed when it is kept for somebody else', async () => {
      open({ saveOwner: 'user_6' });
      expect(await screen.findByText(/Sign in as user_6/)).toBeTruthy();
      expect(screen.queryByTestId('console')).toBeNull();
    });
  });

  it('checks play hours once and leaves the refusal visible', async () => {
    api.mockImplementation(async (path) => path.endsWith('/library') ? lib({ admitted: true }) : { allowed: false });
    renderAt('/games/play/gb/example-quest');
    expect(await screen.findByRole('alert')).toHaveTextContent('Games are closed now');
    expect(api.mock.calls.filter(([path]) => path.endsWith('/start'))).toHaveLength(1);
    expect(screen.queryByTestId('console')).toBeNull();
  });

  it('asks for sign-in when the server will not admit the page', async () => {
    api.mockImplementation(() => Promise.resolve(lib({ userId: null, screen: null, admitted: false })));
    renderAt('/games/play/gb/example-quest');
    expect(await screen.findByTestId('login')).toBeTruthy();
    expect(screen.queryByTestId('console')).toBeNull();
  });

  it('in the phone app offers Retry and no sign-in form when the server will not admit the page', async () => {
    window.dayside = { deviceId: 'phone' };
    try {
      api.mockImplementation(() => Promise.resolve(lib({ userId: null, screen: null, admitted: false })));
      renderAt('/games/play/gb/example-quest');
      expect(await screen.findByText('This phone isn’t signed in yet. Try again.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
      expect(screen.queryByTestId('login')).toBeNull();
    } finally { delete window.dayside; }
  });

  it('says so for a game that is not in the library', async () => {
    api.mockImplementation(() => Promise.resolve(lib({ userId: 'u', screen: null, admitted: true })));
    renderAt('/games/play/gb/nope');
    expect(await screen.findByRole('alert')).toHaveTextContent('No game');
  });

  it('meters by ?device= when named, else by this browser', () => {
    expect(meterDeviceFor({ search: '?device=office-tv' })).toBe('office-tv');
    expect(meterDeviceFor({ search: '' })).toBe('browser-abc123');
  });
});

it.each([false, true])('invalidates a save on viewer change (permission pending %s)', async pending => {
  const intervals = vi.spyOn(globalThis, 'setInterval');
  try {
    const permission = Promise.withResolvers();
    const second = Promise.withResolvers();
    let userId = 'first';
    const list = id => ({ players: [{ id, name: id }], mayStartNewFor: [] });
    api.mockImplementation(async path => {
      if (path.endsWith('/library')) return lib({ admitted: true, userId });
      if (path.endsWith('/players')) return userId === 'first' ? list(userId) : second.promise;
      if (path.endsWith('/start')) return permission.promise;
      return {};
    });
    renderAt('/games/play/gb/example-quest');
    await act(async () => {});
    const choice = screen.getByText('Continue as first');
    if (pending) fireEvent.click(choice);
    userId = 'second';
    const [refresh] = intervals.mock.calls.find(([, ms]) => ms === 21600000);
    await act(async () => refresh());
    expect(choice.isConnected).toBe(false);
    await act(async () => { permission.resolve({ allowed: true }); });
    expect(screen.queryByTestId('console')).toBeNull();
    expect(document.querySelector('.emulator-start-screen .ds-slot--loading .ds-skeleton')).toBeTruthy();
    await act(async () => { second.resolve(list('second')); });
    fireEvent.click(screen.getByText('Continue as second'));
    await act(async () => {});
    expect(screen.getByTestId('console').dataset.user).toBe('second');
    const outcomes = info.mock.calls.filter(([event]) => event === 'ui.loading.complete')
      .map(([, d]) => [d.regionId, d.waitType, d.outcome]);
    expect(outcomes).toEqual([
      ['library', 'api', 'loaded'], ['players', 'api', 'loaded'],
      ['library', 'refresh', 'loaded'], ['players', 'api', 'loaded'],
    ]);
  } finally { intervals.mockRestore(); }
});

it.each([{ saveOwner: 'second' }, { saveMode: 'state' }])('invalidates permission when the save policy changes to %o', async policy => {
  const intervals = vi.spyOn(globalThis, 'setInterval');
  try {
    const permission = Promise.withResolvers(), players = Promise.withResolvers();
    const viewer = { userId: 'first', admitted: true };
    const list = id => ({ players: [{ id, name: id }], mayStartNewFor: [] });
    let changed = false;
    api.mockImplementation(async path => {
      if (path.endsWith('/library')) {
        const next = lib(viewer);
        if (changed) Object.assign(next.games[0], policy);
        return next;
      }
      if (path.endsWith('/players')) return changed ? players.promise : list('first');
      if (path.endsWith('/start')) return permission.promise;
      return {};
    });
    renderAt('/games/play/gb/example-quest');
    fireEvent.click(await screen.findByText('Continue as first'));
    changed = true;
    const [refresh] = intervals.mock.calls.find(([, ms]) => ms === 21600000);
    await act(async () => refresh());
    await act(async () => { permission.resolve({ allowed: true }); });
    expect(screen.queryByTestId('console')).toBeNull();
    await act(async () => { players.resolve(list('second')); });
    fireEvent.click(screen.getByText('Continue as second'));
    expect((await screen.findByTestId('console')).dataset.user).toBe('second');
  } finally { intervals.mockRestore(); }
});
