import { describe, expect, it, vi } from 'vitest';
import { ReflexBallScanWindows } from './ReflexBallScanWindows.mjs';
import { createIdentityRelay } from './identityRelay.mjs';

// Placeholder ids: player-a holds no lock, so outside a pick window three of
// their scans in 30 s count as failures and commit the abuse lockdown.
const profiles = () => new Map([
  ['parent-a', { identities: { fingerprints: [{ id: 'uuid-parent', finger: 'right-index' }] } }],
  ['player-a', { identities: { fingerprints: [{ id: 'uuid-player', finger: 'left-thumb' }] } }],
]);
function relayWith(windows, clock) {
  let handler = null;
  const bus = {
    broadcasts: [],
    broadcast(topic, payload) { this.broadcasts.push({ topic, payload }); },
    onClientMessage(fn) { handler = fn; },
    identityDetected(payload) { this.broadcast('fitness.identity.detected', payload); },
    emergencyCeremony(payload) { this.broadcast('fitness.emergency.ceremony', payload); },
    onScan(fn) { this.onClientMessage((_c, m) => { if (m?.topic === 'biometric.scan') fn(m); }); },
  };
  const relay = createIdentityRelay({
    eventBus: bus, identityChannel: bus,
    userService: { getAllProfiles: () => profiles() },
    loadFitnessConfig: () => ({ locks: {}, users: { admin: ['parent-a'] }, emergency: { abuse: { enabled: true, threshold: 3, window_sec: 30 } } }),
    now: () => clock.t,
    logger: { debug() {}, info() {}, warn() {} },
  });
  if (windows) relay.onMatched((match) => windows.onMatched(match));
  const scan = () => handler('kiosk', { topic: 'biometric.scan', matched: true, uuid: 'uuid-player' });
  const tripped = () => bus.broadcasts.some((b) => b.topic === 'fitness.emergency.ceremony');
  return { scan, tripped };
}

describe('ReflexBallScanWindows', () => {
  it('three fingerprint picks in 30 s with the picker open never commit the lockdown', () => {
    const clock = { t: 1_000 };
    const windows = new ReflexBallScanWindows({ clock: { now: () => clock.t }, logger: { info: vi.fn() } });
    windows.open({ clientId: 'screen-1', householdId: 'home' });
    const { scan, tripped } = relayWith(windows, clock);
    clock.t = 2_000; scan();
    clock.t = 8_000; scan();
    clock.t = 15_000; scan();
    expect(tripped()).toBe(false);
  });

  it('control: the same scans with no picker open do trip it', () => {
    const clock = { t: 1_000 };
    const { scan, tripped } = relayWith(null, clock);
    clock.t = 2_000; scan();
    clock.t = 8_000; scan();
    clock.t = 15_000; scan();
    expect(tripped()).toBe(true);
  });

  it('a window expires unless refreshed, and closes when the screen leaves', () => {
    const clock = { t: 0 };
    const logger = { info: vi.fn() };
    const windows = new ReflexBallScanWindows({ clock: { now: () => clock.t }, logger, ttlMs: 90_000 });
    expect(windows.onMatched({ userId: 'player-a', admin: false })).toBe(false);
    windows.open({ clientId: 'screen-1', householdId: 'home' });
    clock.t = 60_000;
    expect(windows.onMatched({ userId: 'player-a', admin: false })).toBe(true);
    expect(logger.info).toHaveBeenCalledWith('fitness.reflex_ball.scan.expected', expect.objectContaining({ userId: 'player-a', windows: 1 }));
    windows.open({ clientId: 'screen-1', householdId: 'home' }); // heartbeat
    clock.t = 140_000;
    expect(windows.onMatched({ userId: 'player-a', admin: false })).toBe(true);
    clock.t = 240_000;
    expect(windows.onMatched({ userId: 'player-a', admin: false })).toBe(false);
    windows.open({ clientId: 'screen-1', householdId: 'home' });
    windows.close({ clientId: 'screen-1' });
    expect(windows.onMatched({ userId: 'player-a', admin: false })).toBe(false);
  });

  it('leaves a grown-up\'s scan to the emergency rules: it is never claimed as a pick', () => {
    const windows = new ReflexBallScanWindows({ clock: { now: () => 0 } });
    windows.open({ clientId: 'screen-1', householdId: 'home' });
    expect(windows.onMatched({ userId: 'parent-a', admin: true })).toBe(false);
  });

  it('keeps a bounded number of windows', () => {
    const windows = new ReflexBallScanWindows({ clock: { now: () => 0 } });
    for (let i = 0; i < 100; i += 1) windows.open({ clientId: `screen-${i}`, householdId: 'home' });
    expect(windows.size).toBeLessThanOrEqual(16);
  });
});
