/**
 * L18.6: a browser that stored its own volume before the audio mix keeps its
 * loudness. Each case boots the screen twice from the same browser storage,
 * once with a server that has not taken the old value yet and once after it has.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';

const api = vi.hoisted(() => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../frontend/src/lib/api.mjs', () => api);
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => {
  const wsService = { subscribe: () => () => {}, onStatusChange: () => () => {}, send: () => {} };
  return { wsService, default: wsService };
});

const { ScreenVolumeProvider } = await import('./ScreenVolumeProvider.jsx');
const { useScreenVolume, _resetForTests } = await import('../../../../frontend/src/lib/volume/ScreenVolumeContext.js');
const { __resetMixStoreForTests } = await import('../../../audio-mix/browser/runtime/mixStore.js');

const KEY = 'screen-volume-den';
let current;
let mix;
let imports;
function Probe() { current = useScreenVolume(); return null; }

const view = () => ({
  deviceId: 'den', revision: mix.revision, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: {}, migrated: mix.migrated,
  channels: { master: { ...mix.master } }, advertisement: { channels: ['master'], step: 5, locks: [], phoneVolume: 'master' },
});
/** The server's side: it takes the first import and keeps what it is told. */
const server = async (path, data, method = 'GET') => {
  if (method === 'POST' && path.endsWith('/import')) {
    imports.push(data);
    mix = { master: data.channels.master ?? mix.master, migrated: true, revision: mix.revision + 1 };
    return { ok: true, seeded: true, view: view() };
  }
  if (method === 'PUT' && !path.endsWith('/surface')) {
    mix = { ...mix, master: { level: data.level ?? mix.master.level, muted: data.toggleMute ? !mix.master.muted : (data.muted ?? mix.master.muted) }, revision: mix.revision + 1 };
    return { ok: true, appliedAs: { channel: 'master', ...mix.master, revision: mix.revision } };
  }
  return view();
};

const boot = async (volume, deviceId) => {
  cleanup();
  _resetForTests();
  __resetMixStoreForTests();
  render(<ScreenVolumeProvider deviceId={deviceId} screenId="den" {...volume}><Probe /></ScreenVolumeProvider>);
  const first = current.effectiveMaster;
  for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve(); });
  return { first, settled: current.effectiveMaster };
};
const db = (gain) => 20 * Math.log10(gain);
/** The same loudness: silence stays silence, anything else within half a step (1 dB). */
const expectGain = (gain, old) => {
  if (old === 0) expect(gain).toBe(0);
  else expect(Math.abs(db(gain) - db(old))).toBeLessThanOrEqual(1);
};

beforeEach(() => {
  window.localStorage.clear();
  mix = { master: { level: 100, muted: false }, migrated: false, revision: 1 };
  imports = [];
  api.DaysideAPI.mockReset();
  api.DaysideAPI.mockImplementation(server);
});
afterEach(() => cleanup());

// `old`: the gain the screen played at before the mix, worked out by hand from its settings.
const CASES = [
  { name: 'fixed', stored: { master: 0.2, muted: true }, volume: { fixed: true, rangeDb: 40 }, old: 1 },
  { name: 'muted', stored: { master: 0.5, muted: true }, volume: { rangeDb: 40 }, old: 0, unmuted: 0.1 },
  { name: 'zero', stored: { master: 0 }, volume: { rangeDb: 40, defaultMaster: 0.75 }, old: 0, unmuted: 10 ** (-10 / 20) },
  { name: 'full under a ceiling', stored: { master: 1 }, volume: { outputCeiling: 0.5 }, old: 0.5 },
  { name: 'shaped, then under a ceiling', stored: { master: 0.5 }, volume: { curveExponent: 2, outputCeiling: 0.8 }, old: 0.2 },
  { name: 'low but audible', stored: { master: 0.02 }, volume: {}, old: 0.02 },
];

describe.each([['with a server', 'den'], ['with no device id', null]])('a stored screen volume over two boots, %s (L18.6)', (_name, deviceId) => {
  it.each(CASES)('$name: the same loudness, and the old key is kept', async ({ stored, volume, old, unmuted }) => {
    const raw = JSON.stringify(stored);
    window.localStorage.setItem(KEY, raw);
    const one = await boot(volume, deviceId);
    const two = await boot(volume, deviceId);
    // Also before the server answers: no burst at the server's own level.
    for (const gain of [one.first, one.settled, two.first, two.settled]) expectGain(gain, old);
    expect(imports).toHaveLength(deviceId ? 1 : 0);
    expect(window.localStorage.getItem(KEY)).toBe(raw);
    if (unmuted !== undefined) {
      await act(async () => { current.toggleMute(); });
      expectGain(current.effectiveMaster, unmuted);
    }
  });

  it('a level below the household range is the lowest audible step, never silence', async () => {
    window.localStorage.setItem(KEY, JSON.stringify({ master: 0.002 }));
    const one = await boot({}, deviceId);
    const two = await boot({}, deviceId);
    for (const gain of [one.first, one.settled, two.first, two.settled]) expect(db(gain)).toBeCloseTo(-38, 6);
  });

  it('a level set after the import is what the next boot plays, not the old key', async () => {
    window.localStorage.setItem(KEY, JSON.stringify({ master: 0.5 }));
    await boot({ rangeDb: 40 }, deviceId);
    await act(async () => { current.setMaster(0.8); });
    const two = await boot({ rangeDb: 40 }, deviceId);
    for (const gain of [two.first, two.settled]) expect(db(gain)).toBeCloseTo(-8, 6);
    expect(imports).toHaveLength(deviceId ? 1 : 0);
  });
});
