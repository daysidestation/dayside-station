// Where a game goes: only to screens that say they run it, one at a time, never here.
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';

const api = vi.fn();
const dispatchToTarget = vi.fn();
vi.mock('../../../../../frontend/src/lib/api.mjs', async (real) => ({ ...await real(), DaysideAPI: (...a) => api(...a) }));
vi.mock('../cast/useDispatch.js', () => ({ useDispatch: () => ({ dispatchToTarget }) }));

import { CastTargetContext } from '../cast/CastTargetProvider.jsx';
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
const onClose = vi.fn();
const LIBRARY = { runtimes: ['native', 'library'], library: { system: 'gb', gameId: 'sample', saves: false } };

function open(item = GAME, { pickFor = null, kind = 'playOn' } = {}) {
  const pick = pickFor && { ...makePick({ deviceId: pickFor }, { devices, screens: byId, localId: 'browser:me' }), clear: vi.fn() };
  const fleet = { devices, store: { getEntry: (id) => entries[id] ?? null, subscribe: () => () => {}, subscribeAll: () => () => {}, subscribeDevice: () => () => {} }, registry: { byId }, identity: { deviceId: 'browser:me' } };
  render(<MantineProvider><FleetContext.Provider value={fleet}><PickForContext.Provider value={pick}><CastTargetContext.Provider value={{ targetIds: aim, mode: 'fork' }}>
    <ItemDestinationPicker action={{ kind, item }} onClose={onClose} />
  </CastTargetContext.Provider></PickForContext.Provider></FleetContext.Provider></MantineProvider>);
  return pick;
}

beforeEach(() => {
  vi.clearAllMocks(); resetApiResourceCache(); localStorage.clear();
  entries = {};
  aim = [];
  info = { id: GAME.id, title: 'Sample Game', metadata: LIBRARY };
  api.mockImplementation(async (path) => { if (path.includes('/info/')) return info; throw new Error(`not mocked: ${path}`); });
  dispatchToTarget.mockResolvedValue(['d1']);
});

describe('Play on… for a game', () => {
  it('lists the screens that run its system, and no speaker, other screen or this page', async () => {
    open();
    expect(await screen.findByText('Play Sample Game on…')).toBeTruthy();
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
    expect(sent).toMatchObject({ targetIds: ['den-tv'], show: { contentId: GAME.id }, title: 'Sample Game', mode: 'fork' });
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
    expect(screen.getByText('Play Sample Game on…')).toBeTruthy();
    expect(await screen.findByText('Couldn’t load this game')).toBeTruthy();
    api.mockImplementation(async () => info);
    fireEvent.click(screen.getByText('Retry'));
    expect(await screen.findByTestId('picker-device-den-tv')).toBeTruthy();
  });
});
