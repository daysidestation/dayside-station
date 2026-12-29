// @vitest-environment jsdom
import React from 'react';
import { act, render, fireEvent } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { StationApp, useStation } from '../station.mjs';
import { getActionBus } from '../input/ActionBus.js';

vi.mock('../../../../frontend/src/lib/api.mjs', async original => ({
  ...await original(), DaysideAPI: vi.fn(async () => ({
    stationTypes: { workshop: { resolution: { width: 900 } } },
    devices: { bench: { station: { input: { types: ['pointer', 'keyboard', 'gamepad'] } } } },
  })),
}));

it('mounts a fifth station by kind, resolves device input and shares it with embedded children', async () => {
  let station;
  function Probe() {
    station = useStation();
    return <button>Tool</button>;
  }
  const select = vi.fn();
  const unsubscribe = getActionBus().subscribe('select', select);
  const view = render(<StationApp kind="workshop" deviceId="bench" config={{ input: { type: 'touch' } }}>
    <StationApp kind="embedded"><Probe /></StationApp>
  </StationApp>);
  try {
    await act(async () => {});
    const root = view.container.firstElementChild;
    expect(root.dataset.station).toBe('workshop');
    expect(view.container.querySelectorAll('[data-station]')).toHaveLength(1);
    expect(station.settings.values.resolution).toEqual({ width: 900 });
    expect(station.geometry.scale).toBe(1);
    expect(root.style.getPropertyValue('--station-scale')).toBe('1');
    expect(station.input.types).toEqual(['pointer', 'keyboard', 'gamepad']);
    expect(station.inputHealth).toBe('ready');
    fireEvent.keyDown(root, { key: 'Enter' });
    fireEvent.keyDown(view.getByRole('button'), { key: 'Enter' });
    expect(select).toHaveBeenCalledTimes(1);
    view.rerender(<StationApp kind="workshop" deviceId="bench" config={{ station: { input: { types: [] } } }}><Probe /></StationApp>);
    fireEvent.keyDown(view.container.firstElementChild, { key: 'Enter' });
    expect(select).toHaveBeenCalledTimes(1);
    expect(station.inputHealth).toBe('disabled');
  } finally {
    view.unmount();
    unsubscribe();
  }
});

it('keeps keyboard navigation available with a missing numpad map and reports degraded input', async () => {
  const rescue = { current: true };
  const select = vi.fn();
  const unsubscribe = getActionBus().subscribe('select', select);
  const view = render(<StationApp kind="workshop" inputHealthyRef={rescue}
    config={{ input: { types: ['mouse', 'numpad', 'keyboard'] } }}>
    {({ inputHealth }) => <span>{inputHealth}</span>}
  </StationApp>);
  try {
    await act(async () => {});
    expect(view.container.textContent).toBe('failed');
    expect(rescue.current).toBe(false);
    fireEvent.keyDown(view.container.firstElementChild, { key: 'Enter' });
    expect(select).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    unsubscribe();
  }
});

it('owns volume commands without a Screen renderer and reports browser connectivity', async () => {
  const { getMixStore } = await import('../../../audio-mix/browser/public.js');
  const bus = getActionBus();
  let current;
  const view = render(<StationApp kind="workshop">
    {value => { current = value; return <span>Workbench</span>; }}
  </StationApp>);
  await act(async () => {});
  expect(current.kind).toBe('workshop');
  expect(current.connection.online).toBe(true);
  act(() => window.dispatchEvent(new Event('offline')));
  expect(current.connection.online).toBe(false);
  expect(bus.subscribers.get('display:volume').size).toBe(1);
  const muted = () => getMixStore().getView().channels.master.muted;
  const before = muted();
  await act(async () => { bus.emit('display:volume', { command: 'mute_toggle' }); });
  expect(muted()).toBe(!before);
  view.unmount();
  expect(bus.subscribers.get('display:volume').size).toBe(0);
});
