import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from '../../../../tests/_lib/memory-http/request.mjs';
import { createLocationModule } from '../composition.mjs';
import { createMemoryLocationStore } from '../adapters/MemoryLocationStore.mjs';

const TOKEN = 'phone-device-token';
const NOW = Date.parse('2026-12-08T18:00:00.000Z');
const DEVICES = {
  phone: { location: { users: ['member'] } },
  'phone-emulator': {},
};
const point = (n) => ({ id: `p-install-${n}`, at: new Date(NOW - 60_000 * n).toISOString(), lat: 47.6, lng: -122.3 });
const batch = { batchId: 'b-0001-abc', deviceId: 'dayside-phone', points: [point(1), point(2)] };

function app({ unconfigured = false, signedIn = null, roles = [] } = {}) {
  const memory = createMemoryLocationStore();
  if (unconfigured) memory.data.unconfigured.add('member');
  const ledgerUsers = {};
  const publish = vi.fn();
  let placesDocument = { revision: 0, places: [], retired: {} };
  const places = { load: () => structuredClone(placesDocument), save: (next) => { placesDocument = structuredClone(next); } };
  const module = createLocationModule({
    listUsers: () => ['member'], now: () => NOW,
    deviceConfig: (key) => DEVICES[key] ?? null,
    checkDeviceToken: (key, token) => (key === 'phone' && token === TOKEN ? true : 'wrong_token'),
    publish,
    adapters: {
      store: memory.store, timeline: memory.timeline, places, scheduler: { after: () => () => {} },
      ledger: { load: (user) => structuredClone(ledgerUsers[user] ?? { batches: {}, events: {} }), save: (user, l) => { ledgerUsers[user] = structuredClone(l); } },
    },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  });
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => { if (signedIn) { req.user = { sub: signedIn }; req.roles = roles; } next(); });
  server.use('/location', module.router);
  return { server, memory, publish };
}

const post = (server, { device = 'fleet:phone', token = TOKEN, user = 'member', body = batch } = {}) => {
  let req = request(server).post(`/location/points${user ? `?user=${user}` : ''}`);
  if (device) req = req.set('X-Dayside-Device', device);
  if (token) req = req.set('Authorization', `Bearer ${token}`);
  return req.send(body);
};

describe('POST /location/points', () => {
  it('stores a batch from the bound phone, then answers its resend as a duplicate', async () => {
    const { server, publish } = app();
    const first = await post(server);
    expect(first.status).toBe(200);
    expect(first.headers['cache-control']).toBe('private, no-store');
    expect(first.body).toEqual({ ok: true, batchId: 'b-0001-abc', stored: true, duplicate: false, store: { saved: 2, duplicate: 0, filtered: 0 } });
    expect(publish).toHaveBeenCalledWith('location', expect.objectContaining({ type: 'location.points.received', user: 'member', points: 2 }));
    expect(JSON.stringify(publish.mock.calls)).not.toContain('47.6');
    const again = await post(server);
    expect(again).toMatchObject({ status: 200, body: { ok: true, batchId: 'b-0001-abc', duplicate: true } });
  });

  it('no device and no token: 401', async () => {
    const res = await post(app().server, { device: null, token: null });
    expect(res).toMatchObject({ status: 401, body: { ok: false, error: 'device_token_invalid' } });
  });

  it('the bound phone with a wrong or missing token: 401', async () => {
    expect((await post(app().server, { token: 'not-it' })).body).toMatchObject({ error: 'device_token_invalid', reason: 'wrong_token' });
    expect((await post(app().server, { token: null })).status).toBe(401);
  });

  it('the right token for a user the phone is not bound to: 403', async () => {
    const res = await post(app().server, { user: 'someone-else' });
    expect(res).toMatchObject({ status: 403, body: { error: 'device_not_allowed', reason: 'user_not_bound' } });
  });

  it('the phone emulator has no location binding: 403, with or without a token', async () => {
    const { server, memory } = app();
    expect((await post(server, { device: 'fleet:phone-emulator' })).status).toBe(403);
    expect((await post(server, { device: 'fleet:phone-emulator', token: null })).status).toBe(403);
    expect(memory.store.calls).toHaveLength(0);
  });

  it('a store not set up yet: 503 store_unconfigured with Retry-After', async () => {
    const res = await post(app({ unconfigured: true }).server);
    expect(res).toMatchObject({ status: 503, body: { ok: false, error: 'store_unconfigured', retryAfterSeconds: 3600 } });
    expect(res.headers['retry-after']).toBe('3600');
  });

  it('a broken batch: 400; too many points: 413; some bad points: 422 with the rest stored', async () => {
    const { server } = app();
    expect((await post(server, { body: { ...batch, batchId: 'x' } })).status).toBe(400);
    const many = Array.from({ length: 501 }, (_, n) => point(n));
    expect((await post(server, { body: { ...batch, points: many } })).status).toBe(413);
    const res = await post(server, { body: { ...batch, batchId: 'b-0002-abc', points: [point(3), { ...point(4), lng: 500 }] } });
    expect(res).toMatchObject({ status: 422, body: { ok: false, error: 'invalid_batch', stored: true, rejected: [{ id: 'p-install-4', reason: 'invalid_coordinates' }] } });
  });
});

const phoneGet = (server, path, { device = 'fleet:phone', token = TOKEN } = {}) => {
  let req = request(server).get(path);
  if (device) req = req.set('X-Dayside-Device', device);
  if (token) req = req.set('Authorization', `Bearer ${token}`);
  return req;
};

describe('GET /location/:user/timeline', () => {
  const window = 'from=2026-12-08T00:00:00.000Z&to=2026-12-09T00:00:00.000Z';

  it('the signed-in user reads their own day; another user is 403; nobody is 401', async () => {
    const { server, memory } = app({ signedIn: 'member' });
    memory.data.add('member', [{ at: '2026-12-08T10:00:00.000Z', lat: 47.6, lng: -122.3 }]);
    const res = await request(server).get(`/location/member/timeline?${window}&routes=1`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual({
      user: 'member', from: '2026-12-08T00:00:00.000Z', to: '2026-12-09T00:00:00.000Z',
      stays: [], trail: [[{ at: '2026-12-08T10:00:00.000Z', lat: 47.6, lng: -122.3 }]], checkins: [],
    });
    expect((await request(server).get(`/location/kid/timeline?${window}`)).status).toBe(403);
    expect((await request(app().server).get(`/location/member/timeline?${window}`)).status).toBe(401);
  });

  it('the bound phone reads its user; a wrong token is 401', async () => {
    const { server } = app();
    expect((await phoneGet(server, `/location/member/timeline?${window}`)).status).toBe(200);
    expect((await phoneGet(server, `/location/member/timeline?${window}`, { token: 'nope' })).status).toBe(401);
    expect((await phoneGet(server, `/location/kid/timeline?${window}`)).status).toBe(403);
  });

  it('a window over 7 days or backwards is 400; an unconfigured store is 503', async () => {
    const { server } = app({ signedIn: 'member' });
    expect((await request(server).get('/location/member/timeline?from=2026-12-01T00:00:00Z&to=2026-12-09T00:00:00Z')).status).toBe(400);
    expect((await request(server).get('/location/member/timeline?from=2026-12-09T00:00:00Z&to=2026-12-08T00:00:00Z')).status).toBe(400);
    const res = await request(app({ signedIn: 'member', unconfigured: true }).server).get(`/location/member/timeline?${window}`);
    expect(res).toMatchObject({ status: 503, body: { error: 'store_unconfigured' } });
  });
});

describe('/location/places', () => {
  const home = { name: 'Home', kind: 'home', lat: 47.6, lng: -122.3, radiusM: 150, geofence: true };

  it.each(['owner', 'parent'])('%s creates, edits and deletes places and cannot delete home', async role => {
    const { server } = app({ signedIn: 'member', roles: [role] });
    const created = await request(server).post('/location/places').send(home);
    expect(created).toMatchObject({ status: 201, body: { place: { id: 'home', name: 'Home' } } });
    const gym = await request(server).post('/location/places').send({ ...home, kind: 'gym', name: 'Gym' });
    expect(gym.body.place.id).toBe('gym');
    expect((await request(server).put('/location/places/gym').send({ radiusM: 300 })).body.place.radiusM).toBe(300);
    expect((await request(server).put('/location/places/gym').send({ radiusM: 5 })).body).toMatchObject({ error: 'invalid_place', field: 'radiusM' });
    expect((await request(server).delete('/location/places/home')).status).toBe(409);
    expect((await request(server).delete('/location/places/gym')).status).toBe(204);
    expect((await request(server).delete('/location/places/gym')).status).toBe(404);
  });

  it('a member cannot edit places; nobody signed in is 401', async () => {
    expect((await request(app({ signedIn: 'member', roles: ['member'] }).server).post('/location/places').send(home)).status).toBe(403);
    expect((await request(app().server).post('/location/places').send(home)).status).toBe(401);
  });

  it('the phone gets its geofenced places with an ETag, and 304 when unchanged', async () => {
    const { server } = app({ signedIn: 'member', roles: ['admin'] });
    await request(server).post('/location/places').send(home);
    await request(server).post('/location/places').send({ ...home, kind: 'gym', name: 'Gym', geofence: false });
    const res = await phoneGet(server, '/location/places?user=member');
    expect(res.status).toBe(200);
    expect(res.body.places.map((place) => place.id)).toEqual(['home']);
    expect(res.body.places[0]).not.toHaveProperty('mirror');
    const etag = res.headers.etag;
    expect(etag).toBe('"places-2"');
    const again = await phoneGet(server, '/location/places?user=member').set('If-None-Match', etag);
    expect(again.status).toBe(304);
    expect((await phoneGet(server, '/location/places?user=member', { device: 'fleet:phone-emulator' })).status).toBe(403);
  });
});
