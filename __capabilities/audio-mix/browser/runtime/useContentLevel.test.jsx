import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';

vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => {
  const wsService = { subscribe: vi.fn(() => () => {}), onStatusChange: vi.fn(() => () => {}) };
  return { wsService, default: wsService };
});

const { MixProvider } = await import('./MixProvider.jsx');
const { useContentLevel } = await import('./useContentLevel.js');
const { bindSource, __resetBindingsForTests } = await import('./bindSource.js');
const { getMixStore, __resetMixStoreForTests } = await import('./mixStore.js');
const { __setMixLoggerForTests } = await import('./mixLog.js');
const { normalizeMixDeclaration } = await import('../../../../shared/contracts/audio-mix/assetMap.mjs');

const DECL = normalizeMixDeclaration({
  channels: ['video', 'music'], defaultChannel: 'video',
  assets: { 'plex:*': { channel: 'video', trim: -4.9 }, 'playlist:*': { channel: 'music' } },
});

let ctl = null;
const Probe = () => { ctl = useContentLevel('video'); return null; };
const gainNode = () => ({ gain: { value: 1, setTargetAtTime: vi.fn() }, context: { currentTime: 0 } });

function mount({ video = 50, trims = {} } = {}) {
  const out = render(
    <MixProvider app="app-a" declaration={DECL} defaults={{ video, music: 50, master: 100 }} toast={false}><Probe /></MixProvider>,
  );
  const v = getMixStore().getView();
  act(() => { getMixStore().setView({ ...v, contentTrims: trims }, { authoritative: true }); });
  return out;
}

describe('useContentLevel', () => {
  let logger;
  beforeEach(() => {
    __resetMixStoreForTests();
    __resetBindingsForTests();
    localStorage.clear();
    logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    __setMixLoggerForTests(logger);
    ctl = null;
  });
  afterEach(() => cleanup());

  it('with no content source it is the channel: shows its level, moves it, 0 mutes', async () => {
    mount({ video: 70 });
    expect(ctl.content).toBeNull();
    expect(ctl.level).toBeCloseTo(70, 6);
    await act(async () => { await ctl.set(40); });
    expect(getMixStore().getView().channels.video).toEqual({ level: 40, muted: false });
    await act(async () => { await ctl.set(0); });
    expect(getMixStore().getView().channels.video.muted).toBe(true);
  });

  it('a bound source with a trimSelector: shows the effective level and moves its content trim', async () => {
    mount({ video: 90, trims: { 'plex:show:9': -6 } });
    let unbind;
    act(() => { unbind = bindSource(gainNode(), 'plex:1', { contentSelectors: ['plex:1', 'plex:show:9'], trimSelector: 'plex:show:9' }); });
    // 90 → −4 dB, −4.9, −6 → −14.9 dB → 62.75
    expect(ctl.content).toEqual({ assetId: 'plex:1', selector: 'plex:show:9', trimDb: -6, label: null });
    expect(ctl.over).toBe(0);
    expect(ctl.level).toBeCloseTo(62.75, 6);
    await act(async () => { await ctl.set(70); });
    const view = getMixStore().getView();
    expect(view.channels.video.level).toBe(90);
    expect(view.contentTrims['plex:show:9']).toBeCloseTo(-3.1, 6);
    expect(ctl.level).toBeCloseTo(70, 6);
    expect(logger.info).toHaveBeenCalledWith('audio-mix.content-level.changed', expect.objectContaining({
      channel: 'video', selector: 'plex:show:9', target: 70, trimDb: -3.1, previousTrimDb: -6, channelLevel: 90, effectiveLevel: 70,
    }));
    act(() => unbind());
    expect(ctl.content).toBeNull();
  });

  it('0 mutes the channel and leaves the trim; the next move unmutes', async () => {
    mount({ video: 90, trims: { 'plex:show:9': -6 } });
    act(() => { bindSource(gainNode(), 'plex:1', { contentSelectors: ['plex:1', 'plex:show:9'], trimSelector: 'plex:show:9' }); });
    await act(async () => { await ctl.set(0); });
    expect(getMixStore().getView().channels.video).toEqual({ level: 90, muted: true });
    expect(getMixStore().getView().contentTrims['plex:show:9']).toBe(-6);
    expect(ctl.level).toBe(0);
    await act(async () => { await ctl.set(50); });
    expect(getMixStore().getView().channels.video.muted).toBe(false);
    expect(ctl.level).toBeCloseTo(50, 6);
  });

  it('an episode trim that shadows the show is the one moved', async () => {
    mount({ video: 90, trims: { 'plex:1': -10, 'plex:show:9': -6 } });
    act(() => { bindSource(gainNode(), 'plex:1', { contentSelectors: ['plex:1', 'plex:show:9'], trimSelector: 'plex:show:9' }); });
    await act(async () => { await ctl.set(80); });
    expect(getMixStore().getView().contentTrims['plex:show:9']).toBe(-6);
    expect(ctl.content.selector).toBe('plex:1');
    expect(ctl.level).toBeCloseTo(80, 6);
  });
  it('setOver goes past the top of the control: the channel to 100 and the content trim the rest, capped at +20 dB', async () => {
    mount({ video: 90, trims: {} });
    act(() => { bindSource(gainNode(), 'plex:1', { contentSelectors: ['plex:1', 'plex:show:9'], trimSelector: 'plex:show:9', label: 'Quiet Show' }); });
    expect(ctl.content.label).toBe('Quiet Show');
    // 2x: +6 dB over full. The asset's own −4.9 dB is made up by the trim.
    await act(async () => { await ctl.setOver(6); });
    expect(getMixStore().getView().contentTrims['plex:show:9']).toBeCloseTo(10.9, 6);
    expect(getMixStore().getView().channels.video.level).toBe(100);
    expect(ctl.level).toBe(100);
    expect(ctl.over).toBeCloseTo(6, 6);
    // 10x asks for +20 over full; the trim tops out at +20, so it lands 15.1 dB over.
    await act(async () => { await ctl.setOver(20); });
    expect(getMixStore().getView().contentTrims['plex:show:9']).toBe(20);
    expect(ctl.over).toBeCloseTo(15.1, 6);
    expect(logger.info).toHaveBeenCalledWith('audio-mix.content-level.changed', expect.objectContaining({ via: 'over', selector: 'plex:show:9', trimDb: 20, channelLevel: 100 }));
    // A move on the control itself comes back inside its range.
    await act(async () => { await ctl.set(80); });
    expect(ctl.over).toBe(0);
    expect(ctl.level).toBeCloseTo(80, 6);
  });

  it('setOver with nothing playing that names a trim does nothing', async () => {
    mount({ video: 90 });
    let res;
    await act(async () => { res = await ctl.setOver(6); });
    expect(res).toEqual({ ok: false, code: 'UNSUPPORTED' });
  });
});

