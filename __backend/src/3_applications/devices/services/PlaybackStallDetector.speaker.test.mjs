import { describe, it, expect, vi } from 'vitest';
import { PlaybackStallDetector } from './PlaybackStallDetector.mjs';

function rig() {
  let listener;
  let now = 1_700_000_000_000;
  const onStall = vi.fn();
  const detector = new PlaybackStallDetector({
    presenceGateway: { subscribeDeviceStates: (l) => { listener = l; return () => {}; } },
    clock: { now: () => now },
    stallThresholdMs: 60_000,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    onStall,
  });
  detector.start();
  const beat = (deviceId, reason = 'heartbeat', said = {}) => listener({
    deviceId, reason, ts: new Date(now).toISOString(),
    snapshot: {
      sessionId: 's', state: 'playing', position: 42,
      currentItem: { contentId: 'plex:222', format: 'audio', title: 'Clair de Lune', duration: 300 },
      queue: { items: [], currentIndex: -1, upNextCount: 0 },
      config: { shuffle: false, repeat: 'off', shader: null, volume: 30 },
      meta: { ownerId: deviceId, updatedAt: new Date(now).toISOString() }, ...said,
    },
  });
  return { detector, onStall, beat, advance: (ms) => { now += ms; } };
}

describe('PlaybackStallDetector and playback-hub speakers', () => {
  it('a speaker frozen for five minutes raises no stall', () => {
    const r = rig();
    for (let i = 0; i < 60; i += 1) { r.beat('speaker-test'); r.advance(5000); }
    expect(r.onStall).not.toHaveBeenCalled();
    expect(r.detector.getStallState('speaker-test')).toBeNull();
  });

  it('the same frozen beats from a screen still raise one', () => {
    const r = rig();
    for (let i = 0; i < 60; i += 1) { r.beat('screen-test'); r.advance(5000); }
    expect(r.onStall).toHaveBeenCalledTimes(1);
  });

  it('a screen whose position could not be read raises none, and ends no episode it had', () => {
    const r = rig();
    for (let i = 0; i < 60; i += 1) { r.beat('screen-test', 'heartbeat', { position: 0, positionKnown: false }); r.advance(5000); }
    expect(r.onStall).not.toHaveBeenCalled();
    for (let i = 0; i < 60; i += 1) { r.beat('screen-test'); r.advance(5000); }
    r.beat('screen-test', 'heartbeat', { position: 0, positionKnown: false });
    expect(r.detector.getStallState('screen-test')).toMatchObject({ position: 42 });
  });

  it('a replay of the last snapshot as unsure is not a fresh sample, so it never raises a stall', () => {
    const r = rig();
    for (let i = 0; i < 60; i += 1) { r.beat('screen-test', 'unsure'); r.advance(5000); }
    expect(r.onStall).not.toHaveBeenCalled();
    expect(r.detector.getStallState('screen-test')).toBeNull();
  });
});
