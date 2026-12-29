import { describe, expect, it, vi } from 'vitest';
import { DeviceStartStatusService } from './DeviceStartStatusService.mjs';
import { validateDeviceStartStatus } from '#shared-contracts/media/sessionControls.mjs';
import { EventBusDeviceTransportGateway } from '../../../1_adapters/devices/EventBusDeviceTransportGateway.mjs';

function makeBus() {
  const patterns = [];
  const broadcasts = [];
  return {
    broadcasts,
    subscribePattern: vi.fn((predicate, handler) => {
      const entry = { predicate, handler };
      patterns.push(entry);
      return () => patterns.splice(patterns.indexOf(entry), 1);
    }),
    broadcast: vi.fn((topic, payload) => broadcasts.push({ topic, payload })),
    emit(topic, payload) {
      for (const { predicate, handler } of [...patterns]) if (predicate(topic)) handler(payload, topic);
    },
  };
}

const progress = (dispatchId, step, status, extra = {}) => ({ type: 'wake-progress', dispatchId, step, status, ...extra });

function setup({ now = 1_000_000 } = {}) {
  const bus = makeBus();
  let clock = now;
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
  const service = new DeviceStartStatusService({
    progressGateway: new EventBusDeviceTransportGateway({ eventBus: bus }), clock: { now: () => clock }, logger,
  });
  service.start();
  return { bus, service, logger, advance: (ms) => { clock += ms; } };
}

describe('DeviceStartStatusService', () => {
  it('is over once a picture has arrived: nothing will ever say that it plays', () => {
    const { bus, service, advance } = setup();
    bus.emit('homeline:tv', progress('d1', 'load', 'done'));
    expect(service.get('tv').phase).toBe('delivered');
    bus.emit('homeline:tv', progress('d1', 'load', 'done', { final: true }));
    advance(10 * 60_000);
    expect(service.get('tv')).toMatchObject({ phase: 'started', stale: false, lastFailure: null });
  });

  it('tracks a dispatch from starting to started and publishes each change on device-start:<id>', () => {
    const { bus, service } = setup();
    bus.emit('homeline:tv', progress('d1', 'power', 'running'));
    expect(service.get('tv')).toMatchObject({ deviceId: 'tv', dispatchId: 'd1', phase: 'starting', step: 'power', stepStatus: 'running' });
    bus.emit('homeline:tv', progress('d1', 'load', 'done', { method: 'websocket' }));
    expect(service.get('tv').phase).toBe('delivered');
    bus.emit('homeline:tv', progress('d1', 'playback', 'confirmed', { contentId: 'plex:1' }));
    expect(service.get('tv')).toMatchObject({ phase: 'started', contentId: 'plex:1', lastFailure: null });

    const published = bus.broadcasts.filter(b => b.topic === 'device-start:tv');
    expect(published.map(b => b.payload.phase)).toEqual(['starting', 'delivered', 'started']);
    for (const { payload } of published) expect(validateDeviceStartStatus(payload).valid).toBe(true);
  });

  it('a move\'s start status names the move, so its paused source screen knows it started', () => {
    const { bus, service } = setup();
    bus.emit('homeline:tablet', progress('d1', 'load', 'done', { moveId: 'mv-42' }));
    bus.emit('homeline:tablet', progress('d1', 'playback', 'confirmed', { contentId: 'youtube:x', moveId: 'mv-42' }));
    expect(service.get('tablet')).toMatchObject({ phase: 'started', moveId: 'mv-42' });
    const published = bus.broadcasts.filter(b => b.topic === 'device-start:tablet').map(b => b.payload);
    expect(published.map(p => p.moveId)).toEqual(['mv-42', 'mv-42']);
    for (const payload of published) expect(validateDeviceStartStatus(payload).valid).toBe(true);
    // A start that is not a move carries no moveId key at all.
    bus.emit('homeline:tv', progress('d2', 'playback', 'confirmed'));
    expect('moveId' in service.get('tv')).toBe(false);
  });

  it('records the last failure and keeps it visible until a later start succeeds', () => {
    const { bus, service } = setup();
    bus.emit('homeline:tv', progress('d1', 'power', 'running'));
    bus.emit('homeline:tv', progress('d1', 'power', 'failed', { error: 'TV did not turn on' }));
    expect(service.get('tv')).toMatchObject({
      phase: 'failed', error: 'TV did not turn on',
      lastFailure: { dispatchId: 'd1', step: 'power', error: 'TV did not turn on' },
    });
    bus.emit('homeline:tv', progress('d2', 'power', 'running'));
    expect(service.get('tv')).toMatchObject({ phase: 'starting', dispatchId: 'd2', lastFailure: { dispatchId: 'd1' } });
    bus.emit('homeline:tv', progress('d2', 'playback', 'confirmed'));
    expect(service.get('tv').lastFailure).toBeNull();
  });

  it('treats an unconfirmed playback timeout as a failure', () => {
    const { bus, service } = setup();
    bus.emit('homeline:tv', progress('d1', 'load', 'done'));
    bus.emit('homeline:tv', progress('d1', 'playback', 'timeout', { timeoutMs: 90000 }));
    expect(service.get('tv')).toMatchObject({ phase: 'failed', error: expect.stringMatching(/not confirm/i) });
  });

  it('ignores a late terminal event from a superseded dispatch', () => {
    const { bus, service } = setup();
    bus.emit('homeline:tv', progress('d1', 'load', 'done'));
    bus.emit('homeline:tv', progress('d2', 'power', 'running'));
    bus.emit('homeline:tv', progress('d1', 'playback', 'timeout'));
    expect(service.get('tv')).toMatchObject({ dispatchId: 'd2', phase: 'starting', lastFailure: null });
  });

  it('ignores non-progress traffic on the homeline topic (commands, acks)', () => {
    const { bus, service } = setup();
    bus.emit('homeline:tv', { type: 'command', command: 'queue', commandId: 'x' });
    bus.emit('device-state:tv', progress('d1', 'power', 'running'));
    expect(service.get('tv')).toBeNull();
  });

  it('flags a non-terminal status as stale after two quiet minutes', () => {
    const { bus, service, advance } = setup();
    bus.emit('homeline:tv', progress('d1', 'power', 'running'));
    expect(service.get('tv').stale).toBe(false);
    advance(120_001);
    expect(service.get('tv').stale).toBe(true);
  });

  it('lists known devices for wildcard replay and stops listening on stop()', () => {
    const { bus, service } = setup();
    bus.emit('homeline:a', progress('d1', 'power', 'running'));
    bus.emit('homeline:b', progress('d2', 'power', 'running'));
    expect(service.knownDeviceIds().sort()).toEqual(['a', 'b']);
    service.stop();
    bus.emit('homeline:c', progress('d3', 'power', 'running'));
    expect(service.get('c')).toBeNull();
  });

  it('reports an Add-only append as queued, not started', () => {
    const { bus, service } = setup();
    bus.emit('homeline:tv', progress('d1', 'load', 'done', { method: 'websocket', appliedAs: 'add' }));
    expect(service.get('tv').phase).toBe('queued');
    bus.emit('homeline:tv', progress('d1', 'queue', 'confirmed', { operation: 'add', contentId: 'plex:9' }));
    expect(service.get('tv').phase).toBe('queued');
  });

  it('never carries a content id over from an earlier dispatch', () => {
    const { bus, service } = setup();
    bus.emit('homeline:tv', progress('d1', 'playback', 'confirmed', { contentId: 'plex:1' }));
    bus.emit('homeline:tv', progress('d2', 'power', 'running'));
    expect(service.get('tv').contentId).toBeNull();
  });

  describe('per-dispatch timeline', () => {
    const timelines = (logger) => [logger.info, logger.warn].flatMap(f => f.mock.calls)
      .filter(([event]) => event === 'device-start-status.timeline').map(([, data]) => data);

    it('logs one timeline when playback is confirmed, with per-step durations', () => {
      const { bus, logger, advance } = setup();
      bus.emit('homeline:speaker-test', progress('d1', 'load', 'running'));
      advance(1400);
      bus.emit('homeline:speaker-test', progress('d1', 'load', 'done'));
      advance(8400);
      bus.emit('homeline:speaker-test', progress('d1', 'playback', 'confirmed', { contentId: 'plex:1' }));
      const logged = timelines(logger);
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({ deviceId: 'speaker-test', dispatchId: 'd1', totalMs: 9800, outcome: 'started' });
      expect(logged[0].stepsMs).toEqual({ load: 1400 });
      // A later event of the same dispatch does not log a second timeline.
      bus.emit('homeline:speaker-test', progress('d1', 'playback', 'timeout'));
      expect(timelines(logger)).toHaveLength(1);
    });

    it('logs a failed dispatch once and omits a step that never closed', () => {
      const { bus, logger, advance } = setup();
      bus.emit('homeline:speaker-test', progress('d2', 'power', 'running'));
      advance(500);
      bus.emit('homeline:speaker-test', progress('d2', 'power', 'done'));
      bus.emit('homeline:speaker-test', progress('d2', 'load', 'running'));
      advance(700);
      bus.emit('homeline:speaker-test', progress('d2', 'load', 'failed', { error: 'boom' }));
      const [entry, ...rest] = timelines(logger);
      expect(rest).toHaveLength(0);
      expect(entry).toMatchObject({ dispatchId: 'd2', totalMs: 1200, outcome: 'failed', stepsMs: { power: 500, load: 700 } });
      bus.emit('homeline:speaker-test', progress('d3', 'load', 'running'));
      bus.emit('homeline:speaker-test', progress('d3', 'playback', 'confirmed'));
      expect(timelines(logger).at(-1).stepsMs).not.toHaveProperty('load');
    });

    it('a dispatch seen only on its terminal event logs empty stepsMs', () => {
      const { bus, logger } = setup();
      bus.emit('homeline:speaker-test', progress('d5', 'playback', 'confirmed'));
      expect(timelines(logger)).toEqual([
        { deviceId: 'speaker-test', dispatchId: 'd5', totalMs: 0, stepsMs: {}, outcome: 'started' },
      ]);
    });

    it('does not log while a dispatch is still in progress', () => {
      const { bus, logger } = setup();
      bus.emit('homeline:speaker-test', progress('d4', 'load', 'running'));
      bus.emit('homeline:speaker-test', progress('d4', 'load', 'done'));
      expect(timelines(logger)).toHaveLength(0);
    });
  });
  describe('a start narrated after delivery (a hub speaker connects, loads, then sounds)', () => {
    it('stays delivered through later steps and carries each step\'s own words', () => {
      const { bus, service, logger } = setup();
      bus.emit('homeline:speaker-test', progress('d1', 'load', 'done', { method: 'playback-hub' }));
      bus.emit('homeline:speaker-test', progress('d1', 'link', 'running', { detail: 'reconnecting — 1 try failed, next in 12 s' }));
      expect(service.get('speaker-test')).toMatchObject({ phase: 'delivered', step: 'link', stepStatus: 'running',
        detail: 'reconnecting — 1 try failed, next in 12 s' });
      bus.emit('homeline:speaker-test', progress('d1', 'link', 'done'));
      expect(service.get('speaker-test')).not.toHaveProperty('detail');
      bus.emit('homeline:speaker-test', progress('d1', 'fetch', 'running'));
      bus.emit('homeline:speaker-test', progress('d1', 'start', 'done'));
      bus.emit('homeline:speaker-test', progress('d1', 'playback', 'confirmed', { contentId: 'plex:2' }));
      const phases = bus.broadcasts.filter((b) => b.topic === 'device-start:speaker-test').map((b) => b.payload.phase);
      expect(phases).toEqual(['delivered', 'delivered', 'delivered', 'delivered', 'delivered', 'started']);
      for (const b of bus.broadcasts) expect(validateDeviceStartStatus(b.payload).valid).toBe(true);
      expect(logger.info.mock.calls.filter(([n]) => n === 'device-start-status.changed').map(([, d]) => d.phase))
        .toEqual(['delivered', 'started']);
    });

    it('a failure keeps its plain words in the detail, the last failure too', () => {
      const { bus, service } = setup();
      bus.emit('homeline:speaker-test', progress('d1', 'load', 'done'));
      bus.emit('homeline:speaker-test', progress('d1', 'playback', 'failed', { error: 'not-sounding', detail: 'hub: reconnecting' }));
      expect(service.get('speaker-test')).toMatchObject({ phase: 'failed', error: 'not-sounding', detail: 'hub: reconnecting',
        lastFailure: { dispatchId: 'd1', step: 'playback', error: 'not-sounding', detail: 'hub: reconnecting' } });
    });

    it('a corrective confirm after not-sounding (same dispatch) lands on started; the timeline stays the first outcome, once', () => {
      const { bus, service, logger } = setup();
      bus.emit('homeline:speaker-test', progress('d1', 'load', 'done'));
      bus.emit('homeline:speaker-test', progress('d1', 'playback', 'failed', { error: 'not-sounding', detail: 'hub: idle' }));
      bus.emit('homeline:speaker-test', progress('d1', 'playback', 'confirmed', { contentId: 'plex:2', corrective: true }));
      expect(service.get('speaker-test')).toMatchObject({ phase: 'started', dispatchId: 'd1', error: null, lastFailure: null });
      const timelines = logger.info.mock.calls.filter(([n]) => n === 'device-start-status.timeline').map(([, d]) => d);
      expect(timelines).toHaveLength(1);
      expect(timelines[0]).toMatchObject({ dispatchId: 'd1', outcome: 'failed' });
    });

    it('a new dispatch starts again from starting', () => {
      const { bus, service } = setup();
      bus.emit('homeline:speaker-test', progress('d1', 'load', 'done'));
      bus.emit('homeline:speaker-test', progress('d2', 'load', 'running'));
      expect(service.get('speaker-test')).toMatchObject({ dispatchId: 'd2', phase: 'starting' });
    });
  });
});
