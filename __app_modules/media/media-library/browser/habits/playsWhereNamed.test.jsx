// Nothing plays where nothing on the page says. The header names one place; a row's ▶ carries no name of
// its own, so it goes there, or asks. Tried on the real holder of the choice, with this browser having
// learned one device for films and another for music.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { CastTargetProvider, CAST_TARGET_KEY } from '../cast/CastTargetProvider.jsx';
import { useCastTarget } from '../cast/useCastTarget.js';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import { DestinationControl } from '../search/DestinationControl.jsx';
import { useRowLabels } from '../search/useRowLabels.js';
import { habitsStore, resetHabitsStoreForTests } from './mediaHabits.js';
import { usePlayDestination } from './usePlayDestination.js';

vi.mock('../logging/mediaLog.js', () => {
  const stub = new Proxy({}, { get: (target, key) => (target[key] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});

const office = { id: 'office-tv', type: 'linux-pc', name: 'Office TV', content_control: { provider: 'ws' } };
const den = { id: 'den-tv', type: 'shield-tv', name: 'Den TV', content_control: { provider: 'dayside-android' } };
const kitchen = { id: 'kitchen-speaker', type: 'speaker', name: 'Kitchen Speaker', content_control: { provider: 'hub' } };
const FLEET = { devices: [office, den, kitchen], loading: false, error: null, identity: { clientId: 'me', deviceId: 'browser:me' } };
const LOADING = { ...FLEET, devices: [], loading: true };
const ITEMS = [{ id: 'plex:1', type: 'movie', title: 'A film' }, { id: 'plex:2', type: 'track', title: 'A song' }];

function Rows() {
  const { rowLabelsFor } = useRowLabels();
  const { destinationFor } = usePlayDestination();
  return ITEMS.map((item) => {
    const labels = rowLabelsFor(item);
    const goes = destinationFor(item);
    return (
      <span key={item.id} data-testid={item.type} data-asks={labels.playAsks}
        data-goes={goes.targetIds.length ? goes.devices.map((device) => device.name).join(' + ') : 'This browser'}>{labels.playTitle}</span>
    );
  });
}

function Choose({ ids }) {
  const { setTargets } = useCastTarget();
  return <button data-testid="choose" onClick={() => setTargets(ids)}>choose</button>;
}

/** What asks, among a film and a song; whatever does not must go where the header says. */
function asking() {
  const header = screen.getByTestId('search-destination-chip').textContent.replace('Plays on ', '');
  return ITEMS.map(({ type }) => screen.getByTestId(type)).filter((row) => {
    if (row.dataset.asks === 'true') return true;
    expect(`${row.dataset.testid}: ${row.dataset.goes}`).toBe(`${row.dataset.testid}: ${header}`);
    return false;
  }).map((row) => row.dataset.testid);
}

const STORED = [
  ['nothing', null, []], ['a record that cannot be read', '{', []], ['an old record of no device', { targetIds: [], here: false }, []],
  ['this browser', { targetIds: [], here: true }, []], ['a television', { targetIds: ['office-tv'] }, []],
  ['a speaker, which cannot take the film', { targetIds: ['kitchen-speaker'] }, ['movie']],
  ['two devices', { targetIds: ['office-tv', 'den-tv'] }, []],
  ['two devices, one of which cannot take the film', { targetIds: ['office-tv', 'kitchen-speaker'] }, ['movie']],
  ['a device that is gone', { targetIds: ['gone'] }, []],
];

describe('a play goes where the header says', () => {
  beforeEach(() => {
    localStorage.clear();
    resetHabitsStoreForTests();
    habitsStore().recordScreen('video', ['office-tv']);
    habitsStore().recordScreen('audio', ['kitchen-speaker']);
  });

  const tree = (fleet, ids) => (
    <MantineProvider><FleetContext.Provider value={fleet}><CastTargetProvider>
      <DestinationControl /><Rows /><Choose ids={ids} />
    </CastTargetProvider></FleetContext.Provider></MantineProvider>
  );

  it.each(STORED)('stored: %s', (_, stored, asks) => {
    if (stored) localStorage.setItem(CAST_TARGET_KEY, typeof stored === 'string' ? stored : JSON.stringify(stored));
    const { rerender } = render(tree(LOADING, []));
    // While the devices are read, a chosen one cannot be named: everything asks.
    expect(asking()).toEqual(stored?.targetIds?.length ? ['movie', 'track'] : []);
    rerender(tree(FLEET, []));
    expect(asking()).toEqual(asks);
  });

  it.each([['no device', [], []], ['a television', ['den-tv'], []], ['a speaker', ['kitchen-speaker'], ['movie']], ['a device that is gone', ['gone'], []]])('chosen on the page: %s', (_, ids, asks) => {
    localStorage.setItem(CAST_TARGET_KEY, JSON.stringify({ targetIds: ['office-tv'] }));
    render(tree(FLEET, ids));
    act(() => { fireEvent.click(screen.getByTestId('choose')); });
    expect(asking()).toEqual(asks);
  });
});
