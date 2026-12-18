import { useContext } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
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
  const error = Object.assign(new Error('Pairing required'), { status: 401, body: { pairingRequired: true } });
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
  vi.spyOn(window.navigator, 'locks', 'get').mockReturnValue({ request: (_name, fn) => fn() });
  const putCandidate = vi.fn().mockRejectedValue(new Error('Storage denied'));
  vi.spyOn(store, 'createStationKeyStore').mockReturnValue({
    householdId: 'home', get: vi.fn(), getCandidate: vi.fn(), putCandidate,
  });
  mount();
  const layout = await screen.findByText('Clock layout');
  fireEvent.click(screen.getByRole('button', { name: 'Pair this screen' }));
  fireEvent.change(screen.getByLabelText('One-time pairing code'), { target: { value: 'dlsc1~home~office~1~' + 'x'.repeat(43) } });
  fireEvent.click(screen.getByRole('button', { name: 'Pair screen' }));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(putCandidate).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByLabelText('One-time pairing code')).toBeNull();
  expect(screen.getByText('Clock layout')).toBe(layout);
});

it('does not offer a link between ports on the same hostname', async () => {
  setLocation(new URL(origin + ':8443/screen/office'));
  mount();
  expect(await screen.findByText('Clock layout')).toBeInTheDocument();
  expect(screen.queryByText('Pair this screen')).toBeNull();
});

it.each([401, 403, 404])('keeps enrollment closed when the layout alone returns %i', async status => {
  prefetchScreenConfig('/screen/office', { api: () => Promise.reject(Object.assign(Error('Denied'), { status })) });
  mount();
  expect(await screen.findByText(status === 404 ? 'not-found' : 'error')).toBeInTheDocument();
  expect(screen.queryByLabelText('One-time pairing code')).toBeNull();
});

it.each(['success', 'cancel'])('consumes the explicit pairing flag and keeps the form closed on a fresh mount after %s', async outcome => {
  setLocation(new URL(origin + '/screen/office?pair&menu=clock#layout'));
  const replace = vi.spyOn(window.history, 'replaceState').mockImplementation((_state, _title, url) => setLocation(new URL(url, origin)));
  const page = mount();
  expect(await screen.findByLabelText('One-time pairing code')).toBeInTheDocument();
  expect(replace).toHaveBeenCalledWith(window.history.state, '', '/screen/office?menu=clock#layout');
  if (outcome === 'cancel') fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  else {
    vi.spyOn(pairing, 'pairStation').mockResolvedValue({ credentialId: 'cred-1' });
    fireEvent.change(screen.getByLabelText('One-time pairing code'), { target: { value: 'code' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Pair screen' })); });
  }
  page.unmount();
  mount();
  expect(await screen.findByText('Clock layout')).toBeInTheDocument();
  expect(screen.queryByLabelText('One-time pairing code')).toBeNull();
});

it('closes previously visible layout content after a 403 while the station session remains valid', async () => {
  const check = vi.spyOn(pairing, 'refreshStation').mockResolvedValue(true);
  mount();
  expect(await screen.findByText('Clock layout')).toBeInTheDocument();
  api.DaysideAPI.mockRejectedValue(Object.assign(Error('Layout denied'), { status: 403 }));
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(await screen.findByText('error')).toBeInTheDocument();
  expect(screen.queryByText('Clock layout')).toBeNull();
  expect(screen.queryByLabelText('One-time pairing code')).toBeNull();
  expect(check).toHaveBeenCalled();
});

it.each(['this tab', 'another tab'])('finishes a failed pairing form on focus after recovery in %s', async tab => {
  let candidate, active;
  vi.spyOn(window.navigator, 'locks', 'get').mockReturnValue({ request: (_name, run) => run() });
  const storage = {
    householdId: 'home', get: () => active, getCandidate: () => candidate,
    putCandidate: row => { candidate = row; },
    activateCandidate: row => { active = row; candidate = undefined; },
  };
  vi.spyOn(store, 'createStationKeyStore').mockReturnValue(storage);
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async route => {
    if (route.endsWith('/redeem')) throw Error('Connection lost after redemption');
    if (route.endsWith('/challenge')) return Response.json({ challenge: 'recover' });
    return new Response(null, { status: 204 });
  });
  api.DaysideAPI.mockImplementation(async () => ({ layout: active ? 'Paired room layout' : 'Clock layout' }));
  mount();
  await screen.findByText('Clock layout');
  fireEvent.click(screen.getByRole('button', { name: 'Pair this screen' }));
  fireEvent.change(screen.getByLabelText('One-time pairing code'), { target: { value: 'dlsc1~home~office~1~' + 'x'.repeat(43) } });
  fireEvent.click(screen.getByRole('button', { name: 'Pair screen' }));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  if (tab === 'another tab') {
    expect(await pairing.refreshStation({ screenId: 'office', storage })).toBe(true);
    expect(candidate).toBeUndefined();
  }
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(await screen.findByText('Paired room layout')).toBeInTheDocument();
  expect(screen.queryByLabelText('One-time pairing code')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/redeem'))).toHaveLength(1);
});
