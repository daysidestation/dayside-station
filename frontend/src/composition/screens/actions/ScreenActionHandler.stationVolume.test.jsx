// @vitest-environment dayside-dom
import React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { StationApp } from '../../../../../__capabilities/screen-host/browser/station.mjs';
import { ScreenOverlayProvider } from '../../../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import { getMixStore, useMix } from '../../../../../__capabilities/audio-mix/browser/public.js';
import { DaysideAPI } from '../../../lib/api.mjs';
import { ScreenActionHandler } from './ScreenActionHandler.jsx';

vi.mock('../../../../../__app_modules/media/media-library/browser/menu.mjs', () => ({ default: () => null }));
vi.mock('../../../../../__capabilities/playback/browser/player/Player.jsx', () => ({ default: () => null }));
vi.mock('../../../services/WebSocketService.js', async original => ({
  ...await original(), wsService: { subscribe: () => () => {} },
}));
vi.mock('../../../lib/api.mjs', async original => ({ ...await original(), DaysideAPI: vi.fn() }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const master = () => getMixStore().getView().channels.master;
const writes = () => DaysideAPI.mock.calls.filter(([path,, method]) => path.endsWith('/mix') && method === 'PUT').map(([, body]) => body);
const key = key => act(async () => { fireEvent.keyDown(document.querySelector('[data-station]'), { key }); });

async function mount(extra = {}) {
  const fleet = Promise.withResolvers();
  let controls, mix;
  DaysideAPI.mockImplementation(async (path, body, method) => {
    if (path === 'api/v1/device/config') return fleet.promise;
    if (path.endsWith('/keyboard/fake')) return {
      AudioVolumeUp: { function: 'volume', params: '+1' },
      AudioVolumeDown: { function: 'volume', params: '-1' },
      AudioVolumeMute: { function: 'volume', params: 'mute_toggle' },
    };
    if (path.endsWith('/mix') && method === 'PUT') return { appliedAs: { ...master(), revision: writes().length } };
    return { migrated: true };
  });
  function Probe() {
    mix = useMix();
    return <ScreenOverlayProvider><ScreenActionHandler /></ScreenOverlayProvider>;
  }
  await act(async () => {
    render(<StationApp config={{ deviceId: 'synthetic', canControl: () => true,
      input: { type: 'remote', keyboard_id: 'fake' }, ...extra }}>
      {value => { controls = value.controls; return <Probe />; }}
    </StationApp>);
  });
  return {
    load: stationDefaults => act(async () => { fleet.resolve({ stationDefaults }); }),
    get controls() { return controls; },
    apply: change => mix.apply({ channel: 'master', ...change }),
  };
}

it.each([false, true])('uses late defaults once and caps the live master (domain %s)', async domain => {
  const h = await mount(domain ? { deviceMix: { app: 'fixture', declaration: { channels: [] } } } : {});
  await h.load({ audio: { level: 0.4, mute: true, ceiling: 0.58 } });
  expect(master()).toEqual({ level: 40, muted: true });
  expect(writes()).toEqual([]);
  await act(async () => { expect(await h.controls.setVolume(1)).toBe('ok'); });
  expect(master()).toEqual({ level: 55, muted: false });
  expect(writes()[0].level).toBe(55);
  await act(async () => { await h.apply({ step: 1 }); });
  expect(master().level).toBe(55);
  expect(writes().at(-1).level).toBe(55);
});

it('keeps phone values across late defaults and enforces disabled keys', async () => {
  const h = await mount();
  const phone = (revision, level) => act(() => {
    getMixStore().setView({ revision, channels: { master: { level, muted: false } } });
  });
  phone(1, 45);
  await h.load({ audio: { level: 0.2, mute: true, ceiling: 0.58 }, controls: { volume: false, mute: false } });
  expect(master()).toEqual({ level: 45, muted: false });
  await key('AudioVolumeDown');
  await key('AudioVolumeMute');
  expect(writes()).toEqual([]);
  phone(2, 80);
  expect(master().level).toBe(55);
  expect(JSON.parse(localStorage.getItem('audio-mix:synthetic')).channels.master.level).toBe(80);
});

it('routes real mapped volume and mute keys through the ceiling', async () => {
  const h = await mount();
  await h.load({ audio: { level: 0.55, ceiling: 0.58 } });
  await key('AudioVolumeUp');
  expect(master().level).toBe(55);
  await key('AudioVolumeDown');
  expect(master().level).toBe(50);
  await key('AudioVolumeMute');
  expect(master()).toEqual({ level: 50, muted: true });
});

it('keeps an existing offline master and does not let volume keys override disabled mute', async () => {
  localStorage.setItem('audio-mix:synthetic', JSON.stringify({ channels: { master: { level: 40, muted: true } } }));
  const h = await mount();
  await h.load({ audio: { level: 0.1, mute: false }, controls: { mute: false } });
  expect(master()).toEqual({ level: 40, muted: true });
  await key('AudioVolumeUp');
  expect(master()).toEqual({ level: 45, muted: true });
  expect(writes()[0]).toMatchObject({ step: 1, muted: true });
});

it('returns fixed mix refusals without sending writes', async () => {
  const h = await mount({ volume: { fixed: true } });
  expect(await h.controls.setVolume(0.2)).toBe('denied');
  expect(await h.controls.mute(true)).toBe('denied');
  expect(writes()).toEqual([]);
});

it('sends idempotent mute values in the same tick and propagates a server refusal', async () => {
  const h = await mount();
  const level = master().level;
  await act(async () => {
    expect(await Promise.all([h.controls.mute(true), h.controls.mute(true)])).toEqual(['ok', 'ok']);
  });
  expect(master()).toEqual({ level, muted: true });
  expect(writes().map(body => body.muted)).toEqual([true, true]);
  DaysideAPI.mockRejectedValueOnce({ status: 409, body: { code: 'MIX_LOCKED' } });
  await act(async () => { expect(await h.controls.mute(false)).toBe('denied'); });
});
