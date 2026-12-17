/**
 * ScreenVolumeProvider is a shim over the audio mix (plan Task 11): the
 * context keeps its old shape (master, effectiveMaster, muted, setMaster,
 * step, toggleMute, stepSize, fade, setFade) while the level lives in the
 * screen's Device Mix as Master on the household curve.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { render, act, cleanup, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../frontend/src/lib/api.mjs', () => api);
const ws = vi.hoisted(() => ({
  wsService: {
    subscribe: vi.fn(() => () => {}),
    onStatusChange: vi.fn(() => () => {}),
    send: vi.fn(),
  },
}));
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => ({ wsService: ws.wsService, default: ws.wsService }));

const { ScreenVolumeProvider } = await import('./ScreenVolumeProvider.jsx');
const {
  useScreenVolume, useEffectiveVolume, getMasterVolume, getMasterMuted, getEffectiveMaster, subscribeMaster, _resetForTests,
} = await import('../../../../frontend/src/lib/volume/ScreenVolumeContext.js');
const { getMixStore, getChannelGain, __resetMixStoreForTests } = await import('../../../audio-mix/browser/runtime/mixStore.js');
const { handleMixConfig } = await import('../../../audio-mix/browser/runtime/mixCommandHandler.js');
const { gainFromLevel } = await import('../../../../shared/contracts/audio-mix/levels.mjs');

let current = null;
function Probe() {
  current = useScreenVolume();
  return null;
}

const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };

const serverView = (levels = {}, extra = {}) => ({
  deviceId: 'screen-a', revision: 3, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], migrated: false, contentTrims: {},
  channels: { master: { level: levels.master ?? 70, muted: false } },
  advertisement: { channels: ['master'], step: 5, locks: [], phoneVolume: 'master' },
  ...extra,
});

describe('ScreenVolumeProvider (shim over the audio mix)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    _resetForTests();
    __resetMixStoreForTests();
    api.DaysideAPI.mockReset();
    current = null;
  });
  afterEach(() => cleanup());

  it('imports a stored screen-volume-<id> once as Master with origin migration, and shows no toast', async () => {
    window.localStorage.setItem('screen-volume-s1', JSON.stringify({ master: 0.5, muted: false }));
    const posts = [];
    api.DaysideAPI.mockImplementation((path, data, method = 'GET') => {
      if (method === 'GET') return Promise.resolve(serverView());
      if (method === 'PUT' && path.endsWith('/surface')) return Promise.resolve(serverView());
      if (method === 'POST' && path.endsWith('/import')) {
        posts.push(data);
        return Promise.resolve({ ok: true, seeded: true, view: serverView({ master: data.channels.master.level }, { revision: 4, migrated: true }) });
      }
      return Promise.reject(Object.assign(new Error('unrouted'), { status: 500 }));
    });
    const view = render(
      <ScreenVolumeProvider deviceId="screen-a" screenId="s1" rangeDb={40}><Probe /></ScreenVolumeProvider>,
    );
    await flush();
    expect(posts).toEqual([{ channels: { master: { level: 50, muted: false } }, contentTrims: {} }]);
    expect(current.master).toBeCloseTo(0.5);
    expect(view.container.ownerDocument.querySelector('.mix-toast')).toBeNull();
  });

  it('starts at the browser\'s stored level (legacy curve) before the server answers, else at defaultMaster', () => {
    window.localStorage.setItem('screen-volume-s2', JSON.stringify({ master: 0.5 }));
    render(<ScreenVolumeProvider screenId="s2" rangeDb={40}><Probe /></ScreenVolumeProvider>);
    expect(current.master).toBeCloseTo(0.5);
    cleanup(); __resetMixStoreForTests(); window.localStorage.clear();
    render(<ScreenVolumeProvider screenId="s3" defaultMaster={0.7} rangeDb={40}><Probe /></ScreenVolumeProvider>);
    expect(current.master).toBeCloseTo(0.7);
  });

  it('step(+0.1) moves Master one grid step (5) with origin local-key and shows the toast', async () => {
    render(<ScreenVolumeProvider screenId="s4" defaultMaster={0.5} rangeDb={40}><Probe /></ScreenVolumeProvider>);
    expect(current.stepSize).toBe(0.05);
    await act(async () => { current.step(+0.1); });
    expect(current.master).toBeCloseTo(0.55);
    expect(getMixStore().lastChange()).toMatchObject({ channel: 'master', level: 55, origin: 'local-key' });
    await waitFor(() => expect(document.querySelector('.mix-toast')).not.toBeNull());
    await act(async () => { current.step(-0.1); });
    expect(current.master).toBeCloseTo(0.5);
  });

  it('setMaster(x) snaps to the grid with origin local-touch (no toast)', async () => {
    render(<ScreenVolumeProvider screenId="s5" defaultMaster={0.5} rangeDb={40}><Probe /></ScreenVolumeProvider>);
    await act(async () => { current.setMaster(0.42); });
    expect(current.master).toBeCloseTo(0.4);
    expect(getMixStore().lastChange()).toMatchObject({ level: 40, origin: 'local-touch' });
    expect(document.querySelector('.mix-toast')).toBeNull();
  });

  it('toggleMute mutes (master reads 0) and restores the level', async () => {
    render(<ScreenVolumeProvider screenId="s6" defaultMaster={0.5} rangeDb={40}><Probe /></ScreenVolumeProvider>);
    await act(async () => { current.toggleMute(); });
    expect(current.muted).toBe(true);
    expect(current.master).toBe(0);
    expect(current.effectiveMaster).toBe(0);
    expect(getMasterMuted()).toBe(true);
    await act(async () => { current.toggleMute(); });
    expect(current.muted).toBe(false);
    expect(current.master).toBeCloseTo(0.5);
  });

  it('effectiveMaster = getChannelGain(master) × fade, mirrored to module state', async () => {
    render(<ScreenVolumeProvider screenId="s7" defaultMaster={0.5} rangeDb={40}><Probe /></ScreenVolumeProvider>);
    expect(current.effectiveMaster).toBeCloseTo(getChannelGain('master'));
    expect(current.effectiveMaster).toBeCloseTo(gainFromLevel(50));
    await act(async () => { current.setFade(0.25); });
    expect(current.fade).toBe(0.25);
    expect(current.master).toBeCloseTo(0.5);
    expect(current.effectiveMaster).toBeCloseTo(gainFromLevel(50) * 0.25);
    expect(getEffectiveMaster()).toBeCloseTo(gainFromLevel(50) * 0.25);
    expect(getMasterVolume()).toBeCloseTo(0.5);
  });

  it('subscribeMaster is told of every change', async () => {
    render(<ScreenVolumeProvider screenId="s8" defaultMaster={0.5} rangeDb={40}><Probe /></ScreenVolumeProvider>);
    const seen = [];
    const off = subscribeMaster((m, muted) => seen.push([Number(m.toFixed(2)), muted]));
    await act(async () => { current.step(+1); });
    off();
    await act(async () => { current.step(+1); });
    expect(seen).toContainEqual([0.55, false]);
    expect(seen).not.toContainEqual([0.6, false]);
  });

  it('useEffectiveVolume multiplies by the effective master', () => {
    let got = null;
    const Local = () => { got = useEffectiveVolume(0.5); return null; };
    render(<ScreenVolumeProvider screenId="s9" defaultMaster={1}><Local /></ScreenVolumeProvider>);
    expect(got).toBeCloseTo(0.5);
  });

  describe('fixed (hardware owns loudness)', () => {
    it('Master is 100 and refuses steps, mute and remote changes even when the server reports no lock', async () => {
      api.DaysideAPI.mockImplementation((path, data, method = 'GET') => {
        if (method === 'GET' || (method === 'PUT' && path.endsWith('/surface'))) return Promise.resolve(serverView({ master: 60 }, { migrated: true }));
        return Promise.reject(Object.assign(new Error('refused'), { status: 409, body: { code: 'MIX_LOCKED' } }));
      });
      render(<ScreenVolumeProvider deviceId="screen-a" screenId="s10" defaultMaster={1} fixed><Probe /></ScreenVolumeProvider>);
      await flush();
      expect(current.master).toBe(1);
      expect(current.effectiveMaster).toBe(1);
      await act(async () => { current.step(-0.1); current.toggleMute(); current.setMaster(0.2); });
      expect(current.master).toBe(1);
      expect(current.muted).toBe(false);
      const res = await handleMixConfig({ setting: 'mix', value: { channel: 'master', step: -1 } });
      expect(res).toMatchObject({ ok: false, code: 'MIX_LOCKED' });
      // Refused locally: no write ever left the screen (only the surface declaration).
      expect(api.DaysideAPI.mock.calls.filter(([p, , m]) => m === 'PUT' && !p.endsWith('/surface'))).toEqual([]);
    });
  });
});

describe('ScreenVolumeContext default (no provider)', () => {
  it('master 1 and a no-op dial', () => {
    let got = null;
    const Local = () => { got = useScreenVolume(); return null; };
    render(<Local />);
    expect(got.master).toBe(1);
    expect(got.effectiveMaster).toBe(1);
    cleanup();
  });
});
