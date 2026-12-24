import { describe, it, expect } from 'vitest';
import { createFirmwareLastSeen, firmwareRead, wakeRead, duration, intervalMs } from './deviceReaders.mjs';

function fakeGateway() {
  let listener = null;
  return { subscribe: (_sources, l) => { listener = l; }, emit: (s) => listener(s) };
}

function fakeBus() {
  let message = null;
  let gone = null;
  return {
    onClientMessage: (cb) => { message = cb; },
    onClientDisconnection: (cb) => { gone = cb; },
    send: (clientId, frame) => message(clientId, frame),
    drop: (clientId) => gone(clientId),
  };
}

describe('firmware last seen', () => {
  it('is online within its window, offline past it, unknown before any frame', () => {
    let now = 1_000_000;
    const clock = { now: () => now };
    const gateway = fakeGateway();
    const lastSeen = createFirmwareLastSeen({ gateway, sources: ['kitchen-relay'], clock });
    const read = firmwareRead({ lastSeen, sources: ['kitchen-relay'], freshMs: 300_000 });
    expect(read(now).state).toBe('unknown');
    gateway.emit({ relayId: 'kitchen-relay', kind: 'hello', uptimeS: 7200 });
    expect(read(now)).toMatchObject({ state: 'online', detail: 'Board up 2 h' });
    now += 600_000;
    expect(read(now).state).toBe('offline');
  });

  it('a board with no keepalive rests as quiet, never offline', () => {
    let now = 0;
    const gateway = fakeGateway();
    const lastSeen = createFirmwareLastSeen({ gateway, sources: ['obd-relay'], clock: { now: () => now } });
    gateway.emit({ relayId: 'obd-relay', kind: 'heartbeat' });
    now = 9 * 86_400_000;
    expect(firmwareRead({ lastSeen, sources: ['obd-relay'], keepalive: false })(now).state).toBe('quiet');
  });

  it('a board holding its socket open is online however long since its last frame, offline once it drops', () => {
    let now = 0;
    const gateway = fakeGateway();
    const bus = fakeBus();
    const lastSeen = createFirmwareLastSeen({ gateway, clientLinks: bus, sources: ['omr-relay'], clock: { now: () => now } });
    const read = firmwareRead({ lastSeen, sources: ['omr-relay'] });
    bus.send('c1', { source: 'omr-relay', type: 'hello' });
    gateway.emit({ relayId: 'omr-relay', kind: 'hello' });
    now = 3_600_000;
    expect(read(now)).toMatchObject({ state: 'online', detail: 'Connected' });
    bus.drop('c1');
    now += 600_000;
    expect(read(now).state).toBe('offline');
  });

  it('a panel on a wake timer is online within two wakes and ten minutes', () => {
    const now = Date.parse('2026-12-08T21:00:00Z');
    expect(wakeRead({ lastAt: '2026-12-08T16:43:00Z', intervalMs: 6 * 3_600_000, now }).state).toBe('online');
    expect(wakeRead({ lastAt: '2026-08-24T04:55:00Z', intervalMs: 15 * 60_000, now }).state).toBe('offline');
    expect(wakeRead({ lastAt: null, intervalMs: 1, now }).state).toBe('unknown');
  });

  it('reads intervals and says durations in the unit that reads', () => {
    expect(intervalMs('6h')).toBe(6 * 3_600_000);
    expect(intervalMs('15min')).toBe(15 * 60_000);
    expect(intervalMs('nonsense')).toBe(0);
    expect(duration(30_000)).toBe('1 min');
    expect(duration(5 * 3600_000)).toBe('5 h');
    expect(duration(3 * 86_400_000)).toBe('3 d');
  });

  it('passes on the firmware, start time and vitals a board sends', () => {
    const now = 10_000_000;
    const gateway = fakeGateway();
    const lastSeen = createFirmwareLastSeen({ gateway, sources: ['obd-relay'], clock: { now: () => now } });
    gateway.emit({ relayId: 'obd-relay', kind: 'hello', uptimeS: 60, firmware: '1.4.0', signalDbm: -61, freeMemoryBytes: 90_000 });
    gateway.emit({ relayId: 'obd-relay', kind: 'heartbeat' });
    expect(firmwareRead({ lastSeen, sources: ['obd-relay'] })(now)).toMatchObject({
      build: { form: 'esp32', id: '1.4.0' }, bootedAt: now - 60_000, vitals: { signalDbm: -61, freeMemoryBytes: 90_000 } });
  });
});
