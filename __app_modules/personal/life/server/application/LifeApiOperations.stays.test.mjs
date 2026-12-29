import { expect, it } from 'vitest';
import { createSavedWaypointsReader } from '../../../../../__capabilities/lifelog/server/composition.mjs';
import { LifeApiOperations } from './LifeApiOperations.mjs';
import { locationWaypointsExtractor } from '../../../../../__capabilities/lifelog/server/adapters/extractors/LocationWaypointsExtractor.mjs';

const timezone = 'America/Los_Angeles';
const HOME = { placeName: 'Home', latitude: 40, longitude: -120 };
const PARK = { placeName: 'Park', latitude: 40.02, longitude: -120 };
const stay = (id, sourceKey, place, arrivalAt, departureAt) => ({ id, sourceKey, ...place, arrivalAt, departureAt, timezone });
const reader = (saved) => createSavedWaypointsReader({ load: async () => saved });
const published = ({ sourceKey: _s, timezone: _t, ...waypoint }) => waypoint;
const day = (saved, live, date = '2026-06-01') => new LifeApiOperations({
  timezone, readSavedWaypoints: reader(saved),
  readLocationHistory: async () => (live
    ? { kind: 'ok', sourceKey: 'new', waypoints: live.map(published), routes: [] } : { kind: 'unavailable' }),
}).dayLocation('member', date).then(({ value }) => value);

// 23:50 to 00:10 local, across June 1 and June 2.
const oldNight = stay('old-1', 'old', HOME, '2026-06-02T06:50:00.000Z', '2026-06-02T07:10:00.000Z');
const newNight = stay('new-1', 'new', { ...HOME, placeName: 'Our house', latitude: 40.0003 }, '2026-06-02T06:50:20.000Z', '2026-06-02T07:10:00.000Z');

it('gives a 23:50 to 00:10 stay 600 seconds on each date', async () => {
  const exact = { ...newNight, arrivalAt: oldNight.arrivalAt };
  for (const date of ['2026-06-01', '2026-06-02']) {
    expect((await day([], [exact], date)).waypoints.map((w) => w.durationSeconds)).toEqual([600]);
    expect((await day([exact], null, date)).waypoints.map((w) => w.durationSeconds)).toEqual([600]);
  }
});

it('after an account change, a stay kept under the old source is counted once', async () => {
  const { waypoints } = await day([oldNight, newNight], [newNight]);
  expect(waypoints.map((w) => w.id)).toEqual(['new-1']);
});

it('counts it once during an outage too, from the newest account', async () => {
  const value = await day([oldNight, newNight], null);
  expect(value.mapUnavailable).toBe(true);
  expect(value.waypoints.map((w) => w.id)).toEqual(['new-1']);
});

it('keeps an old stay the current account does not have', async () => {
  const morning = stay('old-0', 'old', HOME, '2026-06-01T15:00:00.000Z', '2026-06-01T16:00:00.000Z');
  expect((await day([morning, oldNight, newNight], [newNight])).waypoints.map((w) => w.id)).toEqual(['old-0', 'new-1']);
});

it('keeps overlapping stays at different places, or that barely overlap', async () => {
  const live = stay('new-2', 'new', HOME, '2026-06-01T18:00:00.000Z', '2026-06-01T20:00:00.000Z');
  const elsewhere = stay('old-2', 'old', PARK, '2026-06-01T18:30:00.000Z', '2026-06-01T19:30:00.000Z');
  const earlier = stay('old-3', 'old', HOME, '2026-06-01T17:00:00.000Z', '2026-06-01T18:10:00.000Z');
  expect((await day([elsewhere, earlier], [live])).waypoints.map((w) => w.id)).toEqual(['old-3', 'new-2', 'old-2']);
});

it('never drops one of two stays from the same account', async () => {
  const twin = { ...oldNight, id: 'old-9' };
  expect((await day([oldNight, twin], null)).waypoints).toHaveLength(2);
});

it.each([
  ['2026-03-08', '2026-03-08T08:00:00.000Z', '2026-03-09T07:00:00.000Z', 23],
  ['2026-11-01', '2026-11-01T07:00:00.000Z', '2026-11-02T08:00:00.000Z', 25],
])('a stay around %s fills exactly that local day', async (date, from, to, hours) => {
  const around = (id, source) => stay(id, source, HOME,
    new Date(Date.parse(from) - 3600e3).toISOString(), new Date(Date.parse(to) + 3600e3).toISOString());
  const saved = [around('old-4', 'old'), around('new-4', 'new')];
  for (const live of [[saved[1]], null]) {
    expect((await day(saved, live, date)).waypoints.map((w) => w.durationSeconds)).toEqual([hours * 3600]);
  }
});

it('keeps source keys inside: neither the day view nor the lifelog entry shows one', async () => {
  const value = await day([oldNight, newNight], [newNight]);
  expect(JSON.stringify(value)).not.toContain('sourceKey');
  const entries = locationWaypointsExtractor.extractForDate([oldNight, newNight], '2026-06-01');
  expect(entries.map((entry) => entry.id)).toEqual(['new-1']);
  expect(entries[0]).not.toHaveProperty('sourceKey');
});
