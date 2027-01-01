import { describe, it, expect, beforeEach } from 'vitest';
import {
  HubFleetBridge,
  mapLaneToSnapshot,
  lockedControlsFor,
  SPEAKER_LOCKED_CONTROLS,
} from "../../../__app_modules/media/media-library/server/application/playback-hub/runtime/HubFleetBridge.mjs";
import { EventBusHubFleetRealtimeAdapter } from "../../../__app_modules/media/media-library/server/adapters/playback-hub/EventBusHubFleetRealtimeAdapter.mjs";
import { SlotStatus } from "../../../__app_modules/media/media-library/server/domain/playback-hub/value-objects/SlotStatus.mjs";
const statusFromFixture = value => new SlotStatus({ ...value, position: value.slot ?? value.position });
import {
  validateDeviceStateBroadcast,
} from '../../../shared/contracts/media/envelopes.mjs';
import {
  validateSessionSnapshot,
} from '../../../shared/contracts/media/shapes.mjs';

const HUB_STATUS_TOPIC = 'playback-hub:status';

/**
 * In-memory event bus: subscribe/broadcast recording. Mirrors the
 * WebSocketEventBus surface the bridge relies on.
 */
class FakeEventBus {
  subscriptions = new Map(); // topic -> handler[]
  broadcasts = [];           // { topic, payload }

  subscribe(topic, handler) {
    if (!this.subscriptions.has(topic)) this.subscriptions.set(topic, []);
    this.subscriptions.get(topic).push(handler);
    return () => {
      const arr = this.subscriptions.get(topic) || [];
      const idx = arr.indexOf(handler);
      if (idx !== -1) arr.splice(idx, 1);
    };
  }

  broadcast(topic, payload) {
    this.broadcasts.push({ topic, payload });
  }

  /** Simulate the HubStatusBroadcaster publishing a status snapshot. */
  emitStatus(devices, fetchedAt = new Date()) {
    const handlers = this.subscriptions.get(HUB_STATUS_TOPIC) || [];
    for (const h of handlers) {
      h({ type: 'playback-hub.status.snapshot', data: { devices, fetchedAt } }, HUB_STATUS_TOPIC);
    }
  }
}

class FakeClock {
  t = 0;
  now() { return this.t; }
  advance(ms) { this.t += ms; }
}

class RecordingLogger {
  records = [];
  debug(event, data) { this.records.push({ level: 'debug', event, data }); }
  info(event, data)  { this.records.push({ level: 'info',  event, data }); }
  warn(event, data)  { this.records.push({ level: 'warn',  event, data }); }
  error(event, data) { this.records.push({ level: 'error', event, data }); }
}

const playingLane = (color = 'red', extra = {}) => statusFromFixture({
  slot: 1,
  color,
  bt_connected: true,
  paused: false,
  now_playing: { queue: { source: 'plex', id: '675465' }, title: 'Clair de Lune' },
  volume: 42,
  playlist_pos: 3,
  playlist_count: 20,
  armed_source: null,
  ...extra,
});

const pausedLane = (color = 'yellow') => statusFromFixture({
  slot: 2,
  color,
  bt_connected: true,
  paused: true,
  now_playing: { queue: { source: 'plex', id: '622829' }, title: 'Lullaby' },
  volume: 30,
  playlist_pos: 0,
  playlist_count: 12,
  armed_source: null,
});

const idleLane = (color = 'white') => statusFromFixture({
  slot: 5,
  color,
  bt_connected: false,
  paused: false,
  now_playing: null,
  volume: null,
  playlist_pos: null,
  playlist_count: null,
  armed_source: null,
});

describe('lockedControlsFor', () => {
  it('unlocks only repeat, and only when the hub supports it', () => {
    const open = lockedControlsFor({ repeat: true });
    expect(open).not.toContain('repeat');
    expect(open).toHaveLength(SPEAKER_LOCKED_CONTROLS.length - 1);
    for (const c of SPEAKER_LOCKED_CONTROLS) if (c !== 'repeat') expect(open).toContain(c);
    expect(SPEAKER_LOCKED_CONTROLS).toHaveLength(6);
    expect(lockedControlsFor({})).toEqual([...SPEAKER_LOCKED_CONTROLS]);
    expect(lockedControlsFor({ repeat: false })).toEqual([...SPEAKER_LOCKED_CONTROLS]);
    expect(lockedControlsFor()).toEqual([...SPEAKER_LOCKED_CONTROLS]);
  });
});

describe('mapLaneToSnapshot repeat', () => {
  const nowIso = '2026-07-14T12:00:00.000Z';
  const map = (extra, features) => mapLaneToSnapshot(playingLane('red', extra), nowIso, null, features).snapshot.config;

  it('shows whether the lane is shuffled, and unlocks shuffle when the hub can change it', () => {
    expect(map({ shuffled: true }, { shuffle: true })).toMatchObject({ shuffle: true });
    expect(map({ shuffled: true }, { shuffle: true }).locked).not.toContain('shuffle');
    expect(map({}, { repeat: true })).toMatchObject({ shuffle: false });
    expect(map({}, { repeat: true }).locked).toContain('shuffle');
    expect(map({ repeatSupported: false }, { shuffle: true }).locked).toContain('shuffle');
  });
  it('shows the lane mode and unlocks repeat when the hub supports it', () => {
    const c = map({ repeat: 'one' }, { repeat: true });
    expect(c.repeat).toBe('one');
    expect(c.locked).not.toContain('repeat');
  });
  it('keeps repeat locked without hub support, yet still shows the lane mode', () => {
    const c = map({ repeat: 'one' });
    expect(c.repeat).toBe('one');
    expect(c.locked).toContain('repeat');
  });
  it('defaults to all when the lane reports none or something invalid', () => {
    expect(map({}, { repeat: true }).repeat).toBe('all');
    expect(map({ repeat: 'sideways' }, { repeat: true }).repeat).toBe('all');
  });
  it('keeps repeat locked on a lane that refuses it (profile lane)', () => {
    const c = map({ repeat: 'all', repeatSupported: false }, { repeat: true });
    expect(c.locked).toContain('repeat');
    expect(map({ repeatSupported: true }, { repeat: true }).locked).not.toContain('repeat');
  });
});

describe('mapLaneToSnapshot', () => {
  const nowIso = '2026-07-14T12:00:00.000Z';

  it('carries the hub\'s own connection words on an idle speaker, so a cast can show its tries', () => {
    const lane = statusFromFixture({
      slot: 5, color: 'white', bt_connected: false, paused: false, now_playing: null, volume: null,
      playlist_pos: null, playlist_count: null, armed_source: null,
      status: 'Speaker off or out of range', status_code: 'absent',
      status_detail: 'reconnecting — 2 tries failed, next in 8 s', willReconnect: true,
    });
    const { snapshot } = mapLaneToSnapshot(lane, nowIso);
    expect(snapshot.state).toBe('idle');
    expect(snapshot.link).toEqual({ code: 'absent', detail: 'reconnecting — 2 tries failed, next in 8 s', willReconnect: true });
  });

  it('says nothing about a link while the speaker plays', () => {
    const { snapshot } = mapLaneToSnapshot(playingLane('red'), nowIso);
    expect(snapshot.link).toBeUndefined();
  });

  it('maps a playing lane to a valid playing SessionSnapshot', () => {
    const { deviceId, snapshot } = mapLaneToSnapshot(playingLane('red'), nowIso);
    expect(deviceId).toBe('speaker-red');
    expect(snapshot.sessionId).toBe('playback-hub-red');
    expect(snapshot.state).toBe('playing');
    expect(snapshot.currentItem).toMatchObject({
      contentId: 'plex:675465',
      format: 'audio',
      title: 'Clair de Lune',
    });
    expect(snapshot.position).toBe(0);
    expect(snapshot.queue.currentIndex).toBe(-1);
    expect(snapshot.config.volume).toBe(42);
    expect(snapshot.meta).toEqual({ ownerId: 'speaker-red', updatedAt: nowIso });
    expect(validateSessionSnapshot(snapshot)).toEqual({ valid: true, errors: [] });
  });

  it.each([0, 3, 19])('keeps the unenumerated native playlist at index -1 when its native cursor is %i', (playlist_pos) => {
    const { snapshot } = mapLaneToSnapshot(playingLane('red', { playlist_pos }), nowIso);
    expect(snapshot.queue).toEqual({ items: [], currentIndex: -1, upNextCount: 0 });
    expect(snapshot.currentItem).toMatchObject({ contentId: 'plex:675465', title: 'Clair de Lune' });
    expect(validateSessionSnapshot(snapshot)).toEqual({ valid: true, errors: [] });
  });

  it('maps paused and idle lanes', () => {
    const paused = mapLaneToSnapshot(pausedLane('yellow'), nowIso);
    expect(paused.snapshot.state).toBe('paused');
    expect(validateSessionSnapshot(paused.snapshot).valid).toBe(true);

    const idle = mapLaneToSnapshot(idleLane('white'), nowIso);
    expect(idle.deviceId).toBe('speaker-white');
    expect(idle.snapshot.state).toBe('idle');
    expect(idle.snapshot.currentItem).toBeNull();
    // Not read: the number the contract asks for says that it is not known.
    expect(idle.snapshot.config).toMatchObject({ volume: 50, volumeKnown: false });
    expect(mapLaneToSnapshot(playingLane('red'), nowIso).snapshot.config).not.toHaveProperty('volumeKnown');
    expect(validateSessionSnapshot(idle.snapshot).valid).toBe(true);
  });

  it('returns null for malformed lane entries', () => {
    expect(mapLaneToSnapshot(null, nowIso)).toBeNull();
    expect(mapLaneToSnapshot('red', nowIso)).toBeNull();
    expect(mapLaneToSnapshot({}, nowIso)).toBeNull();
    expect(mapLaneToSnapshot({ color: 42 }, nowIso)).toBeNull();
    expect(mapLaneToSnapshot({ color: '' }, nowIso)).toBeNull();
  });

  it('falls back to a lane-scoped contentId when queue ref is missing', () => {
    const { snapshot } = mapLaneToSnapshot(
      { color: 'green', paused: false, now_playing: { title: 'Mystery Track' } },
      nowIso,
    );
    expect(snapshot.state).toBe('playing');
    expect(snapshot.currentItem.contentId).toBe('playback-hub:green');
    expect(validateSessionSnapshot(snapshot).valid).toBe(true);
  });

  it('clamps out-of-range volume into 0..100', () => {
    const loud = mapLaneToSnapshot(playingLane('red', { volume: 130 }), nowIso);
    expect(loud.snapshot.config.volume).toBe(100);
    const negative = mapLaneToSnapshot(playingLane('red', { volume: -5 }), nowIso);
    expect(negative.snapshot.config.volume).toBe(0);
  });
});

describe('HubFleetBridge', () => {
  let bus, clock, logger, bridge;

  beforeEach(() => {
    bus = new FakeEventBus();
    clock = new FakeClock();
    logger = new RecordingLogger();
    bridge = new HubFleetBridge({
      realtimeGateway: new EventBusHubFleetRealtimeAdapter({ eventBus: bus }),
      logger,
      clock,
      heartbeatMs: 10000,
    });
  });

  it('requires a semantic realtime gateway', () => {
    expect(() => new HubFleetBridge()).toThrow(/realtimeGateway/);
    expect(() => new HubFleetBridge({ realtimeGateway: {} })).toThrow(/realtimeGateway/);
  });

  it('broadcasts a valid device-state envelope per lane on first snapshot', () => {
    bridge.start();
    bus.emitStatus([playingLane('red'), idleLane('white')]);

    expect(bus.broadcasts).toHaveLength(2);
    const [red, white] = bus.broadcasts;

    expect(red.topic).toBe('device-state:speaker-red');
    expect(red.payload.deviceId).toBe('speaker-red');
    expect(red.payload.reason).toBe('initial');
    expect(red.payload.snapshot.state).toBe('playing');
    expect(validateDeviceStateBroadcast(red.payload)).toEqual({ valid: true, errors: [] });

    expect(white.topic).toBe('device-state:speaker-white');
    expect(white.payload.snapshot.state).toBe('idle');
    expect(validateDeviceStateBroadcast(white.payload)).toEqual({ valid: true, errors: [] });
  });

  it('publishes only on change: identical ticks are suppressed', () => {
    bridge.start();
    bus.emitStatus([playingLane('red')]);
    clock.advance(3000);
    bus.emitStatus([playingLane('red')]);
    clock.advance(3000);
    bus.emitStatus([playingLane('red')]);

    expect(bus.broadcasts).toHaveLength(1);
    expect(bus.broadcasts[0].payload.reason).toBe('initial');
  });

  it('publishes a new connection try on an idle speaker, not the countdown ticking', () => {
    const waiting = (detail) => statusFromFixture({
      slot: 5, color: 'white', bt_connected: false, paused: false, now_playing: null, volume: null,
      playlist_pos: null, playlist_count: null, armed_source: null,
      status: 'Speaker off or out of range', status_code: 'absent', status_detail: detail,
    });
    bridge.start();
    for (const detail of [
      'reconnecting — 1 try failed, next in 12 s',
      'reconnecting — 1 try failed, next in 8 s',
      'reconnecting — 1 try failed, next in 4 s',
      'reconnecting — 2 tries failed, next in 12 s',
    ]) {
      bus.emitStatus([waiting(detail)]);
      clock.advance(3000);
    }
    const tries = bus.broadcasts.map((b) => b.payload.snapshot.link.detail);
    expect(tries).toHaveLength(2);
    expect(tries[1]).toMatch(/2 tries failed/);
  });

  it('publishes reason "change" when the lane state changes', () => {
    bridge.start();
    bus.emitStatus([playingLane('red')]);
    clock.advance(3000);
    bus.emitStatus([statusFromFixture({
      slot: 1, color: 'red', bt_connected: true, paused: true,
      now_playing: { queue: { source: 'plex', id: '675465' }, title: 'Clair de Lune' },
      volume: 42, playlist_pos: 3, playlist_count: 20, armed_source: null,
    })]);

    expect(bus.broadcasts).toHaveLength(2);
    expect(bus.broadcasts[1].payload.reason).toBe('change');
    expect(bus.broadcasts[1].payload.snapshot.state).toBe('paused');
  });

  it('emits a heartbeat every ~10s while playing (driven by 3s ticks)', () => {
    bridge.start();
    bus.emitStatus([playingLane('red')]); // t=0 initial
    for (const _ of [1, 2, 3]) {
      clock.advance(3000); // t=3000,6000,9000 — under heartbeat window
      bus.emitStatus([playingLane('red')]);
    }
    expect(bus.broadcasts).toHaveLength(1);

    clock.advance(3000); // t=12000 — >= 10s since last publish
    bus.emitStatus([playingLane('red')]);
    expect(bus.broadcasts).toHaveLength(2);
    expect(bus.broadcasts[1].payload.reason).toBe('heartbeat');

    // Next window: no beat until another 10s elapses.
    clock.advance(3000);
    bus.emitStatus([playingLane('red')]);
    expect(bus.broadcasts).toHaveLength(2);
  });

  it('heartbeats ALL lanes — idle included (always-on gear must always report)', () => {
    bridge.start();
    bus.emitStatus([pausedLane('yellow'), idleLane('white')]);
    expect(bus.broadcasts).toHaveLength(2);

    clock.advance(12000);
    bus.emitStatus([pausedLane('yellow'), idleLane('white')]);

    // Both lanes re-beat: an idle speaker aging to offline reads as
    // "Not reporting"/"Off" in the fleet, which is reserved for gear that
    // is truly dark. The hub's status feed going silent still ages lanes
    // out via DeviceLivenessService.
    const later = bus.broadcasts.slice(2);
    expect(later).toHaveLength(2);
    expect(later.map((b) => b.topic).sort()).toEqual([
      'device-state:speaker-white', 'device-state:speaker-yellow',
    ]);
    for (const b of later) expect(b.payload.reason).toBe('heartbeat');
  });

  it('tolerates malformed snapshots and lane entries without throwing', () => {
    bridge.start();
    const handlers = bus.subscriptions.get(HUB_STATUS_TOPIC);

    // Malformed top-level payloads.
    expect(() => handlers[0](null)).not.toThrow();
    expect(() => handlers[0]('garbage')).not.toThrow();
    expect(() => handlers[0]({ data: { devices: 'nope' } })).not.toThrow();
    expect(() => handlers[0]({ data: {} })).not.toThrow();
    expect(bus.broadcasts).toHaveLength(0);

    // Malformed lanes are skipped; valid lanes still flow.
    bus.emitStatus([null, 'junk', { color: 7 }, playingLane('blue')]);
    expect(bus.broadcasts).toHaveLength(1);
    expect(bus.broadcasts[0].topic).toBe('device-state:speaker-blue');
    expect(logger.records.some((r) => r.level === 'error')).toBe(false);
  });

  it('publishes nothing for an empty status and never throws on it', () => {
    bridge.start();
    expect(() => bus.emitStatus([])).not.toThrow();
    expect(bus.broadcasts).toHaveLength(0);
  });

  it('survives a broadcast() that throws', () => {
    bus.broadcast = () => { throw new Error('ws down'); };
    bridge.start();
    expect(() => bus.emitStatus([playingLane('red')])).not.toThrow();
    expect(logger.records.some(
      (r) => r.event === 'playback-hub.fleet-bridge.broadcast_error',
    )).toBe(true);
  });

  it('start() is idempotent and stop() unsubscribes + resets lane memory', () => {
    bridge.start();
    bridge.start();
    expect(bus.subscriptions.get(HUB_STATUS_TOPIC)).toHaveLength(1);

    bus.emitStatus([playingLane('red')]);
    expect(bus.broadcasts).toHaveLength(1);

    bridge.stop();
    bridge.stop(); // idempotent
    bus.emitStatus([playingLane('red')]);
    expect(bus.broadcasts).toHaveLength(1); // no new publishes after stop

    // Restart: lane memory was cleared, so first sight is 'initial' again.
    bridge.start();
    bus.emitStatus([playingLane('red')]);
    expect(bus.broadcasts).toHaveLength(2);
    expect(bus.broadcasts[1].payload.reason).toBe('initial');
  });

  it('keeps a stable per-lane sessionId across publishes', () => {
    bridge.start();
    bus.emitStatus([playingLane('red')]);
    clock.advance(12000);
    bus.emitStatus([playingLane('red')]);
    const ids = bus.broadcasts.map((b) => b.payload.snapshot.sessionId);
    expect(ids).toEqual(['playback-hub-red', 'playback-hub-red']);
  });
});

describe('HubFleetBridge features source', () => {
  let bus, bridge, clock;
  const make = (opts = {}) => {
    bus = new FakeEventBus();
    clock = new FakeClock();
    bridge = new HubFleetBridge({
      realtimeGateway: new EventBusHubFleetRealtimeAdapter({ eventBus: bus }),
      logger: new RecordingLogger(), clock, heartbeatMs: 10000, ...opts,
    });
    bridge.start();
  };
  const last = () => bus.broadcasts.at(-1).payload.snapshot.config;

  it('unlocks repeat from an attached source and survives a source that throws', () => {
    make();
    bus.emitStatus([playingLane('red', { repeat: 'one' })]);
    expect(last().locked).toContain('repeat');
    bridge.attachFeaturesSource(() => ['shuffle', 'repeat', 'live_shuffle']);
    bus.emitStatus([playingLane('red', { repeat: 'one' })]);
    expect(last().locked).not.toContain('repeat');
    expect(last().locked).not.toContain('shuffle');
    bridge.attachFeaturesSource(() => { throw new Error('boom'); });
    bus.emitStatus([playingLane('red', { repeat: 'one', playlist_pos: 4 })]);
    expect(last().locked).toContain('repeat');
  });

  it('publishes again when only the lane repeat mode changes', () => {
    make({ featuresSource: () => ['repeat'] });
    bus.emitStatus([playingLane('red', { repeat: 'all' })]);
    const n = bus.broadcasts.length;
    bus.emitStatus([playingLane('red', { repeat: 'all' })]);
    expect(bus.broadcasts.length).toBe(n);
    bus.emitStatus([playingLane('red', { repeat: 'one' })]);
    expect(bus.broadcasts.length).toBe(n + 1);
    expect(last().repeat).toBe('one');
  });
});

// What a cast reads to tell "connecting", "loading" and "sounding" apart: the
// hub's own status of the lane, in every state (the `link` above is idle-only).
describe('mapLaneToSnapshot lane status (a cast reads it to know the speaker is sounding)', () => {
  const nowIso = '2026-07-14T12:00:00.000Z';
  const lane = (extra) => statusFromFixture({
    slot: 4, color: 'test', bt_connected: false, paused: false, now_playing: null, volume: 40,
    playlist_pos: null, playlist_count: null, armed_source: null, ...extra,
  });

  it('carries the hub words while it reconnects, with the sink not live', () => {
    const { snapshot } = mapLaneToSnapshot(lane({
      status: 'Speaker off or out of range', status_code: 'absent',
      status_detail: 'reconnecting — 2 tries failed, next in 8 s',
    }), nowIso);
    expect(snapshot.lane).toEqual({
      code: 'absent', detail: 'reconnecting — 2 tries failed, next in 8 s', linked: false, sinkLive: false, dispatchId: null,
    });
    expect(validateSessionSnapshot(snapshot).valid).toBe(true);
  });

  it('a running player on a lane the hub says is not connected is not sounding', () => {
    const { snapshot } = mapLaneToSnapshot(lane({
      playing: true, now_playing: { queue: { source: 'plex', id: '600001' } }, playlist_pos: 0, trackId: '600002',
      status: 'Speaker off or out of range', status_code: 'absent', status_detail: 'reconnecting',
    }), nowIso);
    expect(snapshot.state).toBe('playing');
    expect(snapshot.lane).toMatchObject({ code: 'absent', linked: false, sinkLive: false });
  });

  it('is live only when the hub itself says playing', () => {
    const { snapshot } = mapLaneToSnapshot(lane({
      bt_connected: true, playing: true, now_playing: { queue: { source: 'plex', id: '600001' } }, playlist_pos: 0,
      trackId: '600002', status: 'Playing', status_code: 'playing', status_detail: 'Track two', dispatchId: 'd-7',
    }), nowIso);
    expect(snapshot.lane).toEqual({ code: 'playing', detail: 'Track two', linked: true, sinkLive: true, dispatchId: 'd-7' });
    expect(mapLaneToSnapshot(lane({ bt_connected: true, status_code: 'idle', status_detail: '' }), nowIso).snapshot.lane)
      .toMatchObject({ code: 'idle', linked: true, sinkLive: false });
  });

  it('an older hub with no status words: live when linked, playing and not paused', () => {
    const live = mapLaneToSnapshot(lane({ bt_connected: true, playing: true, now_playing: { queue: { source: 'plex', id: '600001' } } }), nowIso);
    expect(live.snapshot.lane).toMatchObject({ code: null, linked: true, sinkLive: true });
    const paused = mapLaneToSnapshot(lane({ bt_connected: true, paused: true, playing: true, now_playing: { queue: { source: 'plex', id: '600001' } } }), nowIso);
    expect(paused.snapshot.lane.sinkLive).toBe(false);
  });

  it('publishes when the sink goes live, even with nothing else changed', () => {
    const bus = new FakeEventBus();
    const bridge = new HubFleetBridge({
      realtimeGateway: new EventBusHubFleetRealtimeAdapter({ eventBus: bus }),
      logger: new RecordingLogger(), clock: new FakeClock(), heartbeatMs: 10000,
    });
    bridge.start();
    const playing = (code) => lane({ bt_connected: code === 'playing', playing: true, now_playing: { queue: { source: 'plex', id: '600001' } },
      playlist_pos: 0, trackId: '600002', status_code: code, status_detail: code === 'playing' ? '' : 'reconnecting' });
    bus.emitStatus([playing('absent')]);
    bus.emitStatus([playing('playing')]);
    expect(bus.broadcasts.map((b) => b.payload.snapshot.lane.sinkLive)).toEqual([false, true]);
  });
});
