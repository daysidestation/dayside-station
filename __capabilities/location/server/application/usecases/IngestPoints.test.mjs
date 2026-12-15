import { describe, expect, it, vi } from 'vitest';
import { IngestPoints } from './IngestPoints.mjs';
import { createMemoryLocationStore } from '../../adapters/MemoryLocationStore.mjs';
import { SystemClock } from '../../adapters/SystemClock.mjs';

const NOW = Date.parse('2026-12-08T18:00:00.000Z');
const point = (n) => ({ id: `p-install-${n}`, at: new Date(NOW - (600 - n) * 1000).toISOString(), lat: 47.6, lng: -122.3, accuracyM: 10 });
const body = (over = {}) => ({ batchId: 'b-0001-abc', deviceId: 'dayside-phone', points: [point(1), point(2)], ...over });

function memoryLedger() {
  const users = {};
  return {
    users,
    load: vi.fn((user) => structuredClone(users[user] ?? { batches: {}, events: {} })),
    save: vi.fn((user, ledger) => { users[user] = structuredClone(ledger); }),
  };
}

function setup({ now = () => NOW } = {}) {
  const memory = createMemoryLocationStore();
  const ledger = memoryLedger();
  const events = { pointsReceived: vi.fn() };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ingest = new IngestPoints({ store: memory.store, ledger, events, clock: new SystemClock({ now }), logger });
  return { ingest, memory, ledger, events, logger };
}

describe('IngestPoints', () => {
  it('stores a batch and publishes once; a resent batch id is a duplicate that runs nothing again', async () => {
    const t = setup();
    const first = await t.ingest.execute({ user: 'member', body: body() });
    expect(first).toMatchObject({ kind: 'stored', batchId: 'b-0001-abc', store: { saved: 2, duplicate: 0, filtered: 0 }, rejected: [] });
    expect(t.events.pointsReceived).toHaveBeenCalledWith({
      user: 'member', batchId: 'b-0001-abc', points: 2, events: 0, newestAt: point(2).at,
    });
    expect(await t.ingest.execute({ user: 'member', body: body() })).toEqual({ kind: 'duplicate', batchId: 'b-0001-abc' });
    expect(t.events.pointsReceived).toHaveBeenCalledTimes(1);
    expect(t.memory.store.calls).toHaveLength(1);
  });

  it('store down on the first send and up on the resend: live effects once, store twice, then stored', async () => {
    const t = setup();
    t.memory.data.outage = { kind: 'unavailable', retryAfterSeconds: 60 };
    expect(await t.ingest.execute({ user: 'member', body: body() }))
      .toEqual({ kind: 'store_unavailable', batchId: 'b-0001-abc', retryAfterSeconds: 60 });
    expect(t.ledger.users.member.batches['b-0001-abc']).toMatchObject({ live: true, stored: false });
    t.memory.data.outage = null;
    expect(await t.ingest.execute({ user: 'member', body: body() })).toMatchObject({ kind: 'stored' });
    expect(t.events.pointsReceived).toHaveBeenCalledTimes(1);
    expect(t.memory.store.calls).toHaveLength(2);
    expect(t.ledger.users.member.batches['b-0001-abc']).toMatchObject({ live: true, stored: true });
  });

  it('a user without a store account is told to retry in an hour; live effects still run', async () => {
    const t = setup();
    t.memory.data.unconfigured.add('member');
    expect(await t.ingest.execute({ user: 'member', body: body() }))
      .toEqual({ kind: 'store_unconfigured', batchId: 'b-0001-abc', retryAfterSeconds: 3600 });
    expect(t.events.pointsReceived).toHaveBeenCalledTimes(1);
  });

  it('an unreadable ledger answers ledger_unavailable and touches nothing', async () => {
    const t = setup();
    t.ledger.load.mockImplementation(() => { throw new Error('EACCES'); });
    expect(await t.ingest.execute({ user: 'member', body: body() })).toMatchObject({ kind: 'ledger_unavailable', retryAfterSeconds: 60 });
    expect(t.events.pointsReceived).not.toHaveBeenCalled();
    expect(t.memory.store.calls).toHaveLength(0);
  });

  it('a broken batch is invalid before the ledger is read', async () => {
    const t = setup();
    expect(await t.ingest.execute({ user: 'member', body: body({ batchId: 'x' }) })).toMatchObject({ kind: 'invalid', error: 'invalid_batch' });
    expect(t.ledger.load).not.toHaveBeenCalled();
  });

  it('bad points are listed and the good ones stored', async () => {
    const t = setup();
    const result = await t.ingest.execute({ user: 'member', body: body({ points: [point(1), { ...point(2), lat: 200 }] }) });
    expect(result).toMatchObject({ kind: 'stored', store: { saved: 1 }, rejected: [{ id: 'p-install-2', reason: 'invalid_coordinates' }] });
  });

  it('a geofence event seen in an earlier batch is not counted again', async () => {
    const t = setup();
    const event = { id: 'e-1', kind: 'geofence', placeId: 'home', transition: 'enter', at: point(1).at };
    await t.ingest.execute({ user: 'member', body: body({ events: [event] }) });
    await t.ingest.execute({ user: 'member', body: body({ batchId: 'b-0002-abc', points: [point(3)], events: [event] }) });
    expect(t.events.pointsReceived.mock.calls.map(([e]) => e.events)).toEqual([1, 0]);
  });

  it('ledger entries older than 7 days are dropped on the next write', async () => {
    let now = NOW;
    const t = setup({ now: () => now });
    await t.ingest.execute({ user: 'member', body: body() });
    now += 8 * 24 * 60 * 60 * 1000;
    await t.ingest.execute({ user: 'member', body: body({ batchId: 'b-0002-abc' }) });
    expect(Object.keys(t.ledger.users.member.batches)).toEqual(['b-0002-abc']);
  });

  it('batches for one user run one at a time', async () => {
    const t = setup();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const order = [];
    const store = { ingest: vi.fn(async ({ points }) => { order.push(`start ${points[0].id}`); if (order.length === 1) await gate; order.push(`end ${points[0].id}`); return { kind: 'ok', saved: points.length, duplicate: 0, filtered: 0 }; }) };
    const ingest = new IngestPoints({ store, ledger: t.ledger, events: t.events, clock: new SystemClock({ now: () => NOW }), logger: t.logger });
    const a = ingest.execute({ user: 'member', body: body({ points: [point(1)] }) });
    const b = ingest.execute({ user: 'member', body: body({ batchId: 'b-0002-abc', points: [point(2)] }) });
    await new Promise((resolve) => setImmediate(resolve));
    release();
    await Promise.all([a, b]);
    expect(order).toEqual(['start p-install-1', 'end p-install-1', 'start p-install-2', 'end p-install-2']);
  });
});
