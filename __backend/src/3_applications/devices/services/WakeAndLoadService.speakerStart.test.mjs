// A cast to a hub speaker reports its real stages and lands on `started`.
// Everything here is the real path, on one fake bus and one fake clock: the
// hub's lane status goes through HubFleetBridge onto `device-state:<id>`,
// WakeAndLoadService hands the cast to HubSpeakerLoad, which watches that
// state and narrates on `homeline:<id>`, and DeviceStartStatusService folds the
// narration into `device-start:<id>` (what the phone reads).
import { describe, it, expect, vi } from 'vitest';
import { contentRequiresCamera } from '../../../5_composition/policies/contentRequiresCamera.mjs';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { HubSpeakerLoad, CONFIRM_TIMEOUT_MS } from './HubSpeakerLoad.mjs';
import { DeviceStartStatusService } from './DeviceStartStatusService.mjs';
import { EventBusDeviceTransportGateway } from '../../../1_adapters/devices/EventBusDeviceTransportGateway.mjs';
import { HubFleetBridge } from '../../../../../__app_modules/media/media/server/application/playback-hub/runtime/HubFleetBridge.mjs';
import { EventBusHubFleetRealtimeAdapter } from '../../../../../__app_modules/media/media/server/adapters/playback-hub/EventBusHubFleetRealtimeAdapter.mjs';
import { SlotStatus } from '../../../../../__app_modules/media/media/server/domain/playback-hub/value-objects/SlotStatus.mjs';

const DEVICE_ID = 'speaker-test';
const logger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

function makeBus() {
  const exact = new Map();
  const patterns = new Set();
  const deliver = (topic, payload) => {
    for (const handler of [...(exact.get(topic) ?? [])]) handler(payload, topic);
    for (const entry of [...patterns]) if (entry.predicate(topic)) entry.handler(payload, topic);
  };
  return {
    published: [],
    subscribe(topic, handler) {
      if (!exact.has(topic)) exact.set(topic, new Set());
      exact.get(topic).add(handler);
      return () => exact.get(topic)?.delete(handler);
    },
    subscribePattern(predicate, handler) {
      const entry = { predicate, handler };
      patterns.add(entry);
      return () => patterns.delete(entry);
    },
    broadcast(topic, payload) { this.published.push({ topic, payload }); deliver(topic, payload); },
    listeners(topic) { return exact.get(topic)?.size ?? 0; },
  };
}

function makeWorld({ supports = { start: true } } = {}) {
  let t = 1_700_000_000_000;
  const clock = { now: () => t };
  const timers = [];
  const scheduler = {
    after: (ms, fn) => {
      const timer = { at: t + ms, fn, cancelled: false, fired: false };
      timers.push(timer);
      return () => { timer.cancelled = true; };
    },
    wait: async () => {},
    withDeadline: (work) => Promise.resolve(work),
  };
  const advance = (ms) => {
    t += ms;
    for (const timer of timers) if (!timer.cancelled && !timer.fired && timer.at <= t) { timer.fired = true; timer.fn(); }
  };
  const bus = makeBus();
  const gateway = new EventBusDeviceTransportGateway({ eventBus: bus });
  const bridge = new HubFleetBridge({ realtimeGateway: new EventBusHubFleetRealtimeAdapter({ eventBus: bus }), logger: logger(), clock });
  bridge.start();
  const startStatus = new DeviceStartStatusService({ progressGateway: gateway, clock, logger: logger() });
  startStatus.start();
  const sendHubCommand = { execute: vi.fn().mockResolvedValue({ applied: ['test'], skipped: [] }), supports };
  const hubSpeakerLoad = new HubSpeakerLoad({ sendHubCommand, clock, logger: logger() });
  const device = { id: DEVICE_ID, type: 'speaker', hasCapability: () => false };
  const svc = new WakeAndLoadService({
    contentRequiresCamera, clock, scheduler, createDispatchId: () => 'minted',
    deviceService: { get: () => device }, readinessPolicy: { isReady: vi.fn() },
    screenGateway: gateway, hubSpeakerLoad, logger: logger(),
  });
  /** The hub's status poll, with one lane: the speaker under test. */
  const lane = (fields) => bus.broadcast('playback-hub:status', { data: { devices: [new SlotStatus({
    position: 4, color: 'test', bt_connected: false, paused: false, now_playing: null, volume: 40,
    playlist_pos: null, playlist_count: null, armed_source: null, ...fields,
  })], fetchedAt: new Date(t) } });
  const startStatuses = () => bus.published.filter((p) => p.topic === `device-start:${DEVICE_ID}`).map((p) => p.payload);
  const phases = () => startStatuses().map((s) => s.phase).filter((p, i, all) => i === 0 || all[i - 1] !== p);
  return { svc, bus, lane, advance, phases, startStatuses, startStatus, hubSpeakerLoad, live: () => timers.filter((x) => !x.cancelled && !x.fired).length };
}

const reconnecting = (detail) => ({ status: 'Speaker off or out of range', status_code: 'absent', status_detail: detail });
const loading = { bt_connected: true, status: 'Connected – idle', status_code: 'idle', status_detail: '' };
const playing = (trackId, title) => ({
  bt_connected: true, playing: true, now_playing: { queue: { source: 'plex', id: '617243' }, title },
  playlist_pos: 1, playlist_count: 2, trackId, title, status: 'Playing', status_code: 'playing', status_detail: title,
});

describe('a speaker cast narrates its stages and lands on started', () => {
  it('reconnecting → loading → playing the requested item: starting → delivered → started, with the hub\'s link words', async () => {
    const w = makeWorld();
    const result = await w.svc.execute(DEVICE_ID, { queue: 'plex:617243', startItem: '617794' }, { dispatchId: 'd-1' });
    expect(result).toMatchObject({ ok: true, delivery: 'playback-hub', hubAck: 'applied' });

    w.advance(1000); w.lane(reconnecting('reconnecting — 1 try failed, next in 12 s'));
    expect(w.startStatus.get(DEVICE_ID)).toMatchObject({
      phase: 'delivered', step: 'link', stepStatus: 'running', detail: 'reconnecting — 1 try failed, next in 12 s',
    });
    w.advance(3000); w.lane(loading);
    expect(w.startStatus.get(DEVICE_ID)).toMatchObject({ phase: 'delivered', step: 'fetch', stepStatus: 'running' });
    w.advance(3000); w.lane(playing('617794', 'Track two'));

    expect(w.phases()).toEqual(['starting', 'delivered', 'started']);
    expect(w.startStatus.get(DEVICE_ID)).toMatchObject({ phase: 'started', dispatchId: 'd-1', contentId: 'plex:617794', lastFailure: null });
    const narrated = w.startStatuses().filter((s) => ['link', 'fetch', 'start'].includes(s.step)).map((s) => `${s.step}:${s.stepStatus}`);
    expect(narrated).toEqual(['link:running', 'link:done', 'fetch:running', 'fetch:done', 'start:done']);
    expect(w.live()).toBe(0);
    expect(w.bus.listeners(`device-state:${DEVICE_ID}`)).toBe(0);
  });

  it('a lane playing a different item never confirms; at 30 s it fails not-sounding, naming what plays', async () => {
    const w = makeWorld();
    await w.svc.execute(DEVICE_ID, { queue: 'plex:617243', startItem: '617794' }, { dispatchId: 'd-1' });
    w.advance(2000); w.lane(playing('617795', 'Another track'));
    w.advance(CONFIRM_TIMEOUT_MS - 2001);
    expect(w.startStatus.get(DEVICE_ID).phase).toBe('delivered');
    w.advance(1);
    const status = w.startStatus.get(DEVICE_ID);
    expect(status).toMatchObject({ phase: 'failed', error: 'not-sounding', step: 'playback' });
    expect(status.detail).toMatch(/"Another track" \(plex:617795\)/);
    expect(w.phases()).toEqual(['starting', 'delivered', 'failed']);
  });

  it('a lane naming another dispatch never confirms this one', async () => {
    const w = makeWorld();
    await w.svc.execute(DEVICE_ID, { queue: 'plex:617243', startItem: '617794' }, { dispatchId: 'd-1', requirePlaybackConfirmation: true });
    w.advance(2000); w.lane({ ...playing('617794', 'Track two'), dispatchId: 'd-0' });
    w.advance(CONFIRM_TIMEOUT_MS);
    expect(w.startStatus.get(DEVICE_ID)).toMatchObject({ phase: 'failed', error: 'not-sounding' });
  });

  it('a screen-less path that cannot observe state is not watched: delivered stays the end', async () => {
    const w = makeWorld();
    const plain = new WakeAndLoadService({
      contentRequiresCamera, clock: { now: () => 0 }, createDispatchId: () => 'x',
      scheduler: { after: vi.fn(), wait: async () => {}, withDeadline: (p) => p },
      deviceService: { get: () => ({ id: DEVICE_ID, type: 'speaker' }) }, readinessPolicy: {},
      screenGateway: { publishProgress: () => {}, canObserveDeviceState: () => false, subscribeDeviceState: vi.fn() },
      hubSpeakerLoad: w.hubSpeakerLoad, logger: logger(),
    });
    const result = await plain.execute(DEVICE_ID, { queue: 'plex:617243' }, { dispatchId: 'd-2' });
    expect(result.ok).toBe(true);
    expect(w.live()).toBe(0);
  });
});
