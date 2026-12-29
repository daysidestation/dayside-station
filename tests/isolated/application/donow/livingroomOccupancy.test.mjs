/**
 * EV1: only activity on the living-room TV itself marks that TV occupied.
 * Fakes only: a fake bus, a fake power sensor, a fake screen activity snapshot.
 */
import { describe, it, expect, vi } from 'vitest';
import { PlaybackPresenceTracker } from "../../../../__app_modules/household/donow/server/application/presence/PlaybackPresenceTracker.mjs";
import { LivingroomTvSurface } from "../../../../__app_modules/household/donow/server/application/surfaces/LivingroomTvSurface.mjs";

const TV = 'tv-one';
const START_MS = Date.parse('2026-07-30T10:00:00.000Z');
const quietLogger = { info() {}, warn() {}, error() {}, debug() {} };

function wire({ isOn = async () => true, playingOn = () => new Set(), withActivity = true, isPlaying } = {}) {
  let now = START_MS;
  const clock = () => new Date(now);
  const handlers = new Set();
  const activitySource = { observePlaybackActivity: (handler) => { handlers.add(handler); return () => handlers.delete(handler); } };
  const screenActivity = withActivity ? { isPlaying: isPlaying ?? ((deviceId) => playingOn().has(deviceId)) } : null;
  const tracker = new PlaybackPresenceTracker({ activitySource, deviceId: TV, screenActivity, clock, logger: quietLogger });
  const surface = new LivingroomTvSurface({ tvState: { isOn }, playback: tracker, deviceId: TV, logger: quietLogger });
  return {
    tracker, surface,
    progress: (payload) => { for (const handler of handlers) handler(payload); },
    advance: (ms) => { now += ms; },
  };
}

// What RecordPlaybackProgress publishes today: no screen identity at all.
const unscopedProgress = { contentId: 'files:lesson-3', type: 'video', assetId: 'lesson-3', percent: 40, playhead: 120, storagePath: 'lessons', timestamp: START_MS };

describe('EV1: living-room TV occupancy needs activity from that TV', () => {
  it('the audit probe: a progress event from a lesson on another device leaves the TV idle', async () => {
    const { surface, progress } = wire();
    expect(await surface.occupancy()).toEqual({ state: 'idle', occupantId: null });
    progress(unscopedProgress);
    expect(await surface.occupancy()).toEqual({ state: 'idle', occupantId: null });
  });

  it('missing identity: the tracker default rejects an event with no screen identity', () => {
    const { tracker, progress } = wire({ withActivity: false });
    progress(unscopedProgress);
    progress({ ...unscopedProgress, deviceId: null });
    expect(tracker.playingRecently()).toBe(false);
  });

  it('another screen: its progress event and its playing state do not count', async () => {
    const { surface, progress } = wire({ playingOn: () => new Set(['tablet-two']) });
    progress({ ...unscopedProgress, deviceId: 'tablet-two' });
    expect(await surface.occupancy()).toEqual({ state: 'idle', occupantId: null });
  });

  it('matching TV: playing on the TV marks it active', async () => {
    const { surface } = wire({ playingOn: () => new Set([TV]) });
    expect(await surface.occupancy()).toEqual({ state: 'active', occupantId: null });
  });

  it('matching TV: a progress event that names the TV marks it active', async () => {
    const { surface, progress } = wire();
    progress({ ...unscopedProgress, deviceId: TV });
    expect(await surface.occupancy()).toEqual({ state: 'active', occupantId: null });
  });

  it('power off: idle even while the TV screen reports playing', async () => {
    const { surface } = wire({ isOn: async () => false, playingOn: () => new Set([TV]) });
    expect(await surface.occupancy()).toEqual({ state: 'idle', occupantId: null });
  });

  it('sensor failure: an unreadable power sensor is unknown', async () => {
    const { surface } = wire({ isOn: async () => { throw new Error('sensor unreachable'); }, playingOn: () => new Set([TV]) });
    expect(await surface.occupancy()).toEqual({ state: 'unknown', occupantId: null });
  });

  it('sensor failure: an unreadable screen activity source is unknown', async () => {
    const { surface } = wire({ isPlaying: () => { throw new Error('tracker gone'); } });
    expect(await surface.occupancy()).toEqual({ state: 'unknown', occupantId: null });
  });

  it('expiry: activity on the TV stops counting after the freshness window', async () => {
    let playing = new Set([TV]);
    const { surface, advance } = wire({ playingOn: () => playing });
    expect((await surface.occupancy()).state).toBe('active');
    playing = new Set();
    advance(60_000);
    expect((await surface.occupancy()).state).toBe('active');
    advance(2 * 60_000 + 1);
    expect((await surface.occupancy()).state).toBe('idle');
  });

  it('with no screen identity configured, nothing is ever accepted', () => {
    const handlers = new Set();
    const tracker = new PlaybackPresenceTracker({
      activitySource: { observePlaybackActivity: (h) => { handlers.add(h); return () => {}; } },
      clock: () => new Date(START_MS),
    });
    for (const handler of handlers) handler(unscopedProgress);
    expect(tracker.playingRecently()).toBe(false);
  });
});
