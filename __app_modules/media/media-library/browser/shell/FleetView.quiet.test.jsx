// The Devices page with its own Pause all and Stop all: the page and the buttons go by one list.
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./NavProvider.jsx', () => ({ useNav: () => ({ push: () => {}, view: 'devices' }) }));
vi.mock('../house/useHouseSignals.js', () => ({ useStartStatuses: () => new Map(), useStartedByAll: () => new Map(), useStartedBy: () => null }));

import { FleetContext } from '../fleet/FleetProvider.jsx';
import { createFleetStore } from '../fleet/fleetStore.js';
import { PeekContext } from '../peek/PeekContext.js';
import { DispatchContext } from '../cast/DispatchProvider.jsx';
import { FleetView } from './FleetView.jsx';

const NAMES = { den: 'Den TV', hall: 'Hall TV', study: 'Study TV' };
const film = (title) => ({ title, contentId: `plex:${title}`, duration: 3600 });
let store; let sent; let activities;

beforeEach(() => {
  store = createFleetStore();
  sent = [];
  activities = new Map();
});

const report = (deviceId, state, extra = {}) => act(() => store.receive({ deviceId, snapshot: { state, currentItem: state === 'idle' ? null : film(deviceId) }, reason: 'change', ts: new Date().toISOString(), ...extra }));
function show({ connection = 'connected' } = {}) {
  const devices = Object.entries(NAMES).map(([id, name]) => ({ id, name, type: 'shield-tv', state: store.getEntry(id)?.offline ? 'off' : store.getEntry(id)?.snapshot?.state ?? 'unknown' }));
  const controller = (id) => ({ subscribe: () => () => {}, getSnapshot: () => null, transport: { pause: async () => { sent.push(`pause ${id}`); }, stop: async () => { sent.push(`stop ${id}`); } } });
  return render(
    <MantineProvider>
      <FleetContext.Provider value={{ devices, store, activities, connection, loading: false, error: null, registry: { loaded: true }, statesSettled: true, statesKnown: true, quiet: { resumable: null, setResumable: () => {} } }}>
        <PeekContext.Provider value={{ getController: controller }}>
          <DispatchContext.Provider value={{ recordLocal: () => {} }}><FleetView /></DispatchContext.Provider>
        </PeekContext.Provider>
      </FleetContext.Provider>
    </MantineProvider>,
  );
}
const press = (id) => act(async () => { fireEvent.click(screen.getByTestId(id)); });

describe('Pause all and Stop all on Devices', () => {
  it('go to what the page counts as playing or paused, and not to an open book', async () => {
    report('den', 'playing');
    report('hall', 'paused');
    report('study', 'paused');
    activities.set('study', { version: 1, revision: 2, status: { reachable: true }, lastContactAt: Date.now(), activities: [{ id: 'r', schema: 'reading.session', version: 1, label: 'Reading', primary: true, payload: { workId: 'k:1', title: 'A book' } }] });
    show();
    expect(screen.getByTestId('fleet-state-study')).toHaveTextContent('In use');
    await press('house-stop-all');
    expect(sent.sort()).toEqual(['stop den', 'stop hall']);
  });

  it('are not there when what plays is only remembered', () => {
    report('den', 'playing');
    report('hall', 'playing');
    act(() => store.markAllStale());
    show();
    expect(screen.getByTestId('fleet-summary')).toHaveTextContent('Nothing is known to be playing.');
    expect(screen.queryByTestId('house-quiet-bar')).toBeNull();
  });

  it('are not there while the house is out of touch', () => {
    report('den', 'playing');
    report('hall', 'playing');
    show({ connection: 'lost' });
    expect(screen.queryByTestId('house-quiet-bar')).toBeNull();
  });
});
