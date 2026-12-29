import { describe, expect, it, vi } from 'vitest';
import { EventBusLocationEvents } from './EventBusLocationEvents.mjs';
import { createMemoryLocationStore } from './MemoryLocationStore.mjs';
import { SystemClock } from './SystemClock.mjs';
import { IngestPoints } from '../application/usecases/IngestPoints.mjs';

const NOW = Date.parse('2026-12-08T18:00:00.000Z');
const body = { batchId: 'b-0001-abc', deviceId: 'synthetic-phone', points: [{ id: 'p-1', at: new Date(NOW - 1000).toISOString(), lat: 12.3456, lng: -65.4321, accuracyM: 10 }] };

function setup(bus) {
  const users = {};
  const memory = createMemoryLocationStore();
  const ingest = new IngestPoints({
    store: memory.store, clock: new SystemClock({ now: () => NOW }), logger: { info() {}, warn: bus.warn, error() {} },
    ledger: { load: user => structuredClone(users[user] ?? { batches: {}, events: {} }), save: (user, ledger) => { users[user] = structuredClone(ledger); } },
    // As app.mjs wires it: the bus's publish, never its broadcast.
    events: new EventBusLocationEvents({ publish: (topic, payload) => bus.publish(topic, payload) }),
  });
  return { ingest, memory };
}

describe('EV3 location event delivery', () => {
  it('publishes once on the server bus, with no socket broadcast and no coordinates', async () => {
    const bus = { publish: vi.fn(), broadcast: vi.fn(), warn: vi.fn() };
    await setup(bus).ingest.execute({ user: 'member', body });
    expect(bus.publish).toHaveBeenCalledTimes(1);
    expect(bus.publish.mock.calls[0][0]).toBe('location');
    expect(JSON.stringify(bus.publish.mock.calls)).not.toMatch(/12\.3456|65\.4321|"lat"|"lng"/);
    expect(bus.broadcast).not.toHaveBeenCalled();
  });

  it('a failed publish is logged and is not repeated when the phone resends the batch', async () => {
    const bus = { publish: vi.fn(() => { throw new Error('bus down'); }), broadcast: vi.fn(), warn: vi.fn() };
    const { ingest, memory } = setup(bus);
    memory.data.outage = { kind: 'unavailable', retryAfterSeconds: 60 };
    expect(await ingest.execute({ user: 'member', body })).toMatchObject({ kind: 'store_unavailable' });
    expect(bus.warn).toHaveBeenCalledWith('location.ingest.publish_failed', expect.objectContaining({ batchId: 'b-0001-abc' }));
    memory.data.outage = null;
    expect(await ingest.execute({ user: 'member', body })).toMatchObject({ kind: 'stored' });
    expect(bus.publish).toHaveBeenCalledTimes(1);
  });
});
