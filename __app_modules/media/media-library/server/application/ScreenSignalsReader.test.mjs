import { describe, it, expect, vi } from 'vitest';
import { ScreenSignalsReader } from "./ScreenSignalsReader.mjs";

const NOW = Date.parse('2026-10-03T12:00:00.000Z');

describe('ScreenSignalsReader', () => {
  it('joins fleet liveness (online + last heard) with each screen\'s newest ledger start', async () => {
    const liveness = {
      knownDeviceIds: () => ['livingroom-tv'],
      getLastSnapshot: () => ({ lastSeenAt: '2026-10-03T11:59:00.000Z', online: true }),
    };
    const playLedger = { plays: vi.fn(async () => [
      { deviceId: 'browser:a', startedAt: '2026-10-02T10:00:00.000Z' },
      { deviceId: 'browser:a', startedAt: '2026-09-30T10:00:00.000Z' },
      { deviceId: 'fleet:livingroom-tv', startedAt: '2026-10-01T10:00:00.000Z' },
    ]) };
    const reader = new ScreenSignalsReader({ livenessService: liveness, playLedger, clock: { now: () => NOW } });
    expect(await reader.read()).toEqual({
      'fleet:livingroom-tv': { lastSeen: '2026-10-03T11:59:00.000Z', online: true, lastPlayed: '2026-10-01T10:00:00.000Z' },
      'browser:a': { lastPlayed: '2026-10-02T10:00:00.000Z' },
    });
    expect(playLedger.plays.mock.calls[0][0]).toMatchObject({ from: '2026-09-02T12:00:00.000Z' });
  });
  it('a failing source contributes nothing', async () => {
    const reader = new ScreenSignalsReader({
      livenessService: { knownDeviceIds: () => { throw new Error('x'); }, getLastSnapshot: () => null },
      playLedger: { plays: async () => { throw new Error('y'); } },
      logger: { warn: vi.fn() },
    });
    expect(await reader.read()).toEqual({});
    await expect(reader.lastPlays()).rejects.toThrow('y');
  });
  it('carries the capabilities a screen\'s command handler advertised, only where it advertised some', async () => {
    const liveness = {
      knownDeviceIds: () => ['screen-a', 'screen-b'],
      getLastSnapshot: () => ({ lastSeenAt: '2026-10-03T11:59:00.000Z', online: true }),
    };
    const caps = { transport: ['play'], queue: [], config: [], input: ['home'], load: [] };
    const reader = new ScreenSignalsReader({ livenessService: liveness, capabilitiesOf: (id) => (id === 'screen-a' ? caps : null) });
    const out = await reader.read();
    expect(out['fleet:screen-a'].capabilities).toEqual(caps);
    expect(out['fleet:screen-b']).not.toHaveProperty('capabilities');
  });
  it('lists a screen as off as soon as it says it is going, and on again once it is heard from', async () => {
    let lastSeenAt = '2026-10-03T11:59:00.000Z';
    const left = { 'study-mac': Date.parse('2026-10-03T11:59:02.000Z') };
    const reader = new ScreenSignalsReader({ leftAt: (id) => left[id] ?? null, livenessService: {
      knownDeviceIds: () => ['study-mac', 'den'], getLastSnapshot: () => ({ lastSeenAt, online: true }),
    } });
    let out = await reader.read();
    expect(out['fleet:study-mac']).toEqual({ lastSeen: lastSeenAt, online: false });
    expect(out['fleet:den'].online).toBe(true);
    lastSeenAt = '2026-10-03T11:59:07.000Z';
    out = await reader.read();
    expect(out['fleet:study-mac'].online).toBe(true);
  });
  it('carries the games a screen runs, also when it is off, only where it said so', async () => {
    const reader = new ScreenSignalsReader({ lastGameWordsOf: (id) => ({ den: ['gbc:web'], hall: [] })[id] ?? null, livenessService: {
      knownDeviceIds: () => ['den', 'hall', 'porch'], getLastSnapshot: () => ({ lastSeenAt: '2026-10-03T11:59:00.000Z', online: false }),
    } });
    const out = await reader.read();
    expect([out['fleet:den'].games, out['fleet:hall'].games]).toEqual([['gbc:web'], []]);
    expect(out['fleet:porch']).not.toHaveProperty('games');
  });
  it('files a browser screen under its own id', async () => {
    const reader = new ScreenSignalsReader({ capabilitiesOf: () => ({ reading: ['turn'] }), livenessService: {
      knownDeviceIds: () => ['browser:0123'], getLastSnapshot: () => ({ lastSeenAt: '2026-10-03T11:59:00.000Z', online: true }),
    } });
    expect(await reader.read()).toEqual({
      'browser:0123': { lastSeen: '2026-10-03T11:59:00.000Z', online: true, capabilities: { reading: ['turn'] } },
    });
  });
});
