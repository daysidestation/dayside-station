// Where a game goes: only to screens that say they run it, one at a time, never here.
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';

const api = vi.fn();
const dispatchToTarget = vi.fn();
vi.mock('../../../../../frontend/src/lib/api.mjs', async (real) => ({ ...await real(), DaysideAPI: (...a) => api(...a) }));
vi.mock('../cast/useDispatch.js', () => ({ useDispatch: () => ({ dispatchToTarget }) }));

import { CastTargetContext } from '../cast/CastTargetProvider.jsx';
import { setSessionUser } from '../../../../../frontend/src/lib/auth.js';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import { PickForContext, makePick } from '../search/pickFor.js';
import { ItemDestinationPicker } from './ItemDestinationPicker.jsx';

const GAME = { id: 'retroarch:gb/sample-game', title: 'Sample Game', type: 'game', itemType: 'leaf' };
const devices = [
  { id: 'den-tv', name: 'Den TV', content_control: {} }, { id: 'office-tv', name: 'Office TV', content_control: {} },
  { id: 'old-tv', name: 'Old TV', content_control: {} }, { id: 'nes-tv', name: 'NES TV', content_control: {} },
  { id: 'den-speaker', name: 'Den Speaker', type: 'speaker', content_control: {} }, { id: 'browser:me', name: 'This laptop', type: 'browser', isLocal: true },
];
const words = (...games) => ({ capabilities: { load: ['play', 'display'], display: ['content'], games } });
const byId = new Map([['fleet:den-tv', words('gb:web')], ['fleet:office-tv', words('gb:web')], ['fleet:nes-tv', words('nes:web')]]);
let entries;
let aim;
let info;
let players;
const onClose = vi.fn();
const LIBRARY = { runtimes: ['native', 'library'], library: { system: 'gb', gameId: 'sample', saves: true } };
const person = (id, name) => ({ id, name, avatar: {} });
const A = person('adult-a', 'Adult A'); const C = person('child-a', 'Child A');
const saved = (who, more) => ({ ...who, mine: false, lastPlayedAt: null, lastDevice: null, has: { save: true, moment: false }, ...more });
const answer = (more) => ({ saveMode: 'battery', savesHere: true, ownedBy: null, players: [], mayStartNewFor: [A, C], mayJustPlay: true, ...more });
const asks = () => { players = answer({ players: [saved(A, { mine: true }), saved(C)] }); };
const sentTo = async (id) => { await waitFor(() => expect(dispatchToTarget).toHaveBeenCalled()); expect(dispatchToTarget.mock.lastCall[0].targetIds).toEqual([id]); return dispatchToTarget.mock.lastCall[0].show; };

function open(item = GAME, { pickFor = null, kind = 'playOn', online = null } = {}) {
  const pick = pickFor && { ...makePick({ deviceId: pickFor }, { devices, screens: byId, localId: 'browser:me' }), clear: vi.fn() };
  const action = { kind, item };
  const page = (ids) => {
    const fleet = { devices: ids ? devices.filter(({ id }) => ids.includes(id)) : devices, store: { getEntry: (id) => entries[id] ?? null, subscribe: () => () => {}, subscribeAll: () => () => {}, subscribeDevice: () => () => {} }, registry: { byId }, identity: { deviceId: 'browser:me' } };
    return <MantineProvider><FleetContext.Provider value={fleet}><PickForContext.Provider value={pick}><CastTargetContext.Provider value={{ targetIds: aim, mode: 'fork' }}>
      <ItemDestinationPicker action={action} onClose={onClose} />
    </CastTargetContext.Provider></PickForContext.Provider></FleetContext.Provider></MantineProvider>;
  };
  const view = render(page(online));
  return { ...pick, nowOnline: async (ids) => { view.rerender(page(ids)); await act(async () => { await new Promise((done) => { setTimeout(done, 30); }); }); } };
}

beforeEach(() => {
  vi.clearAllMocks(); resetApiResourceCache(); localStorage.clear();
  entries = {};
  aim = [];
  players = answer({ savesHere: false, saveMode: 'none' });
  setSessionUser({ sub: 'adult-a' });
  info = { id: GAME.id, title: 'Sample Game', metadata: LIBRARY };
  api.mockImplementation(async (path) => { if (path.includes('/info/')) return info; if (path === 'api/v1/emulator/games/gb/sample/players') { if (players instanceof Error) throw players; return players; } throw new Error(`not mocked: ${path}`); });
  dispatchToTarget.mockResolvedValue(['d1']);
});

describe('Play on… for a game', () => {
  it('shows the complete game box and sends to a Mac advertising the matching system', async () => {
    const mac = { id: 'browser:study', name: 'Study Mac', type: 'browser', owner: 'adult-a' };
    const media = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
    devices.push(mac);
    byId.set(mac.id, { capabilities: { load: ['display'], reading: ['turn'], games: ['gb:web'] } });
    try {
      open({ ...GAME, thumbnail: '/box.png', art: { shape: 'landscape' } });
      const heading = await screen.findByText('Play Sample Game');
      expect(heading.parentElement.querySelector('.art-frame')).toHaveAttribute('data-art-frame', 'landscape');
      expect(heading.parentElement.querySelector('img').src).toContain('/box.png');
      fireEvent.click(await screen.findByTestId('picker-device-browser:study'));
      expect(await sentTo(mac.id)).toMatchObject({ contentId: GAME.id, player: 'nobody' });
    } finally {
      media.mockRestore();
      devices.pop();
      byId.delete(mac.id);
    }
  });

  it('lists the screens that run its system, and no speaker, other screen or this page', async () => {
    open();
    expect(await screen.findByText('Play Sample Game')).toBeTruthy();
    expect(await screen.findByTestId('picker-device-den-tv')).toBeTruthy();
    expect(screen.getByTestId('picker-device-office-tv')).toBeTruthy();
    for (const name of ['Old TV', 'NES TV', 'Den Speaker', 'This laptop']) expect(screen.queryByText(name)).toBeNull();
    expect(screen.queryByTestId('picker-this-device')).toBeNull();
    expect(screen.queryByTestId('picker-multi-toggle')).toBeNull();
  });

  it('reads the game’s page once for what its row did not say', async () => {
    open();
    await screen.findByTestId('picker-device-den-tv');
    expect(api.mock.calls.filter(([path]) => path === 'api/v1/info/retroarch/gb/sample-game')).toHaveLength(1);
  });

  it('is shown on the screen, never played or queued, whatever the menu asked', async () => {
    open(GAME, { kind: 'addOn' });
    fireEvent.click(await screen.findByTestId('picker-device-den-tv'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const sent = dispatchToTarget.mock.lastCall[0];
    expect(sent).toMatchObject({ targetIds: ['den-tv'], show: { contentId: GAME.id, player: 'nobody' }, title: 'Sample Game', mode: 'fork' });
    for (const no of ['play', 'queue', 'itemAction', 'replaceOk']) expect(sent[no]).toBeUndefined();
  });

  it('asks in the row before it replaces something, and then says yes to the server', async () => {
    entries['den-tv'] = { snapshot: { state: 'playing', currentItem: { contentId: 'plex:1', title: 'A film' } } };
    open();
    fireEvent.click(await screen.findByTestId('picker-device-den-tv'));
    expect(screen.getByText('Replace A film?')).toBeTruthy();
    expect(dispatchToTarget).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('picker-replace-den-tv'));
    await waitFor(() => expect(dispatchToTarget.mock.lastCall?.[0]).toMatchObject({ replaceOk: true }));
  });

  it('picking for one device offers that one, and a send ends the pick', async () => {
    const pick = open(GAME, { pickFor: 'den-tv' });
    fireEvent.click(await screen.findByTestId('picker-device-den-tv'));
    expect(screen.queryByTestId('picker-device-office-tv')).toBeNull();
    await waitFor(() => expect(pick.clear).toHaveBeenCalled());
  });

  it('says when no screen can: no copy for them, or none that runs its system', async () => {
    info = { ...info, metadata: { runtimes: ['native'] } };
    open();
    expect(await screen.findByText('There is no copy of this game that a screen here can run.')).toBeTruthy();
  });

  it('keeps its title and its space while the game is read, and offers Retry when that fails', async () => {
    api.mockRejectedValue(new Error('down'));
    open();
    expect(screen.getByText('Play Sample Game')).toBeTruthy();
    expect(await screen.findByText('Couldn’t load this game')).toBeTruthy();
    api.mockImplementation(async (path) => (path.includes('/info/') ? info : players));
    fireEvent.click(screen.getByText('Retry'));
    expect(await screen.findByTestId('picker-device-den-tv')).toBeTruthy();
  });
});

describe('whose game', () => {
  it('one that keeps no progress says so before it is sent, and asks nobody’s name', async () => {
    open();
    expect(await screen.findByText('This game keeps no progress here: nothing is saved.')).toBeTruthy();
    expect(screen.queryByText('Whose game?')).toBeNull();
    fireEvent.click(screen.getByTestId('picker-device-den-tv'));
    expect(await sentTo('den-tv')).toEqual({ contentId: GAME.id, player: 'nobody' });
  });

  it('nobody has played it: it begins the sender’s own game, without a question', async () => {
    players = answer();
    open();
    fireEvent.click(await screen.findByTestId('picker-device-den-tv'));
    expect(await sentTo('den-tv')).toEqual({ contentId: GAME.id, player: 'adult-a' });
  });

  it('saved games are asked about first: whose, then where, and the choice can be changed', async () => {
    asks(); open();
    expect(await screen.findByText('Whose game?')).toBeTruthy();
    expect(screen.queryByTestId('picker-device-den-tv')).toBeNull();
    await waitFor(() => expect(document.activeElement?.textContent).toContain('Adult A’s game'));
    fireEvent.click(screen.getByTestId('game-saved-child-a'));
    expect(screen.getByText('Child A’s game')).toBeTruthy();
    fireEvent.click(screen.getByText('Change'));
    expect(screen.getByText('Whose game?')).toBeTruthy();
    fireEvent.click(screen.getByTestId('game-saved-child-a'));
    fireEvent.click(screen.getByTestId('picker-device-office-tv'));
    expect(await sentTo('office-tv')).toEqual({ contentId: GAME.id, player: 'child-a' });
  });

  it('a new game beside a saved one keeps it, and says so', async () => {
    asks(); open();
    fireEvent.click(await screen.findByText('New game for…'));
    expect(screen.getByTestId('game-new-child-a').textContent).toContain('Their saved game is kept.');
    fireEvent.click(screen.getByTestId('game-new-child-a'));
    expect(screen.getByText('New game for Child A')).toBeTruthy();
    fireEvent.click(screen.getByTestId('picker-device-den-tv'));
    expect(await sentTo('den-tv')).toEqual({ contentId: GAME.id, player: 'child-a', start: 'new' });
  });

  it('just playing says that nothing is saved', async () => {
    asks(); open();
    const just = await screen.findByTestId('game-just-play');
    expect(just.textContent).toContain('Nothing is saved');
    fireEvent.click(just);
    fireEvent.click(screen.getByTestId('picker-device-den-tv'));
    expect(await sentTo('den-tv')).toEqual({ contentId: GAME.id, player: 'nobody' });
  });

  it('with a screen already named, the choice sends it there; another can be asked for', async () => {
    asks(); aim = ['den-tv']; open();
    expect(await screen.findByText('Whose game, on Den TV?')).toBeTruthy();
    fireEvent.click(screen.getByText('Another screen…'));
    fireEvent.click(screen.getByTestId('game-saved-child-a'));
    expect(dispatchToTarget).not.toHaveBeenCalled();
    expect(screen.getByTestId('picker-device-office-tv')).toBeTruthy();
    fireEvent.click(screen.getByText('Change'));
    fireEvent.click(screen.getByText('On Den TV'));
    fireEvent.click(screen.getByTestId('game-saved-child-a'));
    expect(await sentTo('den-tv')).toEqual({ contentId: GAME.id, player: 'child-a' });
    expect(dispatchToTarget).toHaveBeenCalledTimes(1);
  });

  it('what that screen shows is still asked about', async () => {
    entries['den-tv'] = { snapshot: { state: 'playing', currentItem: { contentId: 'plex:1', title: 'A film' } } };
    asks(); aim = ['den-tv']; open();
    fireEvent.click(await screen.findByTestId('game-saved-child-a'));
    expect(await screen.findByText('Replace A film?')).toBeTruthy();
    expect(dispatchToTarget).not.toHaveBeenCalled();
  });

  it('goes where the question said, never to a screen that comes back afterwards', async () => {
    asks(); aim = ['den-tv'];
    const { nowOnline } = open(GAME, { online: ['office-tv'] });
    expect(await screen.findByText('Whose game?')).toBeTruthy();
    fireEvent.click(screen.getByTestId('game-saved-child-a'));
    expect(screen.getByTestId('picker-device-office-tv')).toBeTruthy();
    await nowOnline(['office-tv', 'den-tv']);
    expect(screen.getByTestId('picker-device-den-tv')).toBeTruthy();
    expect(dispatchToTarget).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('picker-device-office-tv'));
    expect(await sentTo('office-tv')).toEqual({ contentId: GAME.id, player: 'child-a' });
    expect(dispatchToTarget).toHaveBeenCalledTimes(1);
  });

  it('a game without a question, picked for a screen that comes back, waits for a press', async () => {
    players = answer();
    const { nowOnline } = open(GAME, { pickFor: 'den-tv', online: ['office-tv'] });
    await waitFor(() => expect(screen.getByText('On which screen?')).toBeTruthy());
    await nowOnline(['office-tv', 'den-tv']);
    expect(screen.getByTestId('picker-device-den-tv')).toBeTruthy();
    expect(dispatchToTarget).not.toHaveBeenCalled();
  });

  it('a saved game that is open on a screen now says so, and can still be chosen', async () => {
    players = answer({ players: [saved(A, { mine: true }), saved(C, { openOn: { id: 'den-tv', name: 'Den TV' } })] }); aim = ['office-tv'];
    open();
    expect((await screen.findByTestId('game-saved-child-a')).textContent).toContain('Open on Den TV now');
    expect(screen.getByTestId('game-saved-adult-a').textContent).not.toContain('Open on');
    fireEvent.click(screen.getByTestId('game-saved-child-a'));
    expect(await sentTo('office-tv')).toEqual({ contentId: GAME.id, player: 'child-a' });
  });

  it('a new game is asked for as one, also where no save was shown', async () => {
    players = answer({ mayStartNewFor: [C] });
    open();
    fireEvent.click(await screen.findByTestId('game-new-child-a'));
    fireEvent.click(screen.getByTestId('picker-device-den-tv'));
    expect(await sentTo('den-tv')).toEqual({ contentId: GAME.id, player: 'child-a', start: 'new' });
  });

  it('picking for a device sends there, and offers no other', async () => {
    asks(); const pick = open(GAME, { pickFor: 'office-tv' });
    fireEvent.click(await screen.findByTestId('game-saved-adult-a'));
    await sentTo('office-tv');
    await waitFor(() => expect(pick.clear).toHaveBeenCalled());
    expect(screen.queryByText('Another screen…')).toBeNull();
  });

  it('one person’s game is not sent by someone who may not start it', async () => {
    players = answer({ ownedBy: C, mayStartNewFor: [], mayJustPlay: false });
    open();
    expect(await screen.findByText('This game is Child A’s. Only Child A or a parent can start it.')).toBeTruthy();
    expect(screen.queryByTestId('picker-device-den-tv')).toBeNull();
  });

  it('when the saves cannot be read it is never sent blind', async () => {
    players = new Error('down'); aim = ['den-tv'];
    open();
    expect(await screen.findByText('Couldn’t load the saved games')).toBeTruthy();
    expect(screen.queryByTestId('picker-device-den-tv')).toBeNull();
    players = answer();
    fireEvent.click(screen.getByText('Retry'));
    expect(await screen.findByTestId('picker-device-den-tv')).toBeTruthy();
    expect(dispatchToTarget).not.toHaveBeenCalled();
  });
});
