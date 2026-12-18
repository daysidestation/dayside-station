import { useContext } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PublicAuthContext } from '../../modules/Auth/PublicAuthContext.jsx';
import * as api from '../../lib/api.mjs';
import { prefetchScreenConfig } from './screenConfigPrefetch.js';
import { ScreenConfigContext, ScreenStation } from './ScreenStation.jsx';
import * as store from './stationKeyStore.js';
import * as pairing from './stationPairingService.js';

const origin = 'https://station.test';
function Layout() {
  const load = useContext(ScreenConfigContext);
  return <main>{load.data?.layout || load.status}</main>;
}
function mount() {
  return render(<PublicAuthContext.Provider value={{ station: { origin, householdId: 'home' } }}>
    <ScreenStation screenId="office">{() => <Layout />}</ScreenStation>
  </PublicAuthContext.Provider>);
}
const originalLocation = window.location;
const setLocation = value => Object.defineProperty(window, 'location', { configurable: true, value });
beforeEach(() => {
  setLocation(new URL(origin));
  vi.spyOn(api, 'DaysideAPI').mockResolvedValue({ layout: 'Clock layout' });
});
afterEach(() => { setLocation(originalLocation); vi.restoreAllMocks(); });

it('links from the ordinary layout without forwarding query parameters, fragments or referrer', async () => {
  setLocation(new URL('http://open.test/screen/office?unrelated=value#fragment'));
  const keyStore = vi.spyOn(store, 'createStationKeyStore');
  mount();
  expect(await screen.findByText('Clock layout')).toBeInTheDocument();
  const link = screen.getByRole('link', { name: 'Pair this screen' });
  expect(link.href).toBe(origin + '/screen/office?pair');
  expect(link.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(screen.queryByLabelText('One-time pairing code')).toBeNull();
  expect(keyStore).not.toHaveBeenCalled();
});

it('opens the form on a refused prefetch and retries the initial request on success', async () => {
  const error = Object.assign(new Error('Pairing required'), { status: 401 });
  prefetchScreenConfig('/screen/office', { api: () => Promise.reject(error) });
  vi.spyOn(pairing, 'pairStation').mockResolvedValue({ credentialId: 'cred-1' });
  mount();
  fireEvent.change(await screen.findByLabelText('One-time pairing code'), { target: { value: 'once' } });
  expect(api.DaysideAPI).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Pair screen' }));
  expect(await screen.findByText('Clock layout')).toBeInTheDocument();
  expect(api.DaysideAPI).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText('One-time pairing code')).toBeNull();
});

it('keeps the open layout mounted for explicit pairing, denied storage and cancel', async () => {
  vi.spyOn(store, 'createStationKeyStore').mockReturnValue({
    get: vi.fn(), put: vi.fn().mockRejectedValue(new Error('Storage denied')),
  });
  mount();
  const layout = await screen.findByText('Clock layout');
  fireEvent.click(screen.getByRole('button', { name: 'Pair this screen' }));
  fireEvent.change(screen.getByLabelText('One-time pairing code'), { target: { value: 'once' } });
  fireEvent.click(screen.getByRole('button', { name: 'Pair screen' }));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByLabelText('One-time pairing code')).toBeNull();
  expect(screen.getByText('Clock layout')).toBe(layout);
});
