// @vitest-environment dayside-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { bindSource, __resetBindingsForTests } from './bindSource.js';
import { useCallLevels } from './callAdjustments.js';
import { getMixStore, getChannelGain, __resetMixStoreForTests } from './mixStore.js';
import { getDuckManager, __resetDuckManagerForTests } from './ducks.js';
import { normalizeMixDeclaration } from '../../../../shared/contracts/audio-mix/assetMap.mjs';
import { gainFromLevel } from '../../../../shared/contracts/audio-mix/levels.mjs';

const channels = levels => Object.fromEntries(Object.entries(levels).map(([id, level]) => [id, { level, muted: false }]));
const serve = (levels, extra) => getMixStore().setView({ revision: 1 + (getMixStore().getServerRevision() ?? 0), step: 5, locks: [], contentTrims: {}, channels: channels(levels), ...extra });
let video, playing, unbind;

beforeEach(() => {
  vi.useFakeTimers();
  __resetMixStoreForTests(); __resetDuckManagerForTests(); __resetBindingsForTests();
  getMixStore().setDeclaration(normalizeMixDeclaration({ channels: ['video', 'effects'], assets: { 'plex:*': { channel: 'video' }, horn: { channel: 'effects' } }, safety: { alarm: { level: 90 } } }));
  serve({ master: 100, video: 50, effects: 70 });
  video = document.createElement('video');
  playing = true;
  Object.defineProperty(video, 'paused', { get: () => !playing });
  unbind = bindSource(video, 'plex:1', { label: 'A short film' });
});
afterEach(() => vi.useRealTimers());
const heard = level => expect(video.volume).toBeCloseTo(gainFromLevel(level), 5);
const start = (on = true) => renderHook(props => useCallLevels(props.on), { initialProps: { on } });

describe('levels for the length of a call', () => {
  it('names what plays, takes a level on top of the device’s own, and saves nothing', () => {
    const { result, unmount } = start();
    expect(result.current.levels).toEqual([{ id: 'plex:1', label: 'A short film', value: 50 }]);
    const own = getMixStore().getCacheView();
    act(() => { expect(result.current.setLevel('plex:1', 20)).toBe(true); });
    heard(20);
    expect(result.current.levels[0].value).toBe(20);
    expect(getChannelGain('video')).toBeCloseTo(gainFromLevel(20), 5);
    expect(getMixStore().getView().channels.video.level).toBe(50);
    expect(getMixStore().getCacheView()).toEqual(own);
    expect(getMixStore().getPending()).toEqual({});
    unmount();
    heard(50);
  });

  it('keeps a level that was set while its video is paused', () => {
    const { result } = start();
    act(() => { result.current.setLevel('plex:1', 20); });
    playing = false;
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(result.current.levels[0].value).toBe(20);
    playing = true;
    heard(20);
    act(() => { unbind(); });
    expect(result.current.levels).toEqual([]);
    expect(getChannelGain('video')).toBeCloseTo(gainFromLevel(50), 5);
  });

  it('takes a level for what it still offers, also while that video waits for its stream', () => {
    const { result } = start();
    playing = false;
    act(() => { expect(result.current.setLevel('plex:1', 20)).toBe(true); });
    playing = true;
    act(() => { vi.advanceTimersByTime(2_000); });
    heard(20);
  });

  it('keeps a renewed level for a long call', () => {
    const { result } = start();
    act(() => { result.current.setLevel('plex:1', 20); });
    act(() => { vi.advanceTimersByTime(10 * 60_000); });
    heard(20);
  });

  it('drops a level by itself when nobody renews it for 15 seconds', () => {
    getMixStore().adjust('video', 30, Date.now() + 15_000);
    vi.advanceTimersByTime(14_000);
    heard(30);
    vi.advanceTimersByTime(1_000);
    heard(50);
  });

  it('gives way to a change made on the device, which stays after the call', () => {
    const { result, unmount } = start();
    act(() => { result.current.setLevel('plex:1', 20); });
    // Another channel, or the station repeating itself, is no such change.
    act(() => { serve({ master: 80, video: 50, effects: 30 }); });
    expect(video.volume).toBeCloseTo(gainFromLevel(80) * gainFromLevel(20), 5);
    act(() => { getMixStore().applyLocal({ channel: 'video', level: 65 }, 'local-touch'); serve({ master: 100, video: 50, effects: 70 }); });
    heard(65);
    expect(result.current.levels[0].value).toBe(65);
    unmount();
    heard(65);
  });

  it('refuses what has stopped, what the device muted or locked, and anything before the call', () => {
    const { result, rerender } = start(false);
    expect(result.current.levels).toEqual([]);
    expect(result.current.setLevel('plex:1', 20)).toBe(false);
    rerender({ on: true });
    act(() => { playing = false; vi.advanceTimersByTime(1_000); });
    expect(result.current.levels).toEqual([]);
    expect(result.current.setLevel('plex:1', 20)).toBe(false);
    playing = true;
    act(() => { getMixStore().applyLocal({ channel: 'video', muted: true }, 'local-touch'); vi.advanceTimersByTime(1_000); });
    expect(result.current.levels[0].value).toBe(0);
    expect(result.current.setLevel('plex:1', 20)).toBe(false);
    act(() => { getMixStore().applyLocal({ channel: 'video', muted: false }, 'local-touch'); serve({ master: 100, video: 50, effects: 70 }, { locks: ['video'] }); });
    expect(result.current.setLevel('plex:1', 20)).toBe(false);
    act(() => { unbind(); });
    expect(result.current.setLevel('plex:1', 20)).toBe(false);
    heard(50);
  });

  it('ends a level when the source it was set for stops, so the next one starts at the device’s own', () => {
    const { result } = start();
    act(() => { result.current.setLevel('plex:1', 20); });
    act(() => { unbind(); });
    const next = document.createElement('video');
    act(() => { bindSource(next, 'plex:2'); });
    expect(next.volume).toBeCloseTo(gainFromLevel(50), 5);
  });

  it('leaves dips, safety sounds, cues and Master as they were', () => {
    const { result } = start();
    act(() => { result.current.setLevel('plex:1', 20); });
    const alarm = document.createElement('audio'), horn = document.createElement('audio');
    act(() => { bindSource(alarm, 'alarm'); bindSource(horn, 'horn', { transient: true }); });
    expect(alarm.volume).toBeCloseTo(gainFromLevel(90), 5);
    expect(result.current.levels.map(level => level.id)).toEqual(['plex:1']);
    getDuckManager().start({ factor: 0.35, channels: ['video'], durationMs: 1000 });
    expect(video.volume).toBeCloseTo(gainFromLevel(20) * 0.35, 5);
    expect(getMixStore().adjust('master', 20, Date.now() + 15_000)).toBe(false);
  });
});
