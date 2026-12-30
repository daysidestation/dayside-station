import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CommandHandlerLivenessService } from '#apps/devices/services/CommandHandlerLivenessService.mjs';
import { EventBusDeviceTransportGateway } from '#adapters/devices/EventBusDeviceTransportGateway.mjs';

function makeBus() {
  const handlers = [];
  return {
    handlers,
    onClientMessage(cb) { handlers.push(cb); },
    // Helper for tests to simulate an inbound client message.
    _ingest(message, clientId = 'client-1') {
      handlers.forEach((cb) => cb(clientId, message));
    },
  };
}

describe('CommandHandlerLivenessService', () => {
  let bus;
  let svc;
  let now;

  beforeEach(() => {
    bus = makeBus();
    now = 1_000_000;
    svc = new CommandHandlerLivenessService({
      presenceGateway: new EventBusDeviceTransportGateway({ eventBus: bus }),
      logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      clock: { now: () => now },
      freshnessMs: 30_000,
    });
    svc.start();
  });

  it('isFresh returns false for unknown device', () => {
    expect(svc.isFresh('tv')).toBe(false);
  });

  it('records lastSeenAt on inbound device-ack', () => {
    bus._ingest({ topic: 'device-ack', deviceId: 'tv', commandId: 'c1', ok: true });
    expect(svc.isFresh('tv')).toBe(true);
  });

  it('records lastSeenAt on inbound command-handler-presence beacon (online: true)', () => {
    bus._ingest({ topic: 'command-handler-presence:tv', deviceId: 'tv', online: true });
    expect(svc.isFresh('tv')).toBe(true);
  });

  it('remembers when a device said it was going, until it is heard from again', () => {
    expect(svc.leftAt('tv')).toBeNull();
    bus._ingest({ topic: 'command-handler-presence:tv', deviceId: 'tv', online: true });
    now += 100;
    bus._ingest({ topic: 'command-handler-presence:tv', deviceId: 'tv', online: false });
    expect(svc.leftAt('tv')).toBe(now);
    bus._ingest({ topic: 'command-handler-presence:tv', deviceId: 'tv', online: true });
    expect(svc.leftAt('tv')).toBeNull();
  });

  it('isFresh returns false once the freshness window expires', () => {
    bus._ingest({ topic: 'device-ack', deviceId: 'tv', commandId: 'c1', ok: true });
    expect(svc.isFresh('tv')).toBe(true);
    now += 30_001;
    expect(svc.isFresh('tv')).toBe(false);
  });

  it('isFresh respects an explicit windowMs argument', () => {
    bus._ingest({ topic: 'device-ack', deviceId: 'tv', commandId: 'c1', ok: true });
    now += 5_000;
    expect(svc.isFresh('tv', 1_000)).toBe(false);
    expect(svc.isFresh('tv', 10_000)).toBe(true);
  });

  it('immediately downgrades on offline presence beacon', () => {
    bus._ingest({ topic: 'command-handler-presence:tv', deviceId: 'tv', online: true });
    expect(svc.isFresh('tv')).toBe(true);
    bus._ingest({ topic: 'command-handler-presence:tv', deviceId: 'tv', online: false });
    expect(svc.isFresh('tv')).toBe(false);
  });

  it('ignores unrelated inbound messages', () => {
    bus._ingest({ topic: 'fitness', source: 'fitness', heart_rate: 120 });
    bus._ingest({ topic: 'midi', type: 'note_on', data: { note: 60 } });
    expect(svc.isFresh('tv')).toBe(false);
  });

  it('ignores ack/presence messages with no deviceId', () => {
    bus._ingest({ topic: 'device-ack', commandId: 'c1', ok: true });
    bus._ingest({ topic: 'command-handler-presence:', online: true });
    expect(svc.isFresh('tv')).toBe(false);
  });

  it('snapshot returns a frozen view of lastSeenAt', () => {
    bus._ingest({ topic: 'device-ack', deviceId: 'tv', commandId: 'c1', ok: true });
    bus._ingest({ topic: 'device-ack', deviceId: 'kitchen', commandId: 'c2', ok: true });
    const snap = svc.snapshot();
    expect(snap.tv).toBe(now);
    expect(snap.kitchen).toBe(now);
    expect(Object.isFrozen(snap)).toBe(true);
  });

  it('stop() prevents further ingestion', () => {
    svc.stop();
    bus._ingest({ topic: 'device-ack', deviceId: 'tv', commandId: 'c1', ok: true });
    expect(svc.isFresh('tv')).toBe(false);
  });

  it('start() after stop() does not double-register the handler', () => {
    // After stop+start, ingestion must update lastSeenAt exactly once per message.
    bus._ingest({ topic: 'device-ack', deviceId: 'tv', commandId: 'c1', ok: true });
    const t1 = svc.snapshot().tv;

    svc.stop();
    expect(svc.isFresh('tv')).toBe(false); // map cleared on stop

    svc.start();
    now += 100;
    bus._ingest({ topic: 'device-ack', deviceId: 'tv', commandId: 'c2', ok: true });
    const t2 = svc.snapshot().tv;

    // The bus delivered the message exactly once (single registration).
    // If the handler were registered twice, t2 would be set twice but
    // would still equal `now`. The real failure mode is the bus calling
    // both closures; we can't observe that directly via Map.set, but we
    // CAN assert the ingestion count by checking handlers.length:
    expect(bus.handlers.length).toBe(1);
    expect(t2).toBe(now);
    expect(t2).toBeGreaterThan(t1);
  });

  it('isFresh treats exactly-at-window-edge as fresh (inclusive)', () => {
    bus._ingest({ topic: 'device-ack', deviceId: 'tv', commandId: 'c1', ok: true });
    now += 30_000; // exactly the freshness window
    expect(svc.isFresh('tv')).toBe(true);
    now += 1; // one ms past
    expect(svc.isFresh('tv')).toBe(false);
  });

  it('constructor throws when presenceGateway is missing', () => {
    expect(() => new CommandHandlerLivenessService({})).toThrow(/requires presenceGateway/);
    expect(() => new CommandHandlerLivenessService()).toThrow(/requires presenceGateway/);
  });

  it('constructor throws when presenceGateway cannot subscribe', () => {
    expect(() => new CommandHandlerLivenessService({ presenceGateway: {} }))
      .toThrow(/requires presenceGateway/);
  });

  it('is warm only after a full freshness window since start', () => {
    expect(svc.isWarm()).toBe(false); // not started
    svc.start();
    expect(svc.isWarm()).toBe(false);
    now += 30_000;
    expect(svc.isWarm()).toBe(false);
    now += 1;
    expect(svc.isWarm()).toBe(true);
    svc.stop();
    expect(svc.isWarm()).toBe(false);
  });

  describe('capabilities', () => {
    const caps = { transport: ['play'], queue: [], config: ['volume'], input: ['home'], load: ['play-now'], reading: ['turn'], games: ['gbc:web'] };
    it('stores the capabilities a presence frame carries and returns them while the handler is fresh', () => {
      bus._ingest({ topic: 'command-handler-presence:tv', deviceId: 'tv', online: true, capabilities: caps });
      expect(svc.capabilitiesOf('tv')).toEqual(caps);
      now += 30_001;
      expect(svc.capabilitiesOf('tv')).toBeNull();
    });
    it('is null for an old frame without capabilities, and a later bare frame forgets earlier ones', () => {
      bus._ingest({ topic: 'command-handler-presence:tv', deviceId: 'tv', online: true });
      expect(svc.capabilitiesOf('tv')).toBeNull();
      bus._ingest({ topic: 'command-handler-presence:tv', deviceId: 'tv', online: true, capabilities: caps });
      bus._ingest({ topic: 'command-handler-presence:tv', deviceId: 'tv', online: true });
      expect(svc.capabilitiesOf('tv')).toBeNull();
    });
    it('never returns an empty set: junk or empty lists are unknown', () => {
      bus._ingest({ topic: 'command-handler-presence:tv', deviceId: 'tv', online: true, capabilities: { transport: [] } });
      expect(svc.capabilitiesOf('tv')).toBeNull();
    });
    it('remembers which games a device runs while it is off, until a newer frame says otherwise', () => {
      const beat = frame => bus._ingest({ topic: 'command-handler-presence:tv', deviceId: 'tv', online: true, ...frame });
      expect(svc.lastGameWordsOf('tv')).toBeNull();
      beat({ capabilities: caps });
      beat({ online: false });
      now += 86_400_000;
      expect(svc.lastGameWordsOf('tv')).toEqual(['gbc:web']);
      beat({ capabilities: { ...caps, games: [] } });
      expect(svc.lastGameWordsOf('tv')).toEqual([]);
      beat({ capabilities: caps });
      beat({});
      expect(svc.lastGameWordsOf('tv')).toBeNull();
      beat({ capabilities: caps });
      svc.stop();
      expect(svc.lastGameWordsOf('tv')).toBeNull();
    });
    it('an ack keeps the capabilities; going offline drops them', () => {
      bus._ingest({ topic: 'command-handler-presence:tv', deviceId: 'tv', online: true, capabilities: caps });
      bus._ingest({ topic: 'device-ack', deviceId: 'tv', commandId: 'c1', ok: true });
      expect(svc.capabilitiesOf('tv')).toEqual(caps);
      bus._ingest({ topic: 'command-handler-presence:tv', deviceId: 'tv', online: false });
      expect(svc.capabilitiesOf('tv')).toBeNull();
    });
  });
});
