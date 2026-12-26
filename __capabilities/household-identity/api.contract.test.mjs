import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { routerFixture } from '../../tests/_lib/api-contract/routerFixture.mjs';
import { createPeopleRouter } from './server/api/people.mjs';
import { YamlNamedGuestStore } from './server/adapters/YamlNamedGuestStore.mjs';
import { PeopleDirectory } from './server/application/PeopleDirectory.mjs';

const path = '/api/v1/admin/people', guests = path + '/guests', guest = guests + '/guest-one';
const route = guests + '/{id}', archive = route + '/archive';
const logger = { debug() {}, info() {}, warn() {}, error() {} };
let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'people-contract-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const mounted = async ({ directory, ownerRoles = null } = {}) => {
  const store = new YamlNamedGuestStore({ pathForHousehold: () => join(root, 'guests.yml') });
  const write = vi.spyOn(store, 'write'), userIds = vi.fn(() => ['member-1']);
  const service = directory === undefined ? new PeopleDirectory({ guestStore: store, householdDirectory: { userIds, userProfile: () => ({ display_name: 'Member One' }) } }) : directory;
  const references = vi.fn(async () => []);
  const fixture = await routerFixture({ owner: '__capabilities/household-identity', count: 6, owned: row => row.surfaceId === 'http.people',
    ...(ownerRoles ? { people: { owner: ownerRoles, admin: ['admin'], member: ['member'], other: ['member'] } } : {}),
    mount: app => {
      app.use((req, _res, next) => { const held = req.authIdentity?.membership.roles; if (held) req.roles = held; next(); });
      app.use(path, createPeopleRouter({ householdId: 'home', directory: service, logger, references }));
    } });
  return { ...fixture, write, userIds, references };
};

it('lists people only for an administrator holding the read grant', async () => {
  const { as, grant, valid, state, userIds } = await mounted();
  const admin = as('admin');
  await as(null).get(path).expect(401);
  await admin.get(path).expect(403);
  grant('admin.people.read', 'member');
  await as('member').get(path).expect(403);
  expect(userIds).not.toHaveBeenCalled();
  grant('admin.people.read', 'admin');
  expect(valid('get', path, await admin.get(path).expect(200)).people).toHaveLength(1);
  await admin.head(path).expect(200);
  // Reading never allows a change.
  await admin.post(guests).set('If-Match', '"0"').send({ name: 'Guest One' }).expect(403);
  state.current = false;
  await admin.get(path).expect(403);
});

it('changes the guest list only for an administrator holding the write grant', async () => {
  const { as, grant, valid, state, write, references } = await mounted();
  const admin = as('admin'), at = revision => request => request.set('If-Match', `"${revision}"`);
  const changes = (caller, revision) => [() => caller.post(guests).send({ name: 'Guest One' }), () => caller.put(guest).send({ name: 'Guest Two' }),
    () => caller.post(guest + '/archive').send({}), () => caller.delete(guest)].map(request => () => at(revision)(request()));
  for (const request of changes(as(null), 0)) await request().expect(401);
  grant('admin.people.write', 'member');
  grant('admin.people.read', 'admin');
  for (const request of [...changes(as('member'), 0), ...changes(admin, 0)]) await request().expect(403);
  expect(write).not.toHaveBeenCalled();
  grant('admin.people.write', 'admin');
  valid('post', guests, await at(0)(admin.post(guests).send({ name: 'Guest One' })).expect(201));
  valid('post', guests, await at(0)(admin.post(guests).send({ name: 'Guest One' })).expect(200));
  valid('post', guests, await at(0)(admin.post(guests).send({ name: 'Guest Two' })).expect(409));
  valid('post', guests, await at(1)(admin.post(guests).send({ name: '' })).expect(422));
  valid('post', guests, await admin.post(guests).send({ name: 'Guest Two' }).expect(428));
  valid('put', route, await at(1)(admin.put(guest).send({ name: 'Renamed Guest', avatar: { kind: 'icon', id: 'star' } })).expect(200));
  valid('put', route, await at(2)(admin.put(guests + '/missing').send({ name: 'Nobody' })).expect(404));
  valid('delete', route, await at(2)(admin.delete(guest)).expect(409));
  valid('post', archive, await at(2)(admin.post(guest + '/archive').send({})).expect(200));
  references.mockResolvedValueOnce([{ id: 'guest-one', seriesId: 'weekly', where: 'program' }]);
  expect(valid('delete', route, await at(3)(admin.delete(guest)).expect(409)).references).toHaveLength(1);
  valid('delete', route, await at(3)(admin.delete(guest)).expect(200));
  write.mockClear();
  state.current = false;
  for (const request of changes(admin, 4)) await request().expect(403);
  expect(write).not.toHaveBeenCalled();
});

it('refuses a legacy administrator without a host role before reading people', async () => {
  const app = express(), directory = { list: vi.fn(async () => []), revision: async () => 1 };
  app.use((req, _res, next) => { req.user = { sub: 'person', hid: 'home', roles: ['admin'] }; next(); });
  app.use(path, createPeopleRouter({ householdId: 'home', directory, logger }));
  expect((await request(app).get(path).expect(403)).body.code).toBe('authorization_denied');
  expect(directory.list).not.toHaveBeenCalled();
});

it('lets an administrator with the enforcing grant through the handler check', async () => {
  const fixture = await mounted();
  fixture.grant('admin.people.read', 'admin');
  expect(fixture.valid('get', path, await fixture.as('admin').get(path).expect(200)).people).toHaveLength(1);
});

it('refuses a member without the required grant, and reports a missing directory', async () => {
  const plain = await mounted();
  plain.grant('admin.people.read', 'member');
  await plain.as('member').get(path).expect(403);
  expect(plain.userIds).not.toHaveBeenCalled();
  const absent = await mounted({ directory: null });
  absent.grant('admin.people.read', 'admin');
  absent.valid('get', path, await absent.as('admin').get(path).expect(503));
});

it('lets a granted owner read people through the enforcing stack', async () => {
  const fixture = await mounted({ ownerRoles: ['owner'] });
  fixture.grant('admin.people.read', 'owner');
  expect(fixture.valid('get', path, await fixture.as('owner').get(path).expect(200)).people).toHaveLength(1);
});
