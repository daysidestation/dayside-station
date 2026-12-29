// @vitest-environment dayside-dom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { bindControls, StationApp, useStation, useStationOwner } from '../../../../__capabilities/screen-host/browser/station.mjs';
import * as gamepads from '../../../../__capabilities/screen-host/browser/input/adapters/GamepadAdapter.js';
import { getActionBus } from '../../../../__capabilities/screen-host/browser/input.mjs';
import { getWidgetRegistry } from '../../../../__capabilities/screen-host/browser/public.mjs';
import { getMasterVolume, getMasterMuted } from '../../lib/volume/ScreenVolumeContext.js';
import { wsService } from '../../services/WebSocketService.js';

const file = vi.hoisted(() => ({ data: null }));
vi.mock('./useScreenConfig.js', async original => ({
  ...await original(), useScreenConfig: id => ({ data: file.data?.[id] ?? file.data, status: 'ready', error: null, retry: () => {} }),
}));
vi.mock('../../lib/api.mjs', async original => ({ ...await original(), DaysideAPI: vi.fn(async () => ({})) }));

const { ScreenRenderer } = await import('./ScreenRenderer.jsx');
afterEach(cleanup);

// The setting once named a variable of the component above, so only the pages that switched it on crashed.
it.each([undefined, false, true])('draws a screen with refreshWhenIdle: %s', async (refreshWhenIdle) => {
  file.data = { screen: 'den', route: '/screen/den', refreshWhenIdle, websocket: { commands: true, publishState: true, guardrails: { device: 'den-tv' } },
    layout: { direction: 'row', children: [] } };
  const view = render(<MemoryRouter><ScreenRenderer screenId="den" /></MemoryRouter>);
  await waitFor(() => expect(view.container.querySelector('.screen-root')).toBeTruthy());
  expect(screen.queryByText(/not defined|went wrong/i)).toBeNull();
});

it('uses each configured menu on the same screen renderer', async () => {
  const { DaysideAPI } = await import('../../lib/api.mjs');
  const configure = (id, source) => {
    file.data = {
      screen: id, route: '/screen/' + id,
      layout: { direction: 'row', children: [{ widget: 'menu', props: { source } }] },
    };
    return <MemoryRouter><ScreenRenderer screenId={id} /></MemoryRouter>;
  };
  const view = render(configure('synthetic-east', 'synthetic-books'));
  await waitFor(() => expect(DaysideAPI).toHaveBeenCalledWith('api/v1/list/watchlist/synthetic-books/recent_on_top'));
  view.rerender(configure('synthetic-west', 'synthetic-films'));
  await waitFor(() => expect(DaysideAPI).toHaveBeenCalledWith('api/v1/list/watchlist/synthetic-films/recent_on_top'));
});

afterEach(() => vi.restoreAllMocks());

function renderNestedStations() {
  let leases = 0, listeners = 0, station;
  const acquire = gamepads.acquireGamepadInputHost;
  const starts = vi.spyOn(gamepads, 'acquireGamepadInputHost').mockImplementation((...args) => {
    const lease = acquire(...args);
    leases++;
    return { ...lease, release() { leases--; lease.release(); } };
  });
  const subscribe = wsService.subscribe.bind(wsService);
  vi.spyOn(wsService, 'subscribe').mockImplementation((topics, ...args) => {
    const release = subscribe(topics, ...args);
    if (!topics[0]?.startsWith('device-mix:')) return release;
    listeners++;
    return () => { listeners--; release(); };
  });
  function Probe() {
    station = useStation();
    return useStationOwner() ? <span>owned</span> : null;
  }
  const tree = (child, station) => <React.StrictMode>
    <StationApp config={{ kind: 'synthetic', deviceId: 'fixture-one', station }}>
      {child && <StationApp config={{ deviceId: 'fixture-two' }}><Probe /></StationApp>}
    </StationApp>
  </React.StrictMode>;
  const view = render(tree(true));
  return {
    gamepadLeases: () => leases, volumeListeners: () => listeners, starts,
    unmountChild: () => view.rerender(tree(false)), unmount: view.unmount,
    update: settings => view.rerender(tree(true, settings)), current: () => station,
    root: view.container.firstElementChild,
  };
}

it('has one owner across nested station mounts', async () => {
  const h = renderNestedStations();
  await screen.findByText('owned');
  expect(h.gamepadLeases()).toBe(1);
  expect(h.volumeListeners()).toBe(1);
  h.unmountChild();
  expect(h.gamepadLeases()).toBe(1);
  h.unmount();
  expect(h.gamepadLeases()).toBe(0);
  expect(h.volumeListeners()).toBe(0);
});

it('updates orientation and provenance without restarting unrelated services', async () => {
  const h = renderNestedStations();
  await screen.findByText('owned');
  const starts = h.starts.mock.calls.length;
  for (const [width, height, orientation] of [[400, 800, 'portrait'], [800, 400, 'landscape']]) {
    Object.defineProperties(h.root, { clientWidth: { configurable: true, value: width }, clientHeight: { configurable: true, value: height } });
    h.root.getBoundingClientRect = () => ({ width, height, left: 0, top: 0 });
    fireEvent.resize(window);
    expect(h.current().geometry.orientation).toBe(orientation);
    expect(h.root.style.getPropertyValue('--station-width')).toBe(width + 'px');
  }
  h.update({ controls: { mute: false } });
  expect(h.current().settings.sources['controls.mute']).toBe('instance');
  expect(h.current().controls.mute).toBeUndefined();
  expect(h.starts).toHaveBeenCalledTimes(starts);
  h.update({ input: { type: 'touch' } });
  expect(h.starts).toHaveBeenCalledTimes(starts + 1);
  expect(h.volumeListeners()).toBe(1);
});

it('leaves rescue armed when input cannot attach', async () => {
  vi.spyOn(gamepads, 'acquireGamepadInputHost').mockImplementation(() => { throw new Error('offline'); });
  const health = { current: true };
  await act(async () => {
    render(<StationApp inputHealthyRef={health}><div>still visible</div></StationApp>);
  });
  expect(screen.getByText('still visible')).toBeTruthy();
  expect(health.current).toBe(false);
});

it('keeps hardware selectors and the same root while applying screen overrides', async () => {
  const { DaysideAPI } = await import('../../lib/api.mjs');
  const acquire = vi.spyOn(gamepads, 'acquireGamepadInputHost');
  file.data = {
    screen: 'fixture-pad', input: { type: 'numpad', keyboard_id: 'test-pad', gamepad_index: 3 },
    station: { resolution: { width: 800, height: 400 } }, layout: { direction: 'row', children: [] },
  };
  const view = render(<MemoryRouter><ScreenRenderer screenId="fixture-pad" /></MemoryRouter>);
  await waitFor(() => expect(DaysideAPI).toHaveBeenCalledWith('/api/v1/home/keyboard/test-pad'));
  expect(acquire).toHaveBeenCalledWith(expect.anything(), { gamepadIndex: 3 });
  expect(view.container.querySelector('.screen-root[data-station="screen"]').style.width).toBe('800px');
});

it('serializes an explicit power command with a replacement session for the same device', async () => {
  const pending = Promise.withResolvers();
  const api = vi.fn(path => path.endsWith('/on') ? pending.promise : { capabilities: { deviceControl: true } });
  const options = { deviceId: 'fixture-screen', api, canControl: () => true };
  const first = bindControls(options);
  await first.ready;
  const press = first.ports.power('on');
  first.dispose();
  const next = bindControls(options);
  await next.ready;
  expect(await next.powerOff()).toMatchObject({ result: 'busy' });
  pending.resolve({ ok: true });
  expect(await press).toBe('ok');
  expect(await next.powerOff()).toMatchObject({ result: 'ok' });
  next.dispose();
});

it('applies each volume action once across nested Screen renderers', async () => {
  file.data = {
    outer: { screen: 'outer', layout: { children: [{ widget: 'embedded' }] } },
    inner: { screen: 'inner', layout: { children: [{ widget: 'marker' }] } },
  };
  const widgets = {
    embedded: () => <ScreenRenderer screenId="inner" />,
    marker: () => <span>inner mounted</span>,
  };
  const registry = getWidgetRegistry();
  const meta = registry.getMeta.bind(registry);
  vi.spyOn(registry, 'getMeta').mockImplementation(id => widgets[id] ? { requires: [], optional: [] } : meta(id));
  const get = registry.get.bind(registry);
  vi.spyOn(registry, 'get').mockImplementation(id => widgets[id] ?? get(id));
  const view = render(<MemoryRouter><ScreenRenderer screenId="outer" /></MemoryRouter>);
  await screen.findByText('inner mounted');
  const bus = getActionBus();
  const before = getMasterVolume();
  await act(async () => { bus.emit('display:volume', { command: '+1' }); });
  expect(getMasterVolume()).toBeCloseTo(before + 0.05);
  await act(async () => { bus.emit('display:volume', { command: 'mute_toggle' }); });
  expect(getMasterMuted()).toBe(true);
  expect(bus.subscribers.get('display:volume').size).toBe(1);
  view.unmount();
  expect(bus.subscribers.get('display:volume')?.size ?? 0).toBe(0);
});
