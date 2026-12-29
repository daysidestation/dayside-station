import { MantineProvider } from '@mantine/core';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { StationMonitor } from './StationMonitor.jsx';
import { DaysideAPI } from '../../../lib/api.mjs';
import { deviceActivityReader } from '../../../lib/deviceActivity/readDeviceActivity.js';

vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../lib/deviceActivity/readDeviceActivity.js', () => ({ deviceActivityReader: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });
const view = id => <MantineProvider><StationMonitor deviceId={id} source={id + ':screen'} /></MantineProvider>;

it('opens on demand, keeps masked events out, releases both requests on collapse', async () => {
  deviceActivityReader.mockReturnValue({ summary: async () => ({
    revision: 3, activities: [{ id: 'a', schema: 'app.running', version: 1, label: 'Practice', payload: { appId: 'piano' } }],
  }) });
  DaysideAPI.mockResolvedValue({ logs: { available: true, events: [
    { event: 'station.health', at: new Date().toISOString(), station: { width: 1080, height: 720, dpr: 2, kind: 'piano', orientation: 'landscape', inputHealth: 'ready', input: 'keyboard' } },
    { event: 'station.input', at: new Date().toISOString(), station: { deviceClass: 'keyboard', action: 'select', disposition: 'dispatched', phase: 'delivered', elapsedMs: 4 } },
    { event: 'station.input', text: 'private' },
  ] } });
  render(view('desk'));
  expect(deviceActivityReader).not.toHaveBeenCalled();
  const toggle = screen.getByRole('button', { name: 'Station monitor' });
  fireEvent.click(toggle);
  expect(await screen.findByText('Practice')).toBeTruthy();
  expect(await screen.findByText(/1080 × 720/)).toBeTruthy();
  expect(screen.getByText(/select/)).toBeTruthy();
  expect(screen.queryByText(/private/)).toBeNull();
  expect(DaysideAPI.mock.calls[0][0]).toBe('/api/v1/fleet/desk%3Ascreen?q=station&hours=1');
  fireEvent.click(toggle);
  expect(deviceActivityReader.mock.calls[0][1].signal.aborted).toBe(true);
  expect(screen.queryByText('Practice')).toBeNull();
});

it('isolates late replies and distinguishes denied snapshots from a quiet station', async () => {
  let release;
  deviceActivityReader.mockReturnValueOnce({ summary: () => new Promise(resolve => { release = resolve; }) })
    .mockReturnValue({ summary: async () => { throw Object.assign(new Error(), { status: 403 }); } });
  DaysideAPI.mockResolvedValue({ logs: { available: false } });
  const { rerender } = render(view('a'));
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(release).toBeDefined());
  rerender(view('b'));
  release({ revision: 2, activities: [{ id: 'secret', label: 'Private' }] });
  expect(await screen.findByText(/Activity access denied/)).toBeTruthy();
  expect(screen.queryByText('Private')).toBeNull();
  expect(screen.getByText(/log store/i)).toBeTruthy();
});
