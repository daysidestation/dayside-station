import { describe, expect, it } from 'vitest';
import { parseIngestBatch, INGEST_LIMITS } from './IngestBatch.mjs';

const point = (n, over = {}) => ({ id: `p-install-${n}`, at: `2026-12-08T17:0${n % 10}:00Z`, lat: 47.6, lng: -122.3, accuracyM: 12, ...over });
const batch = (over = {}) => ({ batchId: 'b-0001-abc', deviceId: 'dayside-phone', points: [point(1)], ...over });

describe('parseIngestBatch', () => {
  it('accepts a well-formed batch and normalizes points', () => {
    const parsed = parseIngestBatch(batch({ client: { app: '0.1-phone.310', profile: 'balanced', onHomeWifi: false, permissions: { fine: true, background: 'yes' } } }));
    expect(parsed.ok).toBe(true);
    expect(parsed.rejected).toEqual([]);
    expect(parsed.batch.points[0]).toEqual({
      id: 'p-install-1', at: '2026-12-08T17:01:00.000Z', lat: 47.6, lng: -122.3,
      accuracyM: 12, altitudeM: null, speedMps: null, bearing: null, battery: null, kind: 'fix',
    });
    expect(parsed.batch.client).toMatchObject({ app: '0.1-phone.310', profile: 'balanced', onHomeWifi: false, permissions: { fine: true } });
    expect(parsed.batch.client.permissions).not.toHaveProperty('background');
  });

  it('refuses a batch without a usable id or device id', () => {
    expect(parseIngestBatch(batch({ batchId: 'short' }))).toMatchObject({ ok: false, error: 'invalid_batch' });
    expect(parseIngestBatch(batch({ deviceId: 'has space' }))).toMatchObject({ ok: false, error: 'invalid_batch' });
    expect(parseIngestBatch([])).toMatchObject({ ok: false, error: 'invalid_batch' });
    expect(parseIngestBatch(batch({ points: {} }))).toMatchObject({ ok: false, error: 'invalid_batch' });
  });

  it('refuses more than 500 points or 50 events as too large', () => {
    const many = Array.from({ length: INGEST_LIMITS.maxPoints + 1 }, (_, n) => point(n));
    expect(parseIngestBatch(batch({ points: many }))).toMatchObject({ ok: false, error: 'too_large' });
    const events = Array.from({ length: 51 }, (_, n) => ({ id: `e-${n}`, kind: 'geofence', placeId: 'home', transition: 'enter', at: '2026-12-08T17:00:00Z' }));
    expect(parseIngestBatch(batch({ events }))).toMatchObject({ ok: false, error: 'too_large' });
  });

  it('rejects bad points one by one and keeps the rest', () => {
    const parsed = parseIngestBatch(batch({ points: [
      point(1), point(2, { lat: 91 }), point(3, { at: 'yesterday' }), point(4, { accuracyM: 0 }),
      point(5, { battery: 1.5 }), point(1), point(6, { speedMps: 0, altitudeM: 0 }),
    ] }));
    expect(parsed.ok).toBe(true);
    expect(parsed.batch.points.map((p) => p.id)).toEqual(['p-install-1', 'p-install-4', 'p-install-6']);
    expect(parsed.batch.points[2]).toMatchObject({ speedMps: 0, altitudeM: 0 });
    expect(parsed.rejected).toEqual([
      { id: 'p-install-2', reason: 'invalid_coordinates' },
      { id: 'p-install-3', reason: 'invalid_time' },
      { id: 'p-install-5', reason: 'invalid_reading' },
      { id: 'p-install-1', reason: 'repeated_id' },
    ]);
  });

  it('validates geofence events', () => {
    const parsed = parseIngestBatch(batch({ events: [
      { id: 'e-1', kind: 'geofence', placeId: 'home', transition: 'enter', at: '2026-12-08T17:00:00Z', lat: 47.6, lng: -122.3, accuracyM: 30 },
      { id: 'e-2', kind: 'geofence', placeId: 'Home!', transition: 'enter', at: '2026-12-08T17:00:00Z' },
      { id: 'e-3', kind: 'geofence', placeId: 'home', transition: 'teleport', at: '2026-12-08T17:00:00Z' },
    ] }));
    expect(parsed.batch.events).toHaveLength(1);
    expect(parsed.batch.events[0]).toMatchObject({ id: 'e-1', placeId: 'home', transition: 'enter', at: '2026-12-08T17:00:00.000Z' });
    expect(parsed.rejected.map((r) => r.reason)).toEqual(['invalid_place', 'invalid_transition']);
  });
});
