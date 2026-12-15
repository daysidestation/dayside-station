import { describe, expect, it, vi } from 'vitest';
import { createGeoPulseStore } from './GeoPulseLocationStore.mjs';

const TOKEN = 'example-key';
const getUserAuth = () => ({ url: 'https://location.example', token: TOKEN });
const httpError = (status) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });
const logger = () => ({ warn: vi.fn(), info: vi.fn(), debug: vi.fn() });
const NOW = Date.parse('2026-12-08T20:00:00.000Z');

function store({ get = vi.fn(), post = vi.fn(), auth = getUserAuth, now = () => NOW, log = logger() } = {}) {
  return { ...createGeoPulseStore({ getUserAuth: auth, httpClient: { get, post }, now, logger: log }), get, post, log };
}

describe('GeoPulseTimelineSource.lastPointAt', () => {
  it('answers the newest point across segments', async () => {
    const get = vi.fn().mockResolvedValue({ data: { segments: [
      [{ timestamp: '2026-12-08T10:00:00Z', latitude: 47, longitude: -122 }],
      [{ timestamp: '2026-12-08T12:30:00Z', latitude: 47, longitude: -122 }, { timestamp: '2026-12-08T11:00:00Z' }],
    ] } });
    const s = store({ get });
    expect(await s.timeline.lastPointAt({ user: 'member', since: '2026-12-06T20:00:00.000Z' }))
      .toEqual({ kind: 'ok', at: '2026-12-08T12:30:00.000Z' });
    const [url, options] = get.mock.calls[0];
    expect(url).toBe('https://location.example/api/v1/gps/points/path');
    expect(options).toMatchObject({ headers: { 'X-API-Key': TOKEN }, timeout: 7000, maxRedirects: 0,
      params: { from: '2026-12-06T20:00:00.000Z', to: '2026-12-08T20:00:00.000Z' } });
  });

  it('no points is ok with null', async () => {
    const s = store({ get: vi.fn().mockResolvedValue({ data: { segments: [] } }) });
    expect(await s.timeline.lastPointAt({ user: 'member', since: 'x' })).toEqual({ kind: 'ok', at: null });
  });

  it('no auth file is unconfigured; a URL with userinfo or another scheme is refused', async () => {
    expect(await store({ auth: () => null }).timeline.lastPointAt({ user: 'member', since: 'x' })).toEqual({ kind: 'unconfigured' });
    for (const url of ['https://user:pass@location.example', 'ftp://location.example']) {
      const s = store({ auth: () => ({ url, token: TOKEN }) });
      expect((await s.timeline.lastPointAt({ user: 'member', since: 'x' })).kind).toBe('unavailable');
      expect(s.get).not.toHaveBeenCalled();
    }
  });

  it('a refused credential is unavailable/auth, logged without the token, and not retried for 5 minutes', async () => {
    let now = NOW;
    const log = logger();
    const get = vi.fn().mockRejectedValue(httpError(401));
    const s = store({ get, now: () => now, log });
    expect(await s.timeline.lastPointAt({ user: 'member', since: 'x' })).toMatchObject({ kind: 'unavailable', reason: 'auth' });
    expect(await s.timeline.lastPointAt({ user: 'member', since: 'x' })).toMatchObject({ kind: 'unavailable', reason: 'auth' });
    expect(get).toHaveBeenCalledTimes(1);
    now += 5 * 60 * 1000;
    await s.timeline.lastPointAt({ user: 'member', since: 'x' });
    expect(get).toHaveBeenCalledTimes(2);
    expect(log.warn).toHaveBeenCalledWith('location.store.auth_failed', { user: 'member', status: 401 });
    expect(JSON.stringify([log.warn.mock.calls, log.info.mock.calls])).not.toContain(TOKEN);
  });

  it('server errors and timeouts are unavailable with a 60 s retry', async () => {
    const s = store({ get: vi.fn().mockRejectedValueOnce(httpError(502)).mockRejectedValueOnce(Object.assign(new Error('t'), { code: 'ECONNABORTED' })) });
    expect(await s.timeline.lastPointAt({ user: 'member', since: 'x' })).toEqual({ kind: 'unavailable', retryAfterSeconds: 60 });
    expect(await s.timeline.lastPointAt({ user: 'member', since: 'x' })).toEqual({ kind: 'unavailable', retryAfterSeconds: 60 });
  });

  it('a malformed answer is unavailable', async () => {
    const s = store({ get: vi.fn().mockResolvedValue({ data: { nope: true } }) });
    expect(await s.timeline.lastPointAt({ user: 'member', since: 'x' })).toEqual({ kind: 'unavailable' });
  });
});

describe('GeoPulseLocationStore.ingest', () => {
  const point = (n, over = {}) => ({
    id: `p-${n}`, at: `2026-12-08T17:${String(Math.floor(n / 60) % 60).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}.000Z`, lat: 47.6, lng: -122.3,
    accuracyM: null, altitudeM: null, speedMps: null, bearing: null, battery: null, kind: 'fix', ...over,
  });
  const ok = (data) => ({ data: { accepted: 0, saved: 0, duplicate: 0, filtered: 0, ...data } });

  it('maps each point to a Home Assistant item with null for every unknown', async () => {
    const post = vi.fn().mockResolvedValue(ok({ saved: 2 }));
    const s = store({ post });
    const answer = await s.store.ingest({ user: 'member', sourceId: 'dayside-phone', points: [
      point(1), point(2, { accuracyM: 12, altitudeM: 0, speedMps: 13.4, battery: 0.64 }),
    ] });
    expect(answer).toEqual({ kind: 'ok', saved: 2, duplicate: 0, filtered: 0 });
    const [url, items, options] = post.mock.calls[0];
    expect(url).toBe('https://location.example/api/v1/gps/ingest/home-assistant/batch');
    expect(options.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(options).toMatchObject({ timeout: 7000, maxRedirects: 0 });
    expect(items[0]).toEqual({
      device_id: 'dayside-phone', timestamp: '2026-12-08T17:00:01.000Z',
      location: { latitude: 47.6, longitude: -122.3, accuracy: null, altitude: null, speed: null },
      battery: { level: null },
    });
    expect(items[1].location).toEqual({ latitude: 47.6, longitude: -122.3, accuracy: 12, altitude: 0, speed: 13.4 });
    expect(items[1].battery).toEqual({ level: 64 });
  });

  it('sends at most 500 items a call and adds the answers up', async () => {
    const post = vi.fn().mockImplementation(async (_url, items) => ok({ saved: items.length - 1, duplicate: 1 }));
    const s = store({ post });
    const points = Array.from({ length: 1200 }, (_, n) => point(n));
    expect(await s.store.ingest({ user: 'member', sourceId: 'dayside-phone', points }))
      .toEqual({ kind: 'ok', saved: 1197, duplicate: 3, filtered: 0 });
    expect(post.mock.calls.map(([, items]) => items.length)).toEqual([500, 500, 200]);
  });

  it('413 splits the call in two, once', async () => {
    const post = vi.fn()
      .mockRejectedValueOnce(httpError(413))
      .mockResolvedValueOnce(ok({ saved: 2 }))
      .mockResolvedValueOnce(ok({ saved: 2 }));
    const s = store({ post });
    expect(await s.store.ingest({ user: 'member', sourceId: 'd', points: [point(1), point(2), point(3), point(4)] }))
      .toMatchObject({ kind: 'ok', saved: 4 });
    expect(post.mock.calls.map(([, items]) => items.length)).toEqual([4, 2, 2]);

    const again = vi.fn().mockRejectedValue(httpError(413));
    expect((await store({ post: again }).store.ingest({ user: 'member', sourceId: 'd', points: [point(1), point(2)] })).kind).toBe('rejected');
    expect(again).toHaveBeenCalledTimes(2);
  });

  it('404 on the batch path falls back to the single endpoint, 10 at a time, and remembers it', async () => {
    let inFlight = 0;
    let most = 0;
    const post = vi.fn().mockImplementation(async (url) => {
      if (url.endsWith('/batch')) throw httpError(404);
      inFlight += 1; most = Math.max(most, inFlight);
      await new Promise((resolve) => setImmediate(resolve));
      inFlight -= 1;
      return { data: {} };
    });
    const s = store({ post });
    const points = Array.from({ length: 25 }, (_, n) => point(n));
    expect(await s.store.ingest({ user: 'member', sourceId: 'd', points })).toEqual({ kind: 'ok', saved: 25, duplicate: 0, filtered: 0 });
    expect(most).toBe(10);
    const singleCalls = post.mock.calls.filter(([url]) => url.endsWith('/home-assistant'));
    expect(singleCalls).toHaveLength(25);
    expect(singleCalls[0][1]).toMatchObject({ device_id: 'd', timestamp: points[0].at });
    post.mockClear();
    await s.store.ingest({ user: 'member', sourceId: 'd', points: [point(1)] });
    expect(post.mock.calls.map(([url]) => url)).toEqual(['https://location.example/api/v1/gps/ingest/home-assistant']);
  });

  it('singleIngest in the auth file uses the single endpoint from the start', async () => {
    const post = vi.fn().mockResolvedValue({ data: { saved: 1 } });
    const s = store({ post, auth: () => ({ url: 'https://location.example', token: TOKEN, singleIngest: true }) });
    await s.store.ingest({ user: 'member', sourceId: 'd', points: [point(1)] });
    expect(post.mock.calls[0][0]).toBe('https://location.example/api/v1/gps/ingest/home-assistant');
  });

  it('401 is unavailable/auth, the token never logged; no auth file is unconfigured', async () => {
    const log = logger();
    const s = store({ post: vi.fn().mockRejectedValue(httpError(401)), log });
    expect(await s.store.ingest({ user: 'member', sourceId: 'd', points: [point(1)] }))
      .toEqual({ kind: 'unavailable', reason: 'auth', retryAfterSeconds: 300 });
    expect(JSON.stringify([log.warn.mock.calls, log.info.mock.calls])).not.toContain(TOKEN);
    expect(await store({ auth: () => null }).store.ingest({ user: 'member', sourceId: 'd', points: [point(1)] }))
      .toEqual({ kind: 'unconfigured' });
  });

  it('a server error is unavailable with a 60 s retry', async () => {
    const s = store({ post: vi.fn().mockRejectedValue(httpError(503)) });
    expect(await s.store.ingest({ user: 'member', sourceId: 'd', points: [point(1)] })).toEqual({ kind: 'unavailable', retryAfterSeconds: 60 });
  });
});

// Carried over from the retired backend GeoPulseClient tests.
describe('GeoPulseTimelineSource.stays and trail', () => {
  const window = { user: 'member', from: '2026-06-01T00:00:00.000Z', to: '2026-06-02T00:00:00.000Z' };
  const at = { timestamp: '2026-06-01T06:00:00Z', latitude: 47, longitude: -122 };
  const timeline = {
    userId: 'source-account', staysCount: 1,
    stays: [{ ...at, id: 123, locationName: 'Library', stayDuration: 3600 }],
  };

  it('normalizes stays, with a source key for the store account', async () => {
    const get = vi.fn().mockResolvedValue({ data: timeline });
    const s = store({ get });
    const answer = await s.timeline.stays(window);
    expect(answer.kind).toBe('ok');
    expect(answer.sourceKey).toMatch(/^[0-9a-f]{64}$/);
    expect(answer.stays).toEqual([{
      id: '123', placeName: 'Library', arrivalAt: '2026-06-01T06:00:00.000Z',
      departureAt: '2026-06-01T07:00:00.000Z', lat: 47, lng: -122, placeId: null,
    }]);
    const [url, options] = get.mock.calls[0];
    expect(url).toBe('https://location.example/api/v1/timeline');
    expect(options.params).toEqual({ from: window.from, to: '2026-06-01T23:59:59.999Z' });
    const other = await store({ get: vi.fn().mockResolvedValue({ data: { ...timeline, userId: 'another' } }) }).timeline.stays(window);
    expect(other.sourceKey).not.toBe(answer.sourceKey);
  });

  it('a stay without a name is an unknown place', async () => {
    const get = vi.fn().mockResolvedValue({ data: { ...timeline, stays: [{ ...timeline.stays[0], locationName: '' }] } });
    expect((await store({ get }).timeline.stays(window)).stays[0].placeName).toBe('Unknown place');
  });

  it('an incomplete or malformed timeline is unavailable', async () => {
    for (const data of [
      { ...timeline, staysCount: 2 },
      { ...timeline, userId: null },
      { ...timeline, stays: [{ ...timeline.stays[0], latitude: 99 }] },
      { ...timeline, stays: [{ ...timeline.stays[0], stayDuration: -1 }] },
    ]) {
      expect(await store({ get: vi.fn().mockResolvedValue({ data }) }).timeline.stays(window)).toEqual({ kind: 'unavailable' });
    }
    expect(await store({ auth: () => null }).timeline.stays(window)).toEqual({ kind: 'unconfigured' });
  });

  it('keeps disjoint path segments apart', async () => {
    const get = vi.fn().mockResolvedValue({ data: { segments: [[at], [{ ...at, timestamp: '2026-06-01T08:00:00Z' }]] } });
    const answer = await store({ get }).timeline.trail(window);
    expect(answer).toEqual({ kind: 'ok', segments: [
      [{ at: '2026-06-01T06:00:00.000Z', lat: 47, lng: -122 }],
      [{ at: '2026-06-01T08:00:00.000Z', lat: 47, lng: -122 }],
    ] });
    expect(get.mock.calls[0][0]).toBe('https://location.example/api/v1/gps/points/path');
    const broken = vi.fn().mockResolvedValue({ data: { segments: [[{ ...at, longitude: 'x' }]] } });
    expect(await store({ get: broken }).timeline.trail(window)).toEqual({ kind: 'unavailable' });
  });
});

describe('GeoPulseTimelineSource.mirrorNamedPlaces', () => {
  const home = { placeId: 'home', name: 'Home', lat: 47.6, lng: -122.3, radiusM: 150, mirrorId: null };
  const school = { placeId: 'school', name: 'School', lat: 47.7, lng: -122.2, radiusM: 200, mirrorId: null };

  function favoritesServer(initial = []) {
    let areas = initial.map((area) => ({ ...area }));
    let next = 100;
    const get = vi.fn().mockImplementation(async () => ({ data: { points: [{ id: 1, name: 'A pin' }], areas: areas.map((a) => ({ ...a })) } }));
    const post = vi.fn().mockImplementation(async (_url, body) => {
      areas = areas.filter((area) => !body.deleteIds.includes(area.id));
      for (const update of body.updates) {
        areas = areas.map((area) => (area.id === update.favoriteId ? { ...area, ...update.changes } : area));
      }
      for (const area of body.areas) { areas.push({ ...area, id: next }); next += 1; }
      return { data: { jobId: 'job-1' } };
    });
    return { get, post, areas: () => areas };
  }

  it('creates the missing copies and learns their ids by listing again', async () => {
    const server = favoritesServer([{ id: 7, name: 'Made by hand', northEastLat: 1, northEastLon: 1, southWestLat: 0, southWestLon: 0 }]);
    const s = store({ get: server.get, post: server.post });
    const answer = await s.timeline.mirrorNamedPlaces({ user: 'member', places: [home, school], retiredIds: [] });
    expect(answer).toEqual({ kind: 'ok', mirrorIds: { home: '100', school: '101' } });
    const [url, body, options] = server.post.mock.calls[0];
    expect(url).toBe('https://location.example/api/v1/favorites/bulk-apply');
    expect(options.headers['X-API-Key']).toBe(TOKEN);
    expect(body.points).toEqual([]);
    expect(body.areas.map((area) => area.name)).toEqual(['Home', 'School']);
    expect(body.areas[0].northEastLat).toBeGreaterThan(47.6);
    expect(body.areas[0].southWestLon).toBeLessThan(-122.3);
    expect(server.areas().map((area) => area.id)).toContain(7);
  });

  it('changes nothing when the copies match, and edits only its own copies', async () => {
    const server = favoritesServer();
    const s = store({ get: server.get, post: server.post });
    const { mirrorIds } = await s.timeline.mirrorNamedPlaces({ user: 'member', places: [home], retiredIds: [] });
    server.post.mockClear();
    const same = await s.timeline.mirrorNamedPlaces({ user: 'member', places: [{ ...home, mirrorId: mirrorIds.home }], retiredIds: [] });
    expect(same).toEqual({ kind: 'ok', mirrorIds: { home: '100' } });
    expect(server.post).not.toHaveBeenCalled();

    await s.timeline.mirrorNamedPlaces({ user: 'member', places: [{ ...home, name: 'House', mirrorId: '100' }], retiredIds: [] });
    const body = server.post.mock.calls[0][1];
    expect(body.areas).toEqual([]);
    expect(body.updates).toEqual([expect.objectContaining({ favoriteId: 100, changes: expect.objectContaining({ name: 'House' }) })]);
  });

  it('deletes retired copies it made, never ids the store does not hold, and recreates a copy deleted by hand', async () => {
    const server = favoritesServer([{ id: 55, name: 'Old gym', northEastLat: 1, northEastLon: 1, southWestLat: 0, southWestLon: 0 }]);
    const s = store({ get: server.get, post: server.post });
    const answer = await s.timeline.mirrorNamedPlaces({ user: 'member', places: [{ ...home, mirrorId: '99' }], retiredIds: ['55', '404'] });
    expect(server.post.mock.calls[0][1].deleteIds).toEqual([55]);
    expect(server.post.mock.calls[0][1].areas.map((area) => area.name)).toEqual(['Home']);
    expect(answer.mirrorIds.home).toBe('100');
  });

  it('a refused credential or an outage is unavailable; no auth file is unconfigured', async () => {
    expect(await store({ get: vi.fn().mockRejectedValue(httpError(401)) }).timeline.mirrorNamedPlaces({ user: 'member', places: [home], retiredIds: [] }))
      .toEqual({ kind: 'unavailable', reason: 'auth', retryAfterSeconds: 300 });
    const server = favoritesServer();
    server.post.mockRejectedValue(httpError(502));
    expect(await store({ get: server.get, post: server.post }).timeline.mirrorNamedPlaces({ user: 'member', places: [home], retiredIds: [] }))
      .toEqual({ kind: 'unavailable', retryAfterSeconds: 60 });
    expect(await store({ auth: () => null }).timeline.mirrorNamedPlaces({ user: 'member', places: [home], retiredIds: [] }))
      .toEqual({ kind: 'unconfigured' });
  });
});
