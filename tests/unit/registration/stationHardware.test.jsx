// @vitest-environment dayside-dom
import React, { useEffect } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { StationApp, useStation } from '../../../__capabilities/screen-host/browser/station.mjs';
import { DaysideAPI } from '../../../frontend/src/lib/api.mjs';
import { wsService } from '../../../frontend/src/services/WebSocketService.js';
import { PianoMixProvider } from '../../../__app_modules/learning/piano/browser/PianoKiosk/PianoMixContext.jsx';
import { usePianoMix } from '../../../__app_modules/learning/piano/browser/PianoKiosk/usePianoMix.js';
import FitnessApp from '../../../__app_modules/wellness/fitness/browser/FitnessApp.jsx';
import PianoApp from '../../../__app_modules/learning/piano/browser/PianoApp.jsx';
import OwnedPiano from '../../../frontend/src/composition/screens/widgets/OwnedPiano.jsx';

vi.mock('../../../frontend/src/lib/logging/Logger.js', async original => ({
  ...await original(), configure: vi.fn(),
}));
const fixture = vi.hoisted(() => ({ id: 'synthetic', starts: vi.fn(), cc: vi.fn(), live: 0 }));
vi.mock('../../../frontend/src/lib/api.mjs', async original => ({
  ...await original(),
  DaysideAPI: vi.fn(async path => path.endsWith('display-config')
    ? { parsed: { midi: { preferredInputName: 'fixture-keys' }, screensaver: { deviceId: 'synthetic' } } }
    : { parents: [] }),
}));
vi.mock('../../../__app_modules/wellness/fitness/browser/lib/startup.js', async original => ({
  ...await original(), readFitnessDevice: () => fixture.id,
}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/kioskDeviceIdentity.js', () => ({
  get KIOSK_DEVICE_ID() { return fixture.id; },
}));
vi.mock('../../../__app_modules/wellness/fitness/browser/context/FitnessContext.jsx', async original => ({
  ...await original(), FitnessProvider: props => <Probe {...props} />,
}));
vi.mock('../../../__app_modules/learning/piano/browser/PianoKiosk/PianoMidiContext.jsx', async original => ({
  ...await original(),
  usePianoMidi: () => ({ outputConnected: true, sendControlChange: fixture.cc }),
  PianoMidiProvider: props => <PianoMixProvider><Probe {...props} /></PianoMixProvider>,
}));
vi.mock('../../../__app_modules/learning/piano/browser/widget.mjs', () => ({ PianoVisualizer: () => <Probe /> }));
vi.mock('../../../__capabilities/screen-host/browser/piano.mjs', () => ({
  usePianoOwnership: () => ({ isCurrent: () => true }),
}));

function Probe({ preferredInputName }) {
  fixture.station = useStation();
  fixture.mix = usePianoMix();
  useEffect(() => {
    fixture.starts(preferredInputName);
    fixture.live++;
    return () => { fixture.live--; };
  }, []);
  return <span>ready</span>;
}

afterEach(() => {
  cleanup();
  fixture.id = 'synthetic';
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.clear();
});

async function renderHardware(kind) {
  const subscriptions = new Set();
  vi.spyOn(wsService, 'subscribe').mockImplementation(([topic], handler) => {
    if (topic.startsWith('device-mix:')) subscriptions.add(handler);
    return () => subscriptions.delete(handler);
  });
  const view = render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>{kind === 'fitness' ? <FitnessApp /> : kind === 'piano' ? <PianoApp />
    : <StationApp config={{ kind: 'screen', deviceId: 'outer', input: null }}><OwnedPiano /></StationApp>}
  </MemoryRouter>);
  await view.findByText('ready');
  const root = view.container.querySelector('[data-station]');
  expect(root?.dataset.station).toBe(kind);
  return { ...view, subscriptions, rotate() {
    Object.defineProperties(root, { clientWidth: { value: 400 }, clientHeight: { value: 800 } });
    root.getBoundingClientRect = () => ({ width: 400, height: 800, left: 0, top: 0 });
    fireEvent.resize(window);
    expect(fixture.station.geometry.orientation).toBe('portrait');
  } };
}

it.each(['fitness', 'piano'])('retains domain resources on resize in %s', async kind => {
  const h = await renderHardware(kind);
  h.rotate();
  expect(fixture.starts).toHaveBeenCalledTimes(1);
  if (kind === 'piano') expect(fixture.starts).toHaveBeenCalledWith('fixture-keys');
  expect(h.subscriptions.size).toBe(1);
  await act(async () => { expect(await fixture.station.controls.setVolume(0.4)).toBe('ok'); });
  const writes = DaysideAPI.mock.calls.filter(([path,, verb]) => path === 'api/v1/device/synthetic/mix' && verb === 'PUT');
  expect(writes).toHaveLength(1);
  expect(writes[0][1]).toMatchObject({ channel: 'master', level: 40 });
  await act(async () => { expect(await fixture.station.controls.mute(true)).toBe('ok'); });
  expect(DaysideAPI).toHaveBeenCalledWith('api/v1/device/synthetic/mix',
    expect.objectContaining({ channel: 'master', muted: true }), 'PUT');
  expect(await fixture.station.controls.power('off')).toBe('denied');
  h.unmount();
  expect(fixture.live).toBe(0);
  expect(h.subscriptions.size).toBe(0);
});

it('keeps the embedded visualizer on the outer mix and lease', async () => {
  const h = await renderHardware('screen');
  expect(h.container.querySelectorAll('[data-station]')).toHaveLength(1);
  expect(h.subscriptions.size).toBe(1);
  expect(fixture.station.input).toBeNull();
});

it.each([null, 'another-kiosk'])('never borrows the configured piano device for %s', async id => {
  fixture.id = id;
  const h = await renderHardware('piano');
  expect(h.subscriptions.size).toBe(0);
  expect(await fixture.station.controls.setVolume(0.5)).toBe('denied');
  expect(DaysideAPI.mock.calls.some(([path]) => path.includes('synthetic'))).toBe(false);
});

it('applies remote master mute to both piano outputs without rewriting their balance', async () => {
  localStorage.setItem('piano.mix.mediaLevel', '0.4');
  localStorage.setItem('piano.mix.pianoLevel.default', '0.5');
  const h = await renderHardware('piano');
  const [receive] = h.subscriptions;
  const update = (revision, muted) => act(() => receive({
    topic: 'device-mix:synthetic',
    mix: { deviceId: 'synthetic', revision, channels: { master: { level: 100, muted } } },
  }));
  update(1, true);
  expect(fixture.mix.mediaGain).toBe(0);
  expect(fixture.cc).toHaveBeenLastCalledWith(7, 0);
  update(2, false);
  expect(fixture.mix.mediaGain).toBeCloseTo(0.4);
  expect(fixture.cc).toHaveBeenLastCalledWith(7, 64);
  expect(localStorage.getItem('piano.mix.mediaLevel')).toBe('0.4');
  expect(localStorage.getItem('piano.mix.pianoLevel.default')).toBe('0.5');
});
