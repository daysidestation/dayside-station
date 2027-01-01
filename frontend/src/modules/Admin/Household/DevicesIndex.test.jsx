import React, { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: api, DaysideMediaPath: path => path }));
import DevicesIndex from './DevicesIndex.jsx';

const at = new Date().toISOString();
const device = (id, name, more = {}) => ({ id, name, type: 'shield-tv', place: null, icon: null, via: null, now: null, usedAt: [], bootedAt: null,
  vitals: {}, sources: [id], connection: { state: 'connected', lastSeenAt: at, detail: '' }, software: { state: 'none', build: null }, ...more });
const devices = [
  device('red', 'Red headset', { type: 'speaker', now: { state: 'playing', title: 'Guitar Medley', image: null, progress: { kind: 'elapsed', unit: 'seconds', current: 145, total: 406 } } }),
  device('panel', 'Kitchen panel', { type: 'display', connection: { state: 'not-heard', lastSeenAt: '2026-08-23T12:00:00Z', detail: 'wakes every 15 min' } }),
  device('tablet', 'Game tablet', { type: 'android-tablet' }),
];
let fleet, command;
beforeEach(() => {
  fleet = async () => ({ ok: true, at, devices });
  command = async () => ({ ok: true, state: 'done' });
  api.mockImplementation(async (path, body) => {
    if (path.endsWith('/commands')) return command(path, body);
    if (path === '/api/v1/fleet/devices') return fleet();
    if (path.startsWith('/api/v1/fleet/')) return { logs: { available: true, events: [{ at, level: 'info', event: 'screen.opened' }] } };
    if (path === '/api/v1/admin/household/devices') return { devices: [{ id: 'tablet', content_control: { provider: 'dayside-android' } }] };
    return body?.action ? { ok: true } : {};
  });
});
afterEach(() => { cleanup(); api.mockReset(); });
const show = (url = '/') => render(<MantineProvider><MemoryRouter initialEntries={[url]}><DevicesIndex /></MemoryRouter></MantineProvider>);

it('says what is on and what is wrong, and pauses a player', async () => {
  show();
  expect(await screen.findByText('One is playing, and one needs a look')).toBeVisible();
  expect(screen.getByText('2:25 of 6:46')).toBeVisible();
  expect(screen.getByText('last heard from on August 23')).toBeVisible();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Pause Red headset' })));
  expect(api).toHaveBeenCalledWith('/api/v1/device/red/session/transport', { action: 'pause', commandId: expect.any(String) }, 'POST');
});

it('opens a device from the address, with only the actions that device has', async () => {
  show('/?device=tablet');
  const panel = await screen.findByRole('complementary', { name: 'Game tablet' });
  expect(await within(panel).findByRole('link', { name: 'Open console' })).toHaveAttribute('href', '/admin/household/devices/tablet/console');
  expect(await within(panel).findByText('screen.opened')).toBeVisible();
  fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
  fireEvent.click(screen.getByRole('link', { name: 'Kitchen panel' }));
  const other = await screen.findByRole('complementary', { name: 'Kitchen panel' });
  expect(within(other).queryByRole('link', { name: 'Open console' })).toBeNull();
});

it('narrows by tab and by search', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: /^Speakers/ }));
  expect(screen.queryByText('Game tablet')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^All/ }));
  fireEvent.change(screen.getByRole('searchbox', { name: 'Find a device' }), { target: { value: 'nothing here' } });
  expect(screen.getByText('No device matches')).toBeVisible();
});

it('says so when there are no devices', async () => {
  fleet = async () => ({});
  show();
  expect(await screen.findByText('No devices found')).toBeVisible();
});

it('keeps the last answer when Station stops answering, and offers a retry when there was none', async () => {
  fleet = async () => { throw new Error('offline'); };
  const { unmount } = show();
  await waitFor(() => expect(screen.getByRole('button', { name: /retry|try again/i })).toBeVisible());
  unmount();
  fleet = async () => ({ ok: true, at, devices });
  show();
  await screen.findByText('Game tablet');
  fleet = async () => { throw new Error('offline'); };
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Pause Red headset' })));
  expect(await screen.findByText('Devices failed to load')).toBeVisible();
  expect(screen.getByText('Game tablet')).toBeVisible();
});

const twoScreens = device('den', 'Den', { type: 'linux-pc', screens: [
  { id: 'tv', name: 'TV', page: 'den', role: 'main', power: 'on', connection: 'online', build: 'a1b2c3d4e5', commands: ['reload', 'screenshot'] },
  { id: 'desk', name: 'Desk monitor', page: 'den-desk', role: 'sidecar', power: 'off', connection: 'online', build: 'a1b2c3d4e5', commands: ['reload'] },
] });
const openDen = async () => {
  fleet = async () => ({ ok: true, at, devices: [...devices, twoScreens] });
  show('/?device=den');
  return screen.findByRole('region', { name: 'Screens' });
};

it('lists a device with two screens once, and works each screen by itself', async () => {
  const screens = await openDen();
  expect(screen.getAllByRole('link', { name: 'Den' })).toHaveLength(1);
  expect(within(screens).getByText('Main screen, on')).toBeVisible();
  expect(within(screens).getByText('Off')).toBeVisible();
  expect(within(screens).queryByRole('button', { name: 'Screenshot of Desk monitor' })).toBeNull();
  await act(async () => fireEvent.click(within(screens).getByRole('button', { name: 'Reload Desk monitor' })));
  expect(api).toHaveBeenCalledWith('/api/v1/fleet/den-desk/commands', { action: 'reload' }, 'POST');
  expect(await within(screens).findByText('Reloaded.')).toBeVisible();
  command = async () => ({ ok: true, state: 'done', result: { type: 'image/png', data: 'AAAA' } });
  await act(async () => fireEvent.click(within(screens).getByRole('button', { name: 'Screenshot of TV' })));
  expect(await within(screens).findByRole('img', { name: 'TV just now' })).toHaveAttribute('src', 'data:image/png;base64,AAAA');
});

it('says why a screen in use was not reloaded, and reloads it only when told to anyway', async () => {
  const screens = await openDen();
  command = async (path, { interrupt }) => {
    if (interrupt) return { ok: true, state: 'done' };
    throw Object.assign(new Error('HTTP 409'), { status: 409, body: { state: 'in_use', reason: 'It is making sound' } });
  };
  await act(async () => fireEvent.click(within(screens).getByRole('button', { name: 'Reload TV' })));
  expect(await within(screens).findByText('It is making sound.')).toBeVisible();
  await act(async () => fireEvent.click(within(screens).getByRole('button', { name: 'Reload anyway' })));
  expect(api).toHaveBeenCalledWith('/api/v1/fleet/den/commands', { action: 'reload', interrupt: true }, 'POST');
  expect(await within(screens).findByText('Reloaded.')).toBeVisible();
  expect(within(screens).queryByRole('button', { name: 'Reload anyway' })).toBeNull();
});

it('shows no screens for a device that names none', async () => {
  show('/?device=tablet');
  await screen.findByRole('complementary', { name: 'Game tablet' });
  expect(screen.queryByRole('region', { name: 'Screens' })).toBeNull();
});

const loadingInfo = vi.hoisted(() => vi.fn());
vi.mock('#frontend/lib/ui/createAppLogger.js', () => ({
  createAppLogger: () => ({ info: loadingInfo, debug() {}, warn() {}, child: () => ({ info: loadingInfo, debug() {}, warn() {} }) }),
}));

const completions = () => loadingInfo.mock.calls.filter(([event, data]) =>
    event === 'ui.loading.complete' && data.componentId === 'DevicesIndex' && data.regionId === 'list').map(([, data]) => data);

it('settles one DevicesIndex wait per attempt through failure and empty retry', async () => {
  loadingInfo.mockClear();
  const held = Promise.withResolvers();
  fleet = () => held.promise;
  render(<StrictMode><MantineProvider><MemoryRouter><DevicesIndex /></MemoryRouter></MantineProvider></StrictMode>);
  expect(document.querySelector('.ds-slot--loading')).toBeTruthy();
  held.reject(new Error('offline'));
  await screen.findByRole('alert');
  fleet = async () => ({ devices: [] });
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('No devices found');
  const events = completions();
  expect(events.map(e => [e.waitType, e.outcome, e.missing])).toEqual([['api', 'failed', false], ['api', 'empty', false]]);
  expect(new Set(events.map(e => e.waitId)).size).toBe(2);
});

it('keeps DevicesIndex data through a transient refresh failure and clears it on refusal', async () => {
  loadingInfo.mockClear();
  show();
  await screen.findByText('Game tablet');
  const held = Promise.withResolvers();
  fleet = () => held.promise;
  fireEvent(document, new Event('visibilitychange'));
  expect(screen.getByText('Game tablet')).toBeVisible();
  await act(async () => held.reject(new Error('offline')));
  expect(screen.getByText('Game tablet')).toBeVisible();
  fleet = async () => { throw Object.assign(new Error('forbidden'), { status: 403 }); };
  fireEvent(document, new Event('visibilitychange'));
  await waitFor(() => expect(screen.queryByText('Game tablet')).toBeNull());
  expect(completions().map(e => [e.waitType, e.outcome])).toEqual([
    ['api', 'loaded'], ['refresh', 'failed'], ['refresh', 'failed'],
  ]);
});
