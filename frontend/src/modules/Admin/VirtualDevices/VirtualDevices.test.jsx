import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HRSimTrigger } from '../../../../../__app_modules/wellness/fitness/browser/nav/HRSimTrigger.jsx';
import { __resetKioskEnvCache } from '../../../lib/kioskEnv.js';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import AdminNav from '../AdminNav.jsx';
import { DemoDevices } from './DemoDevices.jsx';
import VirtualDevices from './VirtualDevices.jsx';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', async (original) => ({ ...await original(), DaysideAPI: api }));

const PATH = 'api/v1/admin/virtual-devices';
const T = '2026-12-24T15:00:00.000Z';
const device = (id, name, more) => ({ id, name, kind: 'x', place: 'Gym', apps: ['Fitness'], actions: [], faults: [], fault: null, connected: true, reading: null, running: null, ...more });
const pace = { id: 'rpm', label: 'Pedal speed', type: 'number', min: 0, max: 120, step: 1, start: 80, unit: 'turns a minute' };
const bike = (more) => device('bike', 'The Spinach Cycle', { actions: [{ id: 'pedal', label: 'Pedal', type: 'hold', values: [pace] }], faults: [{ id: 'stale', label: 'Stuck on its last reading' }], ...more });
const buttons = device('buttons', 'Buttons on The Spinach Cycle', { actions: [{ id: 'press', label: 'Press a button', type: 'event', values: [{ id: 'button', label: 'Button', type: 'choice', options: [{ id: '1_single', label: 'Press button 1: Popeye' }, { id: '4_long', label: 'Hold button 4: Dorothy' }], start: '1_single' }] }] });
const scanner = device('scanner', 'Kitchen scanner', { place: 'Kitchen', apps: ['Health'] });
const running = (visitor) => ({ id: 'run-1', label: 'The Spinach Cycle: pedal', visitor, devices: ['bike'], startedAt: T, endsAt: '2026-12-24T15:14:00.000Z' });
const quietState = { now: T, devices: [bike(), buttons, scanner], sequences: [{ id: 'ride', name: "Popeye's ride", summary: 'Warm up and cool down', place: 'Gym', seconds: 240, devices: [] }], scenes: [], running: [], recent: [] };

let state;
beforeEach(() => {
  state = quietState;
  __resetKioskEnvCache();
  api.mockReset().mockImplementation(async () => { if (state instanceof Error) throw state; return state; });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const inHouse = (children, { demo = true, at = '/admin/virtual-devices' } = {}) => render(<MantineProvider><MemoryRouter initialEntries={[at]}>
  <PublicAuthContext.Provider value={{ data: {}, demo }}>{children}</PublicAuthContext.Provider></MemoryRouter></MantineProvider>);
const page = (options) => inHouse(<Routes><Route path="/admin/virtual-devices" element={<VirtualDevices />} /><Route path="*" element={<p>Somewhere else</p>} /></Routes>, options);
const button = (name) => screen.getByRole('button', { name });
const sent = () => api.mock.calls.filter(([, , method]) => method === 'POST').map(([path, { visitor, ...body }]) => [path.slice(PATH.length + 1), body]);

describe('the page', () => {
  it('gives the next cue of a scene that is running, so that it can be played from beside any app', async () => {
    const scene = { id: 'race', name: 'The race', ends: 'Somebody won.', cues: [{ do: 'They sit down.', press: 'They get on' }] };
    state = { ...quietState, scenes: [scene], running: [{ ...running('one'), label: scene.name, scene: scene.id, cue: 0 }] };
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Next: They get on' }));
    await waitFor(() => expect(sent()).toEqual([['next', { run: 'run-1', cue: 0 }]]));
    state = { ...state, running: [{ ...state.running[0], cue: 1 }] };
    expect(await screen.findByText('Somebody won.', {}, { timeout: 4000 })).toBeTruthy();
  });

  it('groups devices by place and makes one do something', async () => {
    page();
    const card = within(await screen.findByRole('listitem', { name: 'The Spinach Cycle' }));
    expect(screen.getByRole('region', { name: 'Kitchen' })).toBeTruthy();
    fireEvent.change(card.getByLabelText('Pedal speed'), { target: { value: '95' } });
    fireEvent.click(card.getByRole('button', { name: 'Pedal: The Spinach Cycle' }));
    fireEvent.click(button('Hold button 4: Dorothy'));
    fireEvent.click(button("Play Popeye's ride"));
    fireEvent.change(card.getByLabelText('Trouble with The Spinach Cycle'), { target: { value: 'stale' } });
    await waitFor(() => expect(sent()).toEqual([
      ['run', { device: 'bike', action: 'pedal', values: { rpm: 95 } }], ['run', { device: 'buttons', action: 'press', values: { button: '4_long' } }],
      ['run', { sequence: 'ride' }], ['fault', { device: 'bike', fault: 'stale' }],
    ]));
  });

  it('says whose request is running, changes it while it runs, and stops it or everything', async () => {
    state = { ...quietState, devices: [bike({ running: 'run-1', doing: 'pedal', reading: '80 turns a minute' }), buttons], running: [running('somebody')] };
    page();
    expect(await screen.findByText('Started by another visitor, ends by itself in 14 min')).toBeTruthy();
    const slider = screen.getByLabelText('Pedal speed');
    fireEvent.change(slider, { target: { value: '100' } });
    fireEvent.pointerUp(slider);
    fireEvent.click(button('Stop: The Spinach Cycle'));
    fireEvent.click(button('Stop everything'));
    await waitFor(() => expect(sent()).toEqual([['run', { device: 'bike', action: 'pedal', values: { rpm: 100 } }], ['stop', { run: 'run-1' }], ['stop', {}]]));
  });

  it('says why something was refused', async () => {
    page();
    await screen.findByRole('listitem', { name: 'The Spinach Cycle' });
    api.mockRejectedValueOnce(Object.assign(new Error('no'), { status: 409, body: { code: 'nobody_listens', error: 'Nothing in the station listens to this device now.' } }));
    fireEvent.click(button('Press button 1: Popeye'));
    expect((await screen.findByRole('alert')).textContent).toContain('Nothing in the station listens');
  });
});

describe('the drawer over an app', () => {
  const app = (options) => inHouse(<DemoDevices />, { at: '/fitness', ...options });

  it('opens on the devices the app listens to, and gives the focus back when it closes', async () => {
    app();
    fireEvent.click(await screen.findByRole('button', { name: /^Devices/ }));
    const drawer = within(await screen.findByRole('complementary', { name: 'Devices' }));
    expect(await drawer.findByRole('listitem', { name: 'The Spinach Cycle' })).toBeTruthy();
    expect(drawer.queryByRole('listitem', { name: 'Kitchen scanner' })).toBeNull();
    fireEvent.click(drawer.getByRole('button', { name: 'Kitchen' }));
    expect(drawer.getByRole('listitem', { name: 'Kitchen scanner' })).toBeTruthy();
    fireEvent.click(drawer.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(document.activeElement).toBe(button(/^Devices/)));
  });

  it('asks a visitor without rights to sign in', async () => {
    state = Object.assign(new Error('no'), { status: 401 });
    app();
    fireEvent.click(await screen.findByRole('button', { name: /^Devices/ }));
    expect((await screen.findByRole('link', { name: 'Sign in as an administrator' })).getAttribute('href')).toBe('/admin/virtual-devices');
  });

  it('stays away from its own page and from a display of the household', async () => {
    app({ at: '/admin/virtual-devices' });
    await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    vi.stubGlobal('location', { ...window.location, search: '?kiosk=1', hostname: 'demo.example.test' });
    __resetKioskEnvCache();
    app();
    await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('stays out of the windows of a scene, which are filmed', async () => {
    window.name = 'scene-family-race-0';
    try {
      app();
      await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
      expect(screen.queryByRole('button')).toBeNull();
    } finally { window.name = ''; }
  });
});

describe('an ordinary household', () => {
  it('has no page, no menu entry, no button, and asks the server for nothing', async () => {
    page({ demo: false });
    expect(screen.getByText('Somewhere else')).toBeTruthy();
    inHouse(<><DemoDevices /><AdminNav /></>, { demo: false, at: '/fitness' });
    await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    expect(screen.queryByRole('link', { name: 'Devices' })?.getAttribute('href') ?? '').not.toContain('virtual-devices');
    expect(document.body.innerHTML).not.toContain('virtual-devices');
    expect(api.mock.calls.filter(([path]) => path.startsWith(PATH))).toEqual([]);
  });

  it('keeps the gear in Fitness, which the demo replaces', () => {
    const { unmount } = inHouse(<HRSimTrigger />, { demo: false });
    expect(screen.getByTitle('Open HR Simulation Panel')).toBeTruthy();
    unmount();
    inHouse(<HRSimTrigger />);
    expect(screen.queryByTitle('Open HR Simulation Panel')).toBeNull();
  });
});
