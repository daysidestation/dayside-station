import { expect, it, vi } from 'vitest';
import { LifeApiOperations } from './LifeApiOperations.mjs';

it.each([
  ['2026-03-08', '2026-03-08T08:00:00.000Z', '2026-03-09T07:00:00.000Z'],
  ['2026-11-01', '2026-11-01T07:00:00.000Z', '2026-11-02T08:00:00.000Z'],
])('reads the local calendar window for %s', async (date, from, to) => {
  const readLocationHistory = vi.fn().mockResolvedValue({
    kind: 'ok', sourceKey: 'account', waypoints: [], routes: [],
  });
  const api = new LifeApiOperations({ readLocationHistory, timezone: 'America/Los_Angeles' });
  expect(await api.dayLocation('member', date)).toEqual({
    kind: 'found', value: { waypoints: [], routes: [], timezone: 'America/Los_Angeles' },
  });
  expect(readLocationHistory).toHaveBeenCalledWith({
    username: 'member', from, to, includeRoutes: true,
  });
});

it('rejects an invalid day or unknown member before consulting the reader', async () => {
  const readLocationHistory = vi.fn();
  const api = new LifeApiOperations({
    readLocationHistory, userDirectory: { getProfile: () => null },
  });
  expect(await api.dayLocation('member', '2026-02-30')).toEqual({ kind: 'invalid_date' });
  expect(await api.dayLocation('member', '2026-02-28')).toEqual({ kind: 'unconfigured' });
  expect(readLocationHistory).not.toHaveBeenCalled();
});

it('falls back to saved waypoints and excludes stale records from the active source on a live read', async () => {
  const readLocationHistory = vi.fn()
    .mockResolvedValueOnce({ kind: 'unavailable' })
    .mockResolvedValueOnce({ kind: 'ok', sourceKey: 'another-account', waypoints: [], routes: [] });
  const waypoints = [{ id: '1', placeName: 'Library' }];
  const readSavedWaypoints = vi.fn().mockResolvedValueOnce(waypoints).mockResolvedValueOnce([]);
  const api = new LifeApiOperations({ readLocationHistory, readSavedWaypoints });
  expect(await api.dayLocation('member', '2026-06-01')).toEqual({
    kind: 'found', value: { routes: [], waypoints, mapUnavailable: true, timezone: 'UTC' },
  });
  expect(await api.dayLocation('member', '2026-06-01')).toEqual({
    kind: 'found', value: { routes: [], waypoints: [], timezone: 'UTC' },
  });
  expect(readSavedWaypoints).toHaveBeenNthCalledWith(1, 'member', '2026-06-01');
  expect(readSavedWaypoints).toHaveBeenNthCalledWith(2, 'member', '2026-06-01',
    { sourceKey: 'another-account', timezone: 'UTC', waypoints: [] });
});

it('presents the same shape for two interchangeable readers without exposing their source keys', async () => {
  const read = sourceKey => async () => ({ kind: 'ok', sourceKey, waypoints: [], routes: [] });
  const first = new LifeApiOperations({ readLocationHistory: read('first') });
  const second = new LifeApiOperations({ readLocationHistory: read('second') });
  expect(await first.dayLocation('member', '2026-06-01'))
    .toEqual(await second.dayLocation('member', '2026-06-01'));
});

it('refuses a reversed range instead of answering that nothing was logged', async () => {
  const aggregateRange = vi.fn(async () => ({ days: {} }));
  const api = new LifeApiOperations({ aggregator: { aggregateRange } });
  expect(await api.range('member', '2026-06-02', '2026-06-01')).toEqual({ kind: 'invalid_range' });
  expect(aggregateRange).not.toHaveBeenCalled();
  expect((await api.range('member', '2026-06-01', '2026-06-01')).kind).toBe('found');
});

it('C02.4: unconfigured, unavailable and empty are three answers', async () => {
  const day = (reading, saved = []) => new LifeApiOperations({
    readLocationHistory: async () => reading, readSavedWaypoints: async () => saved,
  }).dayLocation('member', '2026-06-01');
  const found = extra => ({ kind: 'found', value: { waypoints: [], routes: [], timezone: 'UTC', ...extra } });
  expect(await day({ kind: 'unconfigured' })).toEqual({ kind: 'unconfigured' });
  expect(await day({ kind: 'unavailable' })).toEqual(found({ mapUnavailable: true }));
  expect(await day({ kind: 'ok', sourceKey: 'account', waypoints: [], routes: [] })).toEqual(found());
  // A saved record outlives the setting: the day is shown, with no map.
  const waypoints = [{ id: '1', placeName: 'Library' }];
  expect(await day({ kind: 'unconfigured' }, waypoints)).toEqual(found({ waypoints, mapUnavailable: true }));
});
