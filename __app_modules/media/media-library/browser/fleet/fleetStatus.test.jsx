// One device, four places: the list a play is sent from, Devices, "Rename or remove devices" and the device's own page say the same of it.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { Button, MantineProvider } from '@mantine/core';

const none = vi.hoisted(() => () => {});
vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => ({ push: none, pop: none, view: 'fleet', backDestination: 'Devices' }) }));
vi.mock('../peek/usePeek.js', () => ({ usePeek: () => ({ getController: () => null, enterPeek: none, exitPeek: none }) }));
vi.mock('../household/useMoveHere.js', () => ({ useMoveHere: () => none }));
vi.mock('../house/useHouseSignals.js', () => ({ useStartStatuses: () => new Map(), useStartedByAll: () => new Map(), useStartedBy: () => null }));
vi.mock('../house/HouseQuietControls.jsx', () => ({ HouseQuietBar: () => null }));
vi.mock('../house/houseApi.js', async (original) => ({ ...(await original()), houseApi: {} }));
vi.mock('../../../../../frontend/src/lib/hooks/useApiResource.js', async (original) => ({ ...(await original()), useApiResource: () => ({ data: null, loading: false, error: null, reload: () => {} }) }));

vi.mock('../controller/useSessionController.js', () => ({ useSessionController: () => ({ controller: null, snapshot: null, transport: {}, queue: {}, config: {}, capabilities: {} }) }));
vi.mock('../household/PlayedEarlier.jsx', () => ({ PlayedEarlier: () => null }));

import { CastTargetProvider } from '../cast/CastTargetProvider.jsx';
import { DispatchContext } from '../cast/DispatchProvider.jsx';
import { ScreenAdminView } from '../house/ScreenAdminView.jsx';
import { DestinationMenu } from '../search/DestinationList.jsx';
import { PeekPanel } from '../shell/PeekPanel.jsx';
import { FleetView } from '../shell/FleetView.jsx';
import { canonicalFleetEntries } from './browserLiveness.js';
import { FleetContext } from './FleetProvider.jsx';

const MINUTE = 60_000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const playing = (ms, over) => ({ snapshot: { state: 'playing', currentItem: { contentId: 'plex:1', title: 'Bluey' } }, receivedAt: ago(ms), ...over });
const idle = (ms, over) => ({ snapshot: { state: 'idle' }, receivedAt: ago(ms), ...over });

function show({ entry = null, source = 'den-tv', registered = {}, activity = null, connection = 'connected', like = {} }) {
  const screens = [{ id: 'fleet:den-tv', kind: 'screen', name: 'Den TV', room: 'Den', aliases: [], ...registered }];
  const byId = new Map([['fleet:den-tv', screens[0]], ['fleet:den-tv-old', screens[0]]]);
  const bySource = new Map(entry ? [[source, entry]] : []);
  const entries = canonicalFleetEntries(bySource, byId);
  const state = entries.get('den-tv')?.displayState ?? 'unknown';
  const device = { id: 'den-tv', name: 'Den TV', location: 'Den', type: 'shield-tv', content_control: { provider: 'dayside-android' }, state, displayState: state, ...like, ...(source !== 'den-tv' && { sourceId: source }) };
  const store = { getEntry: (id) => bySource.get(id) ?? null, getAll: () => bySource, subscribeDevice: () => none, subscribeAll: () => none, getDocument: () => null, subscribeDocument: () => none, watch: () => none };
  const fleet = {
    devices: [device], entries, store, connection, loading: false, error: null, statesSettled: true, statesKnown: true, refresh: none,
    activities: new Map(activity ? [['den-tv', activity]] : []),
    registry: { screens, byId, notSeenLately: [], retired: [], unnamed: [], loaded: true, known: true, available: true, refresh: none },
  };
  render(
    <MantineProvider><FleetContext.Provider value={fleet}><DispatchContext.Provider value={{ recordLocal: none }}><CastTargetProvider>
      <DestinationMenu item={{ id: 'plex:9', type: 'track' }} opened onOpenChange={none} onPick={none} via="header" target={<Button>open</Button>} />
      <FleetView />
      <ScreenAdminView />
      <PeekPanel deviceId="den-tv" />
    </CastTargetProvider></DispatchContext.Provider></FleetContext.Provider></MantineProvider>,
  );
  if (!screen.queryByTestId('dest-list-status-den-tv')) fireEvent.click(screen.getByTestId('dest-list-more'));
  return {
    list: screen.getByTestId('dest-list-status-den-tv').textContent,
    devices: screen.getByTestId('fleet-state-den-tv').textContent,
    page: screen.queryByTestId('peek-state')?.textContent ?? 'as its player says',
    names: within(screen.getByTestId('screen-admin-item-fleet:den-tv')).getByTestId('screen-admin-state').textContent,
  };
}
// Its own page draws what it plays, or that nothing does, and adds a word only when it is not there.
const there = /^(On|Playing|In use.*)$/;
const all = (words, list = words) => ({ list, devices: words, names: words, page: there.test(words) ? 'as its player says' : words });
const OPEN_APP = 'Open the app on the phone to play here';
const phone = { type: 'phone' };

describe('one device is said to be the same thing everywhere', () => {
  it.each([
    ['answers, with nothing on', { entry: idle(5_000) }, all('On')],
    ['said it is off', { entry: idle(5_000, { offline: true }) }, all('Off', 'Off · will wake')],
    ['plays', { entry: playing(5_000) }, all('Playing', 'Playing Bluey · will be replaced')],
    ['has not been heard from for a while', { entry: idle(6 * MINUTE) }, all('Not sure, last heard 6 min ago')],
    ['played when it was last heard from', { entry: playing(MINUTE, { isStale: true }) }, all('Not sure, last heard 1 min ago')],
    ['never reported', {}, all('Not reporting')],
    ['was heard from by the house, before this page opened', { registered: { lastSeen: ago(6 * MINUTE), heardAt: Date.now() - 6 * MINUTE, online: false } }, all('Not sure, last heard 6 min ago')],
    ['is online by the house list alone', { registered: { lastSeen: ago(5_000), online: true } }, all('On')],
    ['is online by a list read a while ago, or by a server whose clock is behind', { registered: { lastSeen: ago(5 * MINUTE), online: true } }, all('On')],
    ['has nothing on and missed a report or two', { entry: idle(60_000, { isStale: true }) }, all('On')],
    ['has nothing on while this page lost touch', { entry: idle(5_000, { isStale: true }), connection: 'lost' }, all('On')],
    ['is a phone with the app closed, seen by the house', { like: phone, registered: { lastSeen: ago(5_000), online: true } }, all(OPEN_APP)],
    ['is a phone that said it is off', { like: phone, entry: idle(5_000, { offline: true }) }, all(OPEN_APP)],
    ['is a phone with the app open', { like: phone, entry: idle(5_000) }, all('On')],
    ['has something open', { activity: { version: 1, revision: 2, deviceId: 'den-tv', status: {}, lastContactAt: Date.now(), activities: [{ id: 'a', schema: 'app.running', version: 1, label: 'Recipes', primary: true, payload: { appId: 'recipes' } }] } }, all('In use: Recipes')],
    ['reports under the id it had before it was merged', { source: 'den-tv-old', entry: playing(5_000) }, all('Playing', 'Playing Bluey · will be replaced')],
  ])('a device that %s', (_, house, words) => expect(show(house)).toEqual(words));

  it('a play is not a sign of life: one that only ever played is said to have played', () => {
    const said = show({ registered: { lastSeen: null, lastPlayed: ago(3 * 60 * MINUTE) } });
    expect(said).toEqual(all('Not reporting'));
    expect(screen.getByTestId('screen-admin-item-fleet:den-tv').textContent).toMatch(/last played/i);
  });
});
