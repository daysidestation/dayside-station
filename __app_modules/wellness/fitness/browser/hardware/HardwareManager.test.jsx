import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { observation, tick, riderSignal } from './evidence.js';
import { HardwareProvider, HardwareWidget, ReceiverWarning } from './HardwareManager.jsx';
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
  expect(report.warning).toBe('ANT+ · 1 of 2');
  report = observation(report, snapshot('b.1', 1, 1), 300);
  report = observation(report, snapshot('b.1', 1, 1), 400);
  expect(report.warning).toBeTruthy();
  expect(observation(report, snapshot('a.5'), 500)).toBe(report);
  report = observation(report, snapshot('b.2', 1, 1), 600);
  expect(report.warning).toBeNull();
  expect(tick(report, 31000).warning).toBe('Receiver status unknown');
  expect(tick(report, 62000).warning).toBe('Station offline');
  expect(observation(report, snapshot('b.3', 0), 63000).warning).toBe('ANT+ unavailable');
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

it('opens a receiver by stable slot and returns through the list without remounting the player', async () => {
  const fetch = vi.fn(async path => ({ ok: true, json: async () => path.includes('history') ? { history: [], events: [] } : snapshot('a.1') }));
  vi.stubGlobal('fetch', fetch);
  render(<HardwareProvider><video /><HardwareWidget /><ReceiverWarning /></HardwareProvider>);
  const video = document.querySelector('video');
  video.currentTime = 42;
  const warning = await screen.findByText('ANT+ · 1 of 2');
  fireEvent.click(warning);
  await screen.findByText('Signal strength unavailable');
  expect(screen.getByText('USB identification timed out')).toBeTruthy();
  expect(screen.queryByText('Recover')).toBeNull();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(document.activeElement.dataset.slot).toBe('right');
  fireEvent.keyDown(window, { key: 'ArrowDown' });
  expect(document.activeElement.dataset.slot).toBe('@all');
  fireEvent.keyDown(window, { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(warning));
  expect(document.querySelector('video')).toBe(video);
  expect(video.currentTime).toBe(42);
});

it('sends a slot and revision once, keeps evidence after command success, and clears on lost access', async () => {
  let denied = false;
  const fetch = vi.fn(async path => {
    if (denied) return { ok: false, status: 401 };
    if (path.endsWith('/check')) return { ok: true, json: async () => ({ id: 'one', state: 'verified' }) };
    return { ok: true, json: async () => path.includes('history') ? { history: [], events: [] } : snapshot('a.1') };
  });
  vi.stubGlobal('fetch', fetch);
  render(<HardwareProvider><HardwareWidget /><ReceiverWarning /></HardwareProvider>);
  fireEvent.click(await screen.findByText('ANT+ · 1 of 2'));
  fireEvent.click(screen.getByText('Check again'));
  await screen.findByText('Verified');
  const requests = fetch.mock.calls.filter(([, init]) => init.method === 'POST');
  expect(requests).toHaveLength(1);
  expect(JSON.parse(requests[0][1].body)).toEqual({ slot: 'right', revision: 'a.1' });
  expect(screen.getByText('ANT+ · 1 of 2')).toBeTruthy();
  denied = true;
  fireEvent.click(screen.getByText('Check again'));
  await screen.findByLabelText('Starting');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('ANT+ · 1 of 2')).toBeNull();
});

it('keeps the history it has when a later read fails', async () => {
  let fails = false;
  const every = vi.spyOn(globalThis, 'setInterval');
  const fetch = vi.fn(async path => {
    if (!path.includes('history')) return { ok: true, json: async () => snapshot('a.1') };
    return fails ? { ok: false, status: 503 }
      : { ok: true, json: async () => ({ history: [{ at: 1000, packets: 77 }], events: [] }) };
  });
  vi.stubGlobal('fetch', fetch);
  render(<HardwareProvider><HardwareWidget /><ReceiverWarning /></HardwareProvider>);
  fireEvent.click(await screen.findByText('ANT+ · 1 of 2'));
  await screen.findByText('77');
  const reads = () => fetch.mock.calls.filter(([path]) => path.includes('history')).length;
  fails = true;
  const before = reads();
  every.mock.calls.filter(([, ms]) => ms === 30000).forEach(([load]) => load());
  await waitFor(() => expect(reads()).toBeGreaterThan(before));
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(screen.getByText('77')).toBeTruthy();
  expect(screen.queryByText('History unavailable')).toBeNull();
});
