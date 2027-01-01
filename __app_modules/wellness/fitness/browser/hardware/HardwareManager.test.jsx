import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { observation, tick, riderSignal } from './evidence.js';
import { HardwareNotice, HardwareProvider, HardwareWidget, HardwareAlert } from './HardwareManager.jsx';
import { station } from './testStation.js';
import { DeviceManager } from '../hooks/fitness/DeviceManager.js';

vi.mock('../../../../../frontend/src/modules/Station/isPublicDisplay.js', () => ({ isPublicDisplay: () => true }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const snapshot = (revision, usable = 1, expected = 2) => ({
  schema: 'hardware.v1', revision, ageMs: 100,
  roles: [{ id: 'radio', kind: 'ant-receiver', expected, usable, state: usable === expected ? 'ready' : usable ? 'degraded' : 'unavailable' }],
  slots: [{ id: 'right', role: 'radio', label: 'Yellow', location: 'Bike wall · port 3', reason: 'usb_descriptor_timeout', actions: ['check'] }],
  topology: [],
});

it('uses compiled counts and only clears on two distinct observations, rejecting retired boots', () => {
  let report = observation(null, snapshot('a.1'), 200);
  expect(report.warning).toBe('1 of 2 receivers working');
  report = observation(report, snapshot('b.1', 1, 1), 300);
  report = observation(report, snapshot('b.1', 1, 1), 400);
  expect(report.warning).toBeTruthy();
  expect(observation(report, snapshot('a.5'), 500)).toBe(report);
  report = observation(report, snapshot('b.2', 1, 1), 600);
  expect(report.warning).toBeNull();
  expect(tick(report, 31000).warning).toBe('Receivers not checked');
  expect(tick(report, 62000).warning).toBe('Hardware not updating');
  expect(observation(report, snapshot('b.3', 0), 63000).warning).toBe('No receiver working');
});

it('distinguishes a steady rate from a frozen count, invalid data and silence without changing scoring', () => {
  const manager = new DeviceManager();
  const read = (now, count, bpm = 116) => {
    vi.spyOn(Date, 'now').mockReturnValue(now);
    return manager.updateDevice('1', 'HR', { BeatCount: count, ComputedHeartRate: bpm });
  };
  read(5000, 1);
  expect(riderSignal(read(11000, 2), 11000, 5000)).toBeNull();
  const frozen = read(17000, 2);
  expect(riderSignal(frozen, 17000, 5000).label).toBe('No reading');
  expect(frozen.heartRate).toBe(116);
  expect(riderSignal(read(18000, 3, null), 18000, 5000).label).toBe('No reading');
  const fresh = read(19000, 4);
  expect(riderSignal(fresh, 19000, 5000)).toBeNull();
  expect(riderSignal(fresh, 27000, 5000)).toEqual({ label: 'No signal', seconds: 8 });
  expect(riderSignal(fresh, 27000, 5000, true).label).toBe('');
  expect(riderSignal({ ...fresh, transport: 'ble' }, 27000, 5000, true).label).toBe('No signal');
});

const WARNING = 'Yellow receiver unplugged';
const usual = (path, body) => ({ ok: true, json: async () => path.includes('history') ? { history: [], events: [] } : body });

it('opens from the warning and gives the place back without remounting the player', async () => {
  vi.stubGlobal('fetch', vi.fn(async path => usual(path, station())));
  render(<HardwareProvider><video /><HardwareAlert /></HardwareProvider>);
  const video = document.querySelector('video');
  video.currentTime = 42;
  const warning = (await screen.findByText(WARNING)).closest('button');
  fireEvent.click(warning);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Yellow receiver isn’t plugged in');
  expect(document.activeElement.dataset.check).toBeDefined();
  fireEvent.click(screen.getByText('Technical details'));
  await screen.findByText('Everything attached to the garage computer');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Yellow receiver isn’t plugged in');
  fireEvent.keyDown(window, { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(warning));
  expect(document.querySelector('video')).toBe(video);
  expect(video.currentTime).toBe(42);
});

it('opens a device from its socket and closes it from the list', async () => {
  vi.stubGlobal('fetch', vi.fn(async path => usual(path, station())));
  render(<HardwareProvider><HardwareAlert /></HardwareProvider>);
  fireEvent.click(await screen.findByText(WARNING));
  const row = () => document.querySelector('[data-slot=camera]');
  expect(row().getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(document.querySelector('[data-port="3-9.2.2"]'));
  expect(row().getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(row());
  expect(row().getAttribute('aria-expanded')).toBe('false');
});

it('checks everything once, says what changed, and closes on lost access', async () => {
  let denied = false;
  let body = station();
  const fetch = vi.fn(async (path, init) => {
    if (denied) return { ok: false, status: 401 };
    if (path.endsWith('/check')) { body = station({ revision: 'a.2', fixed: true }); return { ok: true, json: async () => ({ id: 'one', state: 'verified' }) }; }
    return usual(path, body, init);
  });
  vi.stubGlobal('fetch', fetch);
  render(<HardwareProvider><HardwareAlert /></HardwareProvider>);
  fireEvent.click(await screen.findByText(WARNING));
  fireEvent.click(screen.getByText('Check again'));
  fireEvent.click(screen.getByText('Checking…'));
  await screen.findByText('Yellow receiver is working now.');
  const requests = fetch.mock.calls.filter(([, init]) => init.method === 'POST');
  expect(requests).toHaveLength(1);
  expect(JSON.parse(requests[0][1].body)).toEqual({ revision: 'a.1' });
  denied = true;
  fireEvent.click(screen.getByText('Check again'));
  await screen.findByLabelText('Starting');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('shows a notice only while something is wrong', async () => {
  let body = station({ fixed: true });
  vi.stubGlobal('fetch', vi.fn(async path => usual(path, body)));
  const { unmount } = render(<HardwareProvider><HardwareWidget /><HardwareNotice /><HardwareAlert /></HardwareProvider>);
  await screen.findByText('Working');
  expect(document.querySelector('.hw-notice')).toBeNull();
  expect(document.querySelector('.hw-alert button')).toBeNull();
  unmount();
  body = station();
  render(<HardwareProvider><HardwareWidget /><HardwareNotice /></HardwareProvider>);
  await screen.findByText('Needs attention');
  expect(document.querySelector('.hw-notice').textContent).toBe('Yellow receiver isn’t plugged in');
});

it('keeps the history it has when a later read fails', async () => {
  let fails = false;
  const every = vi.spyOn(globalThis, 'setInterval');
  const fetch = vi.fn(async path => {
    if (!path.includes('history')) return usual(path, station());
    return fails ? { ok: false, status: 503 }
      : { ok: true, json: async () => ({ history: [{ at: 1000, packets: 77 }], events: [] }) };
  });
  vi.stubGlobal('fetch', fetch);
  render(<HardwareProvider><HardwareAlert /></HardwareProvider>);
  fireEvent.click(await screen.findByText(WARNING));
  fireEvent.click(screen.getByText('Technical details'));
  await screen.findByText('77');
  const reads = () => fetch.mock.calls.filter(([path]) => path.includes('history')).length;
  fails = true;
  const before = reads();
  every.mock.calls.filter(([, ms]) => ms === 30000).forEach(([load]) => load());
  await waitFor(() => expect(reads()).toBeGreaterThan(before));
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(screen.getByText('77')).toBeTruthy();
  expect(screen.queryByText(/can’t be read/)).toBeNull();
});

it('asks once more against the latest report when the first one was already old', async () => {
  let body = station();
  const sent = [];
  vi.stubGlobal('fetch', vi.fn(async (path, init) => {
    if (!path.endsWith('/check')) return usual(path, body);
    sent.push(JSON.parse(init.body).revision);
    if (sent.length === 1) { body = station({ revision: 'a.2' }); return { ok: false, status: 409 }; }
    body = station({ revision: 'a.3', fixed: true });
    return { ok: true, json: async () => ({ id: 'one', state: 'verified' }) };
  }));
  render(<HardwareProvider><HardwareAlert /></HardwareProvider>);
  fireEvent.click(await screen.findByText(WARNING));
  fireEvent.click(screen.getByText('Check again'));
  await screen.findByText('Yellow receiver is working now.');
  expect(sent).toEqual(['a.1', 'a.2']);
});

it('answers a refused check at once and frees the button', async () => {
  vi.stubGlobal('fetch', vi.fn(async path => path.endsWith('/check') ? { ok: false, status: 429 } : usual(path, station())));
  render(<HardwareProvider><HardwareAlert /></HardwareProvider>);
  fireEvent.click(await screen.findByText(WARNING));
  fireEvent.click(screen.getByText('Check again'));
  await screen.findByText('Checked a moment ago. Wait a little and try again.');
  expect(screen.getByText('Check again')).toBeTruthy();
});
