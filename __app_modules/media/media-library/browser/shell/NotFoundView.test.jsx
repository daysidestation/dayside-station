import React from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import { NavProvider } from './NavProvider.jsx';
import { SearchLauncherContext } from './SearchLauncherContext.js';
import { NotFoundView } from './NotFoundView.jsx';
import { useDeviceMissing } from '../fleet/useDeviceMissing.js';

const openSearchIn = vi.fn();
const show = (address) => {
  window.history.replaceState(null, '', address);
  render(<MantineProvider><NavProvider><SearchLauncherContext.Provider value={{ openSearchIn }}><NotFoundView /></SearchLauncherContext.Provider></NavProvider></MantineProvider>);
};
beforeEach(() => vi.clearAllMocks());

it('says so, shows what was asked for and offers the Catalog and Search', () => {
  show('/library/nowhere/at-all');
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('That isn’t in the Library');
  expect(screen.getByTestId('not-found')).toHaveTextContent('/library/nowhere/at-all');
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  expect(openSearchIn).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Catalog' }));
  expect(window.location.pathname).toBe('/library/catalog');
});

it('shows the address of a page whose subject is missing', () => {
  show('/library/item/plex:404');
  expect(screen.getByTestId('not-found')).toHaveTextContent('/library/item/plex/404');
});

const fleet = { devices: [{ id: 'tv-1' }, { id: 'browser:new', sourceId: 'browser:old' }], loading: false, error: null, unread: {}, statesSettled: true,
  store: { getEntry: () => null, subscribeDevice: () => () => {} }, registry: { loaded: true, byId: new Map([['fleet:away', {}]]) } };
function Missing({ id }) { return <output>{String(useDeviceMissing(id))}</output>; }
const missing = (id, over) => {
  const { container, unmount } = render(<FleetContext.Provider value={{ ...fleet, ...over }}><Missing id={id} /></FleetContext.Provider>);
  const said = container.textContent;
  unmount();
  return said;
};

it('a device is missing only when the house has answered and has none by that id', () => {
  expect(missing('nowhere')).toBe('true');
  for (const id of ['tv-1', 'browser:old', 'away']) expect(missing(id)).toBe('false');
  for (const over of [{ loading: true }, { error: new Error('x') }, { devices: [] }, { statesSettled: false }, { unread: { list: true } },
    { registry: { loaded: false, byId: new Map() } }]) expect(missing('nowhere', over)).toBe('false');
});
