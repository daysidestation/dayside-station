// What is on a phone: the install in use first, earlier installs after it
// (the ones still holding something listed, the idle ones counted), and the
// states with nothing to list.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const apiMock = vi.fn();
const nav = { pop: vi.fn(), push: vi.fn(), backDestination: 'Devices' };
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...args) => apiMock(...args), normalizeImageUrl: (url) => url }));
const PHONE = { id: 'phone', name: 'Phone', type: 'phone', content_control: { provider: 'phone-inbox' } };
const known = { devices: [PHONE], loading: false, error: null, refresh: () => {} };
let list = known;
vi.mock("../fleet/useDevices.js", () => ({ useDevices: () => list }));
vi.mock("../shell/NavProvider.jsx", () => ({ useNav: () => nav }));
vi.mock("../logging/mediaLog.js", () => {
  const log = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) });
  return { default: log, mediaLog: log };
});

import { PhoneKeepsProvider } from '../cast/usePhoneKeeps.jsx';
import { DispatchContext } from '../cast/DispatchProvider.jsx';
import { PhoneKeepsView } from './PhoneKeepsView.jsx';
import { resetShelfSummaries } from '../browse/shelfSummaries.js';
import { FleetContext } from '../fleet/FleetProvider.jsx';

const wrap = () => render(
  <MantineProvider>
    <DispatchContext.Provider value={null}><PhoneKeepsProvider><PhoneKeepsView deviceId="phone" /></PhoneKeepsProvider></DispatchContext.Provider>
  </MantineProvider>,
);
// The window as a media query sees it: `width` in px answers min-width and max-width.
const atWidth = (width) => vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
  const min = /min-width:\s*(\d+)px/.exec(query); const max = /max-width:\s*(\d+)px/.exec(query);
  const matches = (!min || width >= Number(min[1])) && (!max || width <= Number(max[1]));
  return { matches, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} };
});
const FLEET = [
  { id: 'livingroom-tv', name: 'Living Room TV', type: 'shield-tv', location: 'Living Room' },
  { id: 'phone', name: 'Phone', type: 'phone', content_control: { provider: 'phone-inbox' } },
  { id: 'phone-2', name: 'Other Phone', type: 'phone', content_control: { provider: 'phone-inbox' } },
];
const wrapWithFleet = () => render(
  <MantineProvider>
    <FleetContext.Provider value={{ devices: FLEET }}>
      <DispatchContext.Provider value={null}><PhoneKeepsProvider><PhoneKeepsView deviceId="phone" /></PhoneKeepsProvider></DispatchContext.Provider>
    </FleetContext.Provider>
  </MantineProvider>,
);
const view = (over = {}) => ({ ok: true, installs: [], waiting: [], received: [], refused: [], kept: {}, ...over });

beforeEach(() => { resetShelfSummaries(); vi.restoreAllMocks(); vi.clearAllMocks(); delete nav.replace; list = known; });

describe('PhoneKeepsView', () => {
  it('leads with the install in use, lists what earlier installs still hold and counts the idle ones', async () => {
    apiMock.mockResolvedValue(view({
      installs: [
        { installId: 'now', model: 'SM-S921U', current: true, live: true, lastPollAt: new Date().toISOString() },
        { installId: 'old', model: 'SM-S921U', lastPollAt: '2026-12-15T20:32:34.000Z' },
        { installId: 'idle1', model: 'SM-S921U', lastPollAt: '2026-12-17T02:30:07.000Z' },
        { installId: 'idle2', model: 'SM-S921U', lastPollAt: '2026-12-17T02:52:09.000Z' },
      ],
      kept: { now: { items: [] }, old: { items: [{ contentId: 'plex:618954', title: 'Songs & Story', state: 'ready', bytes: 47512894 }] } },
    }));
    wrap();
    await waitFor(() => expect(screen.getAllByTestId('phone-keeps-item')).toHaveLength(1));
    expect(screen.getByTestId('phone-keeps-view')).toHaveTextContent('Connected now');
    expect(screen.getByTestId('phone-keeps-view')).toHaveTextContent('Nothing kept.');
    expect(screen.getAllByTestId('phone-keeps-install')).toHaveLength(2);
    expect(screen.getByTestId('phone-keeps-idle')).toHaveTextContent(/^2 more installs, last seen .+, kept nothing\.$/);
    fireEvent.click(within(screen.getByTestId('phone-keeps-item')).getByRole('button', { name: 'Songs & Story' }));
    expect(nav.push).toHaveBeenCalledWith('item', { contentId: 'plex:618954' });
    fireEvent.click(screen.getByTestId('phone-keeps-remove'));
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('api/v1/device/phone/unkeep', expect.objectContaining({ contentId: 'plex:618954', installId: 'old' }), 'POST'));
  });

  it('says a phone has not been seen, with a way to check again', async () => {
    apiMock.mockResolvedValue(view());
    wrap();
    expect(await screen.findByTestId('phone-keeps-none')).toHaveTextContent('Phone has not been seen yet.');
    const before = apiMock.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(apiMock.mock.calls.length).toBeGreaterThan(before));
  });

  it('shows what it is waiting for while the first answer is out', () => {
    apiMock.mockReturnValue(new Promise(() => {}));
    wrap();
    expect(screen.getByTestId('phone-keeps-loading')).toHaveTextContent('Asking home what Phone keeps…');
    expect(document.querySelectorAll('.keeps-main .keeps-item')).toHaveLength(6);
  });

  it('a phone that could not be asked says so with Retry, and not that nothing is kept', async () => {
    apiMock.mockImplementation(async (path) => { if (path.includes('/keeps')) throw new Error('down'); return {}; });
    wrap();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Couldn’t load what Phone keeps');
    expect(screen.queryByTestId('phone-keeps-none')).toBeNull();
    apiMock.mockResolvedValue(view());
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('phone-keeps-none')).toBeInTheDocument();
    apiMock.mockImplementation(async (path) => { if (path.includes('/keeps')) throw new Error('down'); return {}; });
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByTestId('phone-keeps-stale')).toHaveTextContent('Couldn’t refresh what Phone keeps');
    expect(screen.getByTestId('phone-keeps-none')).toBeInTheDocument();
    apiMock.mockResolvedValue(view());
    fireEvent.click(within(screen.getByTestId('phone-keeps-stale')).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByTestId('phone-keeps-stale')).toBeNull());
  });

  it('says how to keep something and opens the library areas that hold music and books', async () => {
    apiMock.mockImplementation(async (path) => (path === 'api/v1/library'
      ? { groups: [{ title: 'Watch', shelves: [{ key: 'films', title: 'Films', kind: 'film', from: ['plex:6'] }] },
        { title: 'Listen', shelves: [{ key: 'music', title: 'Music', kind: 'music', from: ['plex:5'] }] }] }
      : view()));
    wrap();
    expect(await screen.findByTestId('phone-keeps-area-music')).toHaveTextContent('Music');
    expect(screen.queryByTestId('phone-keeps-area-films')).toBeNull();
    expect(screen.getByTestId('phone-keeps-how')).toHaveTextContent('choose Keep on Phone');
    fireEvent.click(screen.getByTestId('phone-keeps-area-music'));
    expect(nav.push).toHaveBeenCalledWith('catalog', { shelf: 'music', label: 'Music' });
    fireEvent.click(screen.getByTestId('phone-keeps-browse'));
    expect(nav.push).toHaveBeenCalledWith('catalog', {});
  });

  it('on a wide window sits beside the house\'s devices: the phone marked, another phone a click away, the rest opening their page', async () => {
    atWidth(1440);
    nav.replace = vi.fn();
    apiMock.mockResolvedValue(view());
    wrapWithFleet();
    const list = await screen.findByTestId('phone-keeps-devices');
    expect(within(list).getByTestId('phone-keeps-back')).toHaveTextContent('Devices');
    expect(screen.getAllByTestId('phone-keeps-back')).toHaveLength(1);
    expect(within(list).getByTestId('phone-keeps-device-phone')).toHaveAttribute('aria-current', 'page');
    expect(within(list).getByText('TVs, tablets and computers')).toBeInTheDocument();
    fireEvent.click(within(list).getByTestId('phone-keeps-device-livingroom-tv'));
    expect(nav.push).toHaveBeenCalledWith('device', { deviceId: 'livingroom-tv' });
    fireEvent.click(within(list).getByTestId('phone-keeps-device-phone-2'));
    expect(nav.replace).toHaveBeenCalledWith('kept', { deviceId: 'phone-2' });
    // The first read and a phone never seen keep the list beside them.
    expect(await screen.findByTestId('phone-keeps-none')).toHaveTextContent('Phone has not been seen yet.');
    expect(screen.getByTestId('phone-keeps-how').querySelectorAll('li')).toHaveLength(3);
  });

  it('has no device list on a narrow window or where there is no fleet to read', async () => {
    atWidth(390);
    apiMock.mockResolvedValue(view());
    wrapWithFleet();
    expect(await screen.findByTestId('phone-keeps-none')).toBeInTheDocument();
    expect(screen.queryByTestId('phone-keeps-devices')).toBeNull();
    expect(screen.getByTestId('phone-keeps-back')).toBeInTheDocument();
  });

  it('on a phone that lists something says how to keep in two sentences; with nothing listed, in its three steps', async () => {
    atWidth(390);
    apiMock.mockResolvedValue(view({
      installs: [{ installId: 'now', model: 'SM-S921U', current: true, live: true, lastPollAt: new Date().toISOString() }],
      kept: { now: { items: [{ contentId: 'plex:618954', title: 'Songs & Story', state: 'ready', bytes: 47512894 }] } },
    }));
    wrap();
    await screen.findByTestId('phone-keeps-item');
    const how = screen.getByTestId('phone-keeps-how');
    expect(how).toHaveAttribute('data-brief');
    expect(how).toHaveTextContent('choose Keep on Phone. An open app takes it at once. A closed one checks in within 15 minutes.');
    expect(how.querySelectorAll('li')).toHaveLength(0);
  });
});

describe('PhoneKeepsView: every wait ends', () => {
  afterEach(() => { vi.useRealTimers(); });
  const status = () => screen.getByTestId('phone-keeps-loading');
  const retry = () => within(screen.getByRole('alert')).getByRole('button', { name: 'Retry' });
  const keepsReads = () => apiMock.mock.calls.filter(([url]) => String(url).endsWith('/keeps'));

  it('a list of devices that failed says so, and Retry reads that list again', async () => {
    const refresh = vi.fn(async () => {});
    list = { devices: [], loading: false, error: new Error('down'), refresh };
    wrap();
    expect(status()).toHaveTextContent('Home did not answer.');
    fireEvent.click(retry());
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(keepsReads()).toHaveLength(0);
  });

  it('a phone that is not among the devices is named as such, with Retry', async () => {
    list = { ...known, devices: [{ ...PHONE, id: 'other', name: 'Other' }] };
    apiMock.mockResolvedValue(view());
    await act(async () => { wrap(); });
    expect(status()).toHaveTextContent('phone is not among the devices of this home.');
    expect(retry()).toBeInTheDocument();
  });

  it('Retry shows that it is asking, then what came', async () => {
    let answer; let asked = 0;
    apiMock.mockImplementation((url) => {
      if (!String(url).endsWith('/keeps')) return Promise.resolve({});
      asked += 1;
      return asked === 1 ? Promise.reject(new Error('down')) : new Promise((resolve) => { answer = resolve; });
    });
    wrap();
    fireEvent.click(within(await screen.findByRole('alert')).getByRole('button', { name: 'Retry' }));
    expect(status()).toHaveTextContent('Asking home what Phone keeps…');
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => { answer(view()); });
    expect(await screen.findByTestId('phone-keeps-none')).toBeInTheDocument();
  });

  it('a read that never answers fails after a while, and Retry starts another', async () => {
    vi.useFakeTimers();
    apiMock.mockImplementation((url) => (String(url).endsWith('/keeps') ? new Promise(() => {}) : Promise.resolve({})));
    wrap();
    await act(async () => { vi.advanceTimersByTime(4_000); });
    expect(status()).toHaveTextContent('Asking home');
    await act(async () => { vi.advanceTimersByTime(1_500); });
    expect(status()).toHaveTextContent('Home did not answer.');
    fireEvent.click(retry());
    await act(async () => {});
    expect(keepsReads()).toHaveLength(2);
    expect(status()).toHaveTextContent('Asking home');
    await act(async () => { vi.advanceTimersByTime(5_500); });
    expect(status()).toHaveTextContent('Home did not answer.');
  });
});

it.each([[401, 'Sign in to see what Phone keeps', 'Sign in'], [403, 'This browser can’t see what Phone keeps', null]])('a phone whose list is refused with %i says so and has no Retry', async (status, words, action) => {
  apiMock.mockImplementation((path) => (path.includes('/keeps') ? Promise.reject(Object.assign(new Error('refused'), { status })) : Promise.resolve({})));
  wrap();
  expect(await screen.findByRole('alert')).toHaveTextContent(words + (action ?? ''));
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  expect(screen.getByTestId('phone-keeps-view')).not.toHaveTextContent('Home did not answer');
});
