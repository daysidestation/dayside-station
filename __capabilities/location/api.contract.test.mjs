import { expect, it, vi } from 'vitest';
import { errorHandlerMiddleware } from '#system/http/middleware/index.mjs';
import { routerFixture } from '../../tests/_lib/api-contract/routerFixture.mjs';
import { createLocationModule } from './server/composition.mjs';
import { createMemoryLocationStore } from './server/adapters/MemoryLocationStore.mjs';

const owner = '__capabilities/location';
const base = '/api/v1/location';
const now = Date.parse('2026-01-02T18:00:00.000Z');
const TOKEN = 'fixture-phone';
const window = { from: '2026-01-02T00:00:00.000Z', to: '2026-01-03T00:00:00.000Z', routes: '1' };
const library = { name: 'Library', kind: 'other', lat: 10.5, lng: 20.5, radiusM: 150, geofence: true };
const point = n => ({ id: 'point-' + n, at: new Date(now - n * 60_000).toISOString(), lat: 10.5, lng: 20.5 });
const batch = { batchId: 'batch-0001', deviceId: 'example-phone', points: [point(1), point(2)] };

async function setup({ ownerRoles = null } = {}) {
  const memory = createMemoryLocationStore();
  for (const user of ['member', 'other']) {
    memory.data.add(user, [{ id: user, at: '2026-01-02T10:00:00.000Z', lat: 1, lng: user === 'other' ? 77 : 2 }]);
    memory.data.stays.set(user, [{ id: 'stay-' + user, placeName: null, arrivalAt: '2026-01-02T09:00:00.000Z', departureAt: '2026-01-02T10:00:00.000Z', lat: 1, lng: 2 }]);
  }
  let document = { revision: 0, places: [], retired: {} };
  const ledger = new Map();
  const places = { load: vi.fn(() => structuredClone(document)), save: vi.fn(next => { document = structuredClone(next); }) };
  const publish = vi.fn(), after = vi.fn(() => () => {});
  const reads = vi.spyOn(memory.timeline, 'stays');
  const locationRouter = () => createLocationModule({ listUsers: () => ['member', 'other'], now: () => now, publish,
    deviceConfig: key => key === 'phone' ? { location: { users: ['member'] } } : key === 'spare' ? {} : null,
    checkDeviceToken: (_key, token) => token === TOKEN ? true : 'wrong_token',
    adapters: { store: memory.store, timeline: memory.timeline, places, scheduler: { after },
      ledger: { load: user => structuredClone(ledger.get(user) ?? { batches: {}, events: {} }), save: (user, next) => ledger.set(user, structuredClone(next)) } },
    logger: { debug() {}, info() {}, warn() {}, error() {} } }).router;
  const fixture = await routerFixture({ owner, count: 8, owned: row => row.sourceOwner === owner,
    ...(ownerRoles ? { people: { owner: ownerRoles, admin: ['admin'], member: ['member'], other: ['member'] } } : {}),
    mount: app => {
    app.use((req, _res, next) => { req.roles = req.authIdentity?.membership.roles ?? []; next(); });
    app.use(base, locationRouter());
    app.use(errorHandlerMiddleware());
  } });
  const phone = (method, path, { device = 'fleet:phone', token = TOKEN } = {}) => {
    const call = fixture.as(null)[method](base + path).set('X-Dayside-Device', device);
    return token ? call.set('Authorization', 'Bearer ' + token) : call;
  };
  return { ...fixture, memory, places, publish, after, reads, phone };
}

it('lets an owner with the enforcing grant edit household places', async () => {
  const f = await setup({ ownerRoles: ['owner'] });
  f.grant('location.places.write', 'owner');
  const response = await f.as('owner').post(base + '/places').send(library).expect(201);
  expect(response.body.place.id).toBe('library');
});

it('keeps each member’s location history to that member', async () => {
  const f = await setup();
  const mine = base + '/member/timeline', route = base + '/{user}/timeline';
  await f.as(null).get(mine).query(window).expect(401);
  await f.as('member').get(mine).query(window).expect(403);
  await f.as('member').head(mine).query(window).expect(403);
  f.grant('location.history');
  f.grant('location.history', 'admin');
  // Neither another member nor an administrator can read it, whatever they hold.
  await f.as('member').get(base + '/other/timeline').query(window).expect(403);
  await f.as('admin').get(mine).query(window).expect(403);
  await f.as('member').get(mine).query({ ...window, userId: 'other' }).expect(403);
  expect(f.reads).not.toHaveBeenCalled();
  const body = f.valid('get', route, await f.as('member').get(mine).query(window).expect(200));
  expect(body.stays.map(stay => stay.id)).toEqual(['stay-member']);
  expect(JSON.stringify(body)).not.toContain('77');
  expect((await f.as('member').head(mine).query(window).expect(200)).text).toBeFalsy();
  f.valid('get', route, await f.as('member').get(mine).query({ from: window.to, to: window.from }).expect(400));
  f.memory.data.unconfigured.add('member');
  f.valid('get', route, await f.as('member').get(mine).query(window).expect(503));
  f.memory.data.unconfigured.clear();
  const before = f.reads.mock.calls.length;
  f.state.current = false;
  await f.as('member').get(mine).query(window).expect(403);
  expect(f.reads).toHaveBeenCalledTimes(before);
});

it('shows and changes places only with the matching household grant', async () => {
  const f = await setup();
  const path = base + '/places';
  const edits = [['post', path, library], ['put', path + '/library', { radiusM: 300 }], ['delete', path + '/library']];
  for (const [method, url, body] of edits) {
    await f.as(null)[method](url).send(body).expect(401);
    await f.as('admin')[method](url).send(body).expect(403);
  }
  await f.as(null).get(path).expect(401);
  await f.as('member').get(path).expect(403);
  expect(f.places.load).not.toHaveBeenCalled();
  f.grant('location.places.read');
  f.valid('get', path, await f.as('member').get(path).expect(200));
  await f.as('member').head(path).expect(200);
  // Reading never implies editing, and the grant alone does not make a member an editor.
  await f.as('member').post(path).send(library).expect(403);
  f.grant('location.places.write');
  await f.as('member').post(path).send(library).expect(403);
  expect(f.places.save).not.toHaveBeenCalled();
  f.grant('location.places.write', 'admin');
  const admin = f.as('admin');
  await admin.get(path).expect(403);
  expect(f.valid('post', path, await admin.post(path).send(library).expect(201)).place.id).toBe('library');
  f.valid('post', path, await admin.post(path).send({ ...library, radiusM: 1 }).expect(400));
  await admin.post(path).send({ ...library, name: 'Home', kind: 'home' }).expect(201);
  f.valid('post', path, await admin.post(path).send({ ...library, name: 'Home', kind: 'home' }).expect(409));
  expect(f.valid('put', path + '/{id}', await admin.put(path + '/library').send({ radiusM: 300 }).expect(200)).place.radiusM).toBe(300);
  f.valid('put', path + '/{id}', await admin.put(path + '/library').send({ radiusM: 1 }).expect(400));
  f.valid('put', path + '/{id}', await admin.put(path + '/missing').send({}).expect(404));
  f.valid('delete', path + '/{id}', await admin.delete(path + '/home').expect(409));
  await admin.delete(path + '/library').expect(204);
  f.valid('delete', path + '/{id}', await admin.delete(path + '/library').expect(404));
  const saves = f.places.save.mock.calls.length;
  f.state.current = false;
  await admin.post(path).send(library).expect(403);
  expect(f.places.save).toHaveBeenCalledTimes(saves);
});

it('takes positions only from the phone assigned to that member', async () => {
  const f = await setup();
  const path = base + '/points', send = (options, user = 'member', body = batch) => f.phone('post', '/points?user=' + user, options).send(body);
  await f.as(null).post(path).query({ user: 'member' }).send(batch).expect(401);
  // The grant is for a signed-in person, whom the route never accepts.
  f.grant('location.write');
  await f.as('member').post(path).query({ user: 'member' }).send(batch).expect(403);
  f.valid('post', path, await send({ token: 'something-else' }).expect(401));
  await send({ token: null }).expect(401);
  f.valid('post', path, await send({}, 'other').expect(403));
  f.valid('post', path, await send({ device: 'fleet:spare' }).expect(403));
  expect(f.memory.store.calls).toEqual([]);
  expect(f.publish).not.toHaveBeenCalled();
  expect(f.valid('post', path, await send().expect(200)).store.saved).toBe(2);
  expect(f.valid('post', path, await send().expect(200)).duplicate).toBe(true);
  expect(f.memory.store.calls).toEqual([{ user: 'member', sourceId: 'example-phone', points: 2 }]);
  f.valid('post', path, await send({}, 'member', { ...batch, batchId: 'short' }).expect(400));
  f.valid('post', path, await send({}, 'member', { ...batch, points: Array.from({ length: 501 }, (_, n) => point(n)) }).expect(413));
  f.valid('post', path, await send({}, 'member', { ...batch, batchId: 'batch-0002', points: [point(3), { ...point(4), lng: 500 }] }).expect(422));
  f.memory.data.unconfigured.add('member');
  f.valid('post', path, await send({}, 'member', { ...batch, batchId: 'batch-0003' }).expect(503));
});

it('lets the assigned phone read its own member’s history and watched places without a grant', async () => {
  const f = await setup();
  f.grant('location.places.write', 'admin');
  await f.as('admin').post(base + '/places').send(library).expect(201);
  await f.as('admin').post(base + '/places').send({ ...library, name: 'Shop', kind: 'shop', users: ['other'] }).expect(201);
  const places = f.valid('get', base + '/places', await f.phone('get', '/places?user=member').expect(200)).places;
  expect(places.map(place => place.id)).toEqual(['library']);
  await f.phone('get', '/places?user=other').expect(403);
  await f.phone('get', '/places?user=member', { token: 'something-else' }).expect(401);
  expect(f.valid('get', base + '/{user}/timeline', await f.phone('get', '/member/timeline').query(window).expect(200)).user).toBe('member');
  await f.phone('get', '/other/timeline').query(window).expect(403);
});
