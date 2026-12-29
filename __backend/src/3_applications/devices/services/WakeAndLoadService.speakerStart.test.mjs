// A cast to a hub speaker reports its real stages and lands on `started`.
// Everything here is the real path, on one fake bus and one fake clock: the
// hub's lane status goes through HubFleetBridge onto `device-state:<id>`,
// WakeAndLoadService hands the cast to HubSpeakerLoad, which watches that
// state and narrates on `homeline:<id>`, and DeviceStartStatusService folds the
// narration into `device-start:<id>` (what the phone reads).
import express from 'express';
import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { createDeviceRouter } from '../../../4_api/v1/routers/device.mjs';
import { DeviceContentDispatchService } from './DeviceContentDispatchService.mjs';
import { describe, it, expect, vi } from 'vitest';
import { contentRequiresCamera } from '../../../5_composition/policies/contentRequiresCamera.mjs';
import { WakeAndLoadService } from './WakeAndLoadService.mjs';
import { HubSpeakerLoad, CONFIRM_TIMEOUT_MS, LINK_CEILING_MS } from './HubSpeakerLoad.mjs';
import { DeviceStartStatusService } from './DeviceStartStatusService.mjs';
import { EventBusDeviceTransportGateway } from '../../../1_adapters/devices/EventBusDeviceTransportGateway.mjs';
import { HubFleetBridge, QUEUE_REFRESH_MS } from '../../../../../__app_modules/media/media-library/server/application/playback-hub/runtime/HubFleetBridge.mjs';
import { EventBusHubFleetRealtimeAdapter } from '../../../../../__app_modules/media/media-library/server/adapters/playback-hub/EventBusHubFleetRealtimeAdapter.mjs';
import { SlotStatus } from '../../../../../__app_modules/media/media-library/server/domain/playback-hub/value-objects/SlotStatus.mjs';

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
    // Timers fire in time order, each at its own time (a timer set while firing counts from then).
    const until = t + ms;
    for (;;) {
      const due = timers.filter((x) => !x.cancelled && !x.fired && x.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      t = Math.max(t, due.at); due.fired = true; due.fn();
    }
    t = until;
  };
  const bus = makeBus();
  const gateway = new EventBusDeviceTransportGateway({ eventBus: bus });
  const bridge = new HubFleetBridge({ realtimeGateway: new EventBusHubFleetRealtimeAdapter({ eventBus: bus }), logger: logger(), clock });
  // The hub's queue for the lane, as GET /api/queue/<slot> answers it.
  let hubQueue = [];
  bridge.attachQueueSource({ getQueue: async () => ({ ok: true, items: hubQueue.map((plexId, index) => ({ index, plexId, title: null })), current: 0 }) });
  bridge.start();
  const sendHubCommand = { execute: vi.fn().mockResolvedValue({ applied: ['test'], skipped: [] }), supports };
  const hubSpeakerLoad = new HubSpeakerLoad({ sendHubCommand, clock, logger: logger() });
  const device = { id: DEVICE_ID, type: 'speaker', hasCapability: () => false };
  // The speaker's last published state, as DeviceLivenessService keeps it.
  let lastState = null;
  bus.subscribe(`device-state:${DEVICE_ID}`, (payload) => { lastState = payload; });
  const deviceLivenessService = { getLastSnapshot: () => (lastState ? { snapshot: lastState.snapshot, online: true } : null) };
  const statusLogger = logger();
  const startStatus = new DeviceStartStatusService({ progressGateway: gateway, clock, logger: statusLogger });
  startStatus.start();
  const svc = new WakeAndLoadService({
    contentRequiresCamera, clock, scheduler, createDispatchId: () => 'minted',
    deviceService: { get: () => device }, readinessPolicy: { isReady: vi.fn() },
    screenGateway: gateway, hubSpeakerLoad, deviceLivenessService, logger: logger(),
  });
  /** The hub's status poll, with one lane: the speaker under test. */
  const lane = (fields) => bus.broadcast('playback-hub:status', { data: { devices: [new SlotStatus({
    position: 4, color: 'test', bt_connected: false, paused: false, now_playing: null, volume: 40,
    playlist_pos: null, playlist_count: null, armed_source: null, ...fields,
  })], fetchedAt: new Date(t) } });
  const startStatuses = () => bus.published.filter((p) => p.topic === `device-start:${DEVICE_ID}`).map((p) => p.payload);
  const phases = () => startStatuses().map((s) => s.phase).filter((p, i, all) => i === 0 || all[i - 1] !== p);
  const timelines = () => statusLogger.info.mock.calls.filter(([n]) => n === 'device-start-status.timeline').map(([, d]) => d);
  const setHubQueue = (ids) => { hubQueue = ids; };
  return { svc, sendHubCommand, bus, lane, advance, setHubQueue, now: () => t, phases, startStatuses, startStatus, hubSpeakerLoad, timelines, live: () => timers.filter((x) => !x.cancelled && !x.fired).length };
}

const reconnecting = (detail) => ({ status: 'Speaker off or out of range', status_code: 'absent', status_detail: detail });
const loading = { bt_connected: true, status: 'Connected – idle', status_code: 'idle', status_detail: '' };
const playing = (trackId, title, container = '617243') => ({
  bt_connected: true, playing: true, now_playing: { queue: { source: 'plex', id: container }, title },
  playlist_pos: 1, playlist_count: 2, trackId, title, status: 'Playing', status_code: 'playing', status_detail: title,
});

describe('a speaker cast narrates its stages and lands on started', () => {
  it('refuses a selected local clip through the phone load route without sending it to the hub', async () => {
    const w = makeWorld();
    const app = express();
    const dispatchService = new DeviceContentDispatchService({
      wakeAndLoad: w.svc, configuration: { device: () => null }, logger: logger(),
    });
    app.use('/api/v1/device', createDeviceRouter({ dispatchService }));
    const res = await request(app).get('/api/v1/device/speaker-test/load?play=files%3Avideo%2Fclips%2Fboats.mp4&dispatchId=mine&deferredRetry=0');
    expect(res.body).toMatchObject({ ok: false, refusal: 'unsupported-source', error: expect.stringMatching(/local clip/i) });
    expect(w.sendHubCommand.execute).not.toHaveBeenCalled();
  });

  it('keeps the paused dispatch in the fleet snapshot without confirming a start', async () => {
    const w = makeWorld();
    await w.svc.execute(DEVICE_ID, { play: 'plex:617794' }, { dispatchId: 'mine', requirePlaybackConfirmation: true });
    w.lane({ ...playing('617794', 'Selected'), paused: true, status_code: 'paused', dispatchId: 'mine', dispatchPhase: 'paused' });
    const state = w.bus.published.filter(p => p.topic === 'device-state:' + DEVICE_ID).at(-1);
    expect(state.payload.snapshot).toMatchObject({ state: 'paused', lane: { dispatchId: 'mine', dispatchPhase: 'paused', sinkLive: false } });
    expect(w.startStatus.get(DEVICE_ID).phase).toBe('delivered');
  });

  it('requires the exact dispatch, track and advancing hub output for a phone start', async () => {
    const w = makeWorld();
    await w.svc.execute(DEVICE_ID, { queue: 'plex:617243', startItem: '617794' },
      { dispatchId: 'mine', requirePlaybackConfirmation: true });
    const live = { ...playing('617794', 'Selected'), dispatchId: 'mine', dispatchPhase: 'started' };
    for (const change of [{ dispatchId: null }, { dispatchId: 'old' }, { dispatchPhase: 'connecting' },
      { trackId: '617795' }, { paused: true }, { bt_connected: false }]) {
      w.advance(100);
      w.lane({ ...live, ...change });
      expect(w.startStatus.get(DEVICE_ID).phase).toBe('delivered');
    }
    w.lane(live);
    expect(w.startStatus.get(DEVICE_ID)).toMatchObject({ phase: 'started', dispatchId: 'mine', contentId: 'plex:617794',
      speaker: { advancing: true, outputLive: true, paused: false } });
  });

  it('reports a failed dispatch even while a previous item continues', async () => {
    const w = makeWorld();
    await w.svc.execute(DEVICE_ID, { queue: 'plex:617243' }, { dispatchId: 'mine', requirePlaybackConfirmation: true });
    w.lane({ ...playing('617795', 'Old'), dispatchId: 'mine', dispatchPhase: 'failed' });
    expect(w.startStatus.get(DEVICE_ID)).toMatchObject({ phase: 'failed', dispatchId: 'mine' });
    expect(w.live()).toBe(0);
  });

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
    expect(w.bus.listeners(`device-state:${DEVICE_ID}`)).toBe(1); // only the test's own liveness stand-in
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

  it('a path that cannot observe state is not watched: delivered stays the end', async () => {
    const w = makeWorld();
    const after = vi.fn(() => () => {});
    const subscribeDeviceState = vi.fn(() => () => {});
    const plain = new WakeAndLoadService({
      contentRequiresCamera, clock: { now: () => 0 }, createDispatchId: () => 'x',
      scheduler: { after, wait: async () => {}, withDeadline: (p) => p },
      deviceService: { get: () => ({ id: DEVICE_ID, type: 'speaker' }) }, readinessPolicy: {},
      screenGateway: { publishProgress: () => {}, canObserveDeviceState: () => false, subscribeDeviceState },
      hubSpeakerLoad: w.hubSpeakerLoad, logger: logger(),
    });
    const result = await plain.execute(DEVICE_ID, { queue: 'plex:617243' }, { dispatchId: 'd-2' });
    expect(result.ok).toBe(true);
    expect(after).not.toHaveBeenCalled();
    expect(subscribeDeviceState).not.toHaveBeenCalled();
  });

  it('a speaker that reconnects at 40 s: starting → delivered → started, never failed', async () => {
    const w = makeWorld();
    await w.svc.execute(DEVICE_ID, { queue: 'plex:617243', startItem: '617794' }, { dispatchId: 'd-1' });
    for (let at = 0; at < 39_000; at += 3000) { w.advance(3000); w.lane(reconnecting(`reconnecting — ${at / 3000 + 1} tries failed, next in 3 s`)); }
    w.advance(1000); w.lane(loading);
    w.advance(1000); w.lane(playing('617794', 'Track two'));
    expect(w.phases()).toEqual(['starting', 'delivered', 'started']);
    expect(w.timelines()).toEqual([expect.objectContaining({ dispatchId: 'd-1', outcome: 'started' })]);
    expect(w.live()).toBe(0);
  });

  it('linked but silent at 30 s fails; sounding at 50 s corrects it to started; one timeline, the first outcome', async () => {
    const w = makeWorld();
    await w.svc.execute(DEVICE_ID, { queue: 'plex:617243', startItem: '617794' }, { dispatchId: 'd-1' });
    w.advance(1000); w.lane(loading);
    w.advance(CONFIRM_TIMEOUT_MS - 1000);
    expect(w.startStatus.get(DEVICE_ID)).toMatchObject({ phase: 'failed', error: 'not-sounding' });
    w.advance(20_000); w.lane(playing('617794', 'Track two'));
    expect(w.phases()).toEqual(['starting', 'delivered', 'failed', 'started']);
    expect(w.startStatus.get(DEVICE_ID)).toMatchObject({ phase: 'started', lastFailure: null });
    expect(w.timelines()).toEqual([expect.objectContaining({ dispatchId: 'd-1', outcome: 'failed' })]);
    expect(w.live()).toBe(0);
    expect(w.bus.listeners(`device-state:${DEVICE_ID}`)).toBe(1); // only the test's own liveness stand-in
  });

  it('a no-start-item cast is not confirmed by the album already on its first track', async () => {
    const w = makeWorld();
    const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
    w.setHubQueue(['700001', '700002']);
    w.lane({ ...playing('700001', 'Old first track', '700000'), playlist_pos: 0 });
    await settle();
    w.advance(1000);
    await w.svc.execute(DEVICE_ID, { queue: 'plex:617243' }, { dispatchId: 'd-1' });
    const deliveredAt = w.now();
    // The hub answers at once and names the new playlist from the tap, but the
    // old track plays on and the published queue is still the old one.
    w.setHubQueue(['617793', '617794']);
    w.advance(3000); w.lane({ ...playing('700001', 'Old first track', '617243'), playlist_pos: 0 });
    await settle();
    w.advance(10_000); w.lane({ ...playing('700001', 'Old first track', '617243'), playlist_pos: 0 });
    await settle();
    // The bridge's heartbeat republished that stale state after delivery: still not this cast.
    const states = w.bus.published.filter((p) => p.topic === `device-state:${DEVICE_ID}`);
    expect(states.at(-1).payload).toMatchObject({ reason: 'heartbeat', snapshot: { currentItem: { contentId: 'plex:700001' } } });
    expect(Date.parse(states.at(-1).payload.ts)).toBeGreaterThan(deliveredAt);
    expect(w.startStatus.get(DEVICE_ID).phase).toBe('delivered');
    // The new playlist is loaded (loadlist resets to position 0, so the bridge
    // reads the queue again only on its 15 s refresh): its first track plays.
    w.advance(3000); w.lane({ ...playing('617793', 'New first track'), playlist_pos: 0 });
    await settle();
    w.advance(QUEUE_REFRESH_MS); w.lane({ ...playing('617793', 'New first track'), playlist_pos: 0 });
    await settle();
    expect(w.startStatus.get(DEVICE_ID)).toMatchObject({ phase: 'started', contentId: 'plex:617793' });
  });
  it('the old playlist still downloading (its queue grows, its first track plays) never confirms a no-start cast', async () => {
    const w = makeWorld();
    const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
    w.setHubQueue(['700001']);
    w.lane({ ...playing('700001', 'Old first track', '700000'), playlist_pos: 0, playlist_count: 1 });
    await settle();
    w.advance(1000);
    await w.svc.execute(DEVICE_ID, { queue: 'plex:617243' }, { dispatchId: 'd-1' });
    // The old download adds its next tracks; the bridge reads the longer queue.
    w.setHubQueue(['700001', '700002', '700003']);
    w.advance(QUEUE_REFRESH_MS); w.lane({ ...playing('700001', 'Old first track', '617243'), playlist_pos: 0, playlist_count: 3 });
    await settle();
    const last = w.bus.published.filter((p) => p.topic === `device-state:${DEVICE_ID}`).at(-1).payload.snapshot;
    expect(last.queue.items.map((i) => i.contentId)).toEqual(['plex:700001', 'plex:700002', 'plex:700003']);
    expect(w.startStatus.get(DEVICE_ID).phase).toBe('delivered');
    // The new playlist loads: a different head.
    w.setHubQueue(['617793', '617794']);
    w.advance(QUEUE_REFRESH_MS); w.lane({ ...playing('617793', 'New first track'), playlist_pos: 0, playlist_count: 2 });
    await settle();
    expect(w.startStatus.get(DEVICE_ID)).toMatchObject({ phase: 'started', contentId: 'plex:617793' });
  });
});
