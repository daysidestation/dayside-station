// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { YamlAdminConfigStore } from '#adapters/persistence/yaml/YamlAdminConfigStore.mjs';
import { HouseholdAdminService } from '#apps/admin/HouseholdAdminService.mjs';
import { createAccessModelSources } from '#composition/access/accessModelSources.mjs';
import { createJudgeRuntime } from '#composition/access/accessWarningMode.mjs';
import { createHouseholdMembershipRoutes } from '#composition/access/householdMembership.mjs';
import { createPolicySeeder } from '#composition/access/seedPolicy.mjs';
import { createUnscopedPolicyAdministration } from '#composition/access/unscopedPolicyAdministration.mjs';
import { createAccessModelRouter, mountAdministration } from '../../../../__capabilities/iam/server/public.mjs';
import { unscopedHousehold } from './_unscopedHousehold.mjs';

/**
 * What Admin shows after a save, in warning mode: the summary and the policy page keep what they read
 * for five seconds, and a save makes them forget it. The clock stands still, so nothing here runs out.
 */
const NOW = Date.now();
let house;
afterEach(() => house?.remove());

function fixture({ stations = null } = {}) {
  house = unscopedHousehold();
  const { configService, dataService } = house;
  const clock = () => NOW;
  // The runtime the live judge reads by, made as warning mode makes it.
  const judge = createJudgeRuntime({ configService, dataService, clock });
  judge.declarePermissions();
  createPolicySeeder({ dataService, clock })(judge);
  const allowed = async () => ({ allowed: true });
  const survey = () => ({ routes: new Map(), rules: { ruleFor: () => null } });
  const sources = createAccessModelSources({ configService, dataService, clock, stations, readMode: () => ({ mode: 'warn', live: 'on' }) });
  const policy = createUnscopedPolicyAdministration({ configService, dataService, clock, readMode: () => ({ mode: 'warn' }), authorize: allowed, sessionLive: () => true });
  sources.setAdvise(survey);
  policy.setAdvise(survey);
  const configStore = new YamlAdminConfigStore({ dataRoot: house.root });
  const forget = () => { sources.forget(); policy.forget(); };
  configStore.onPeopleSaved(forget);
  const admin = express.Router();
  admin.use('/access', createAccessModelRouter({ model: sources.model, authorize: allowed }));
  createHouseholdMembershipRoutes({ configStore, configService, dataService, householdId: 'home', authorize: allowed, endSessions() {}, clock }).mount(admin, { path: '/access/membership' });
  policy.mount(admin, { path: '/access', onSaved: forget });
  const app = express().use(express.json(), (req, _res, next) => { req.householdId = 'home'; const sub = req.get('x-as') ?? 'adult-a'; req.user = { sub, sid: 'session-of-' + sub }; next(); }).use('/admin', admin);
  const client = request(app);
  const get = async path => (await client.get('/admin/access' + path)).body;
  const post = (path, body, as = 'adult-a') => client.post('/admin/access' + path).set('x-as', as).send(body);
  return {
    sources, judge, configStore, dataService, get, post,
    async publish(candidate) {
      const { revision } = await get('');
      const preview = await post('/preview', { revision, candidate: { householdId: 'home', ...candidate } });
      expect(preview.status).toBe(200);
      return post('/activate', { revision, digest: preview.body.digest });
    },
    async place(personId, role) {
      const preview = await post('/membership/preview', { change: { kind: 'role', personId, role } });
      expect(preview.status).toBe(200);
      return post('/membership/activate', { digest: preview.body.digest });
    },
    placeShown: async id => (await get('/model')).index.people.find(row => row.id === id).place,
  };
}
const helper = { kind: 'saveRole', role: { id: 'helper', name: 'Helper', direct: ['calendar.read'], parents: [] } };
const group = { kind: 'saveGroup', group: { id: 'policy.readers', personIds: ['adult-b'] } };
const give = subject => ({ kind: 'assign', assignment: { id: 'given.helper', roleId: 'helper', subject, resource: null } });

describe('the next read after a save', () => {
  it('shows a saved role, a group and what the group is given', async () => {
    const { get, publish } = fixture();
    expect(await get('/model')).toMatchObject({ policySaved: true, policyRevision: 1 });
    expect((await publish(helper)).status).toBe(200);
    const made = await get('/model');
    expect(made.policyRevision).toBe(2);
    expect(made.index.roles.map(row => row.id)).toContain('helper');
    expect((await get('/roles/helper')).id).toBe('helper');
    expect((await publish(group)).status).toBe(200);
    expect((await get('/model')).policyRevision).toBe(3);
    expect((await publish(give({ kind: 'group', id: 'policy.readers' }))).status).toBe(200);
    const given = await get('/model');
    expect(given.policyRevision).toBe(4);
    expect(given.index.people.find(row => row.id === 'adult-b').roleCount).toBe(1);
  });

  it('shows a new place, which no policy revision tells', async () => {
    const { get, place, placeShown } = fixture();
    expect(await placeShown('adult-b')).toBe('member');
    const { membershipSources } = await get('');
    expect(membershipSources.find(row => row.personId === 'adult-b').roles).not.toContain('admin');
    expect((await place('adult-b', 'admin')).status).toBe(200);
    expect(await get('/model')).toMatchObject({ policyRevision: 1 });
    expect(await placeShown('adult-b')).toBe('admin');
    expect((await get('')).membershipSources.find(row => row.personId === 'adult-b').roles).toContain('admin');
  });

  it('shows a profile saved under Members', async () => {
    const { configStore, get } = fixture();
    const roles = async () => (await get('/principals/person/adult-b')).profileRoles;
    expect(await roles()).toEqual(['member', 'parent']);
    const members = new HouseholdAdminService({ configStore, endSessions() {}, endAccess() {} });
    members.updateMember('adult-b', { roles: ['member', 'parent', 'teacher'] });
    expect(await roles()).toEqual(['member', 'parent', 'teacher']);
  });

  it('is what a fresh read gives too, without a save it was told of', async () => {
    const { sources, judge } = fixture();
    await sources.model();
    const { grants } = judge.savedPolicies.read('home');
    judge.savedPolicies.activate('home', 1, { grants });
    expect((await sources.model()).summary().policyRevision).toBe(1);
    expect((await sources.model({ fresh: true })).summary().policyRevision).toBe(2);
  });
});

it('does not keep a summary whose reading began before the save', async () => {
  let release;
  const stations = { registry: { stations: () => new Promise(resolve => { release = () => resolve([]); }) } };
  const { sources, publish } = fixture({ stations });
  const early = sources.model();
  expect(release).toBeTypeOf('function');
  const answerEarly = release;
  expect((await publish(helper)).status).toBe(200);
  answerEarly();
  await early;
  const next = sources.model();
  release();
  expect((await next).summary().policyRevision).toBe(2);
  expect(await sources.model()).toBe(await next);
});

it('keeps the summary when a save was refused, only previewed, or could not be written', async () => {
  const { sources, post, get, configStore } = fixture();
  const before = await sources.model();
  expect((await post('/preview', { revision: 1, candidate: { householdId: 'home', ...helper } })).status).toBe(200);
  expect((await post('/activate', { revision: 1, digest: 'none' })).status).toBe(409);
  expect((await post('/membership/preview', { change: { kind: 'role', personId: 'adult-b', role: 'admin' } })).status).toBe(200);
  expect((await post('/membership/activate', { digest: 'none' })).status).toBeGreaterThanOrEqual(400);
  configStore.assertWritable = () => { throw new Error('read only'); };
  expect(() => configStore.writeMemberProfile('adult-b', {})).toThrow('read only');
  expect(await sources.model()).toBe(before);
  expect((await get('/model')).policyRevision).toBe(1);
});

it('keeps the summary when a new place was refused because its history could not be written', async () => {
  const { sources, dataService, place, placeShown } = fixture();
  const before = await sources.model();
  const history = vi.spyOn(dataService.household, 'writeAtomic').mockReturnValueOnce(false);
  expect(await place('adult-b', 'admin')).toMatchObject({ status: 503, body: { code: 'history_unavailable' } });
  expect(await sources.model()).toBe(before);
  history.mockRestore();
  expect((await place('adult-b', 'admin')).status).toBe(200);
  expect(await placeShown('adult-b')).toBe('admin');
});

it('leaves what the live judge has read alone: it takes a save up by its own time, as before', async () => {
  const { judge, get, publish, place } = fixture();
  const policy = judge.policies.readForDecision('home');
  const members = judge.directory.snapshot('home');
  await get('/model');
  await publish(helper);
  await place('adult-b', 'admin');
  expect((await get('/model')).policyRevision).toBe(2);
  expect(judge.policies.readForDecision('home')).toBe(policy);
  expect(judge.directory.member('home', 'adult-b').roles).toEqual(members.members.find(row => row.personId === 'adult-b').roles);
});

it('refuses an administrator at once who has just been made a member, for a change already reviewed and for a new one', async () => {
  const { get, post, place } = fixture();
  expect((await place('adult-b', 'admin')).status).toBe(200);
  const change = { revision: 1, candidate: { householdId: 'home', ...helper } };
  const reviewed = await post('/preview', change, 'adult-b');
  expect(reviewed.status).toBe(200);
  // What the policy page keeps of the member list was read while adult-b was an administrator.
  expect((await place('adult-b', 'member')).status).toBe(200);
  expect((await post('/activate', { revision: 1, digest: reviewed.body.digest }, 'adult-b')).status).toBe(403);
  expect((await post('/preview', change, 'adult-b')).status).toBe(403);
  expect((await get('/model')).policyRevision).toBe(1);
  expect((await post('/preview', change)).status).toBe(200);
});

it('tells of a save on the policy routes once, before the answer, and of nothing else', async () => {
  const told = [];
  const answers = { activate: { status: 409 }, preview: { digest: 'd' }, effective: {}, inspect: { revision: 1 } };
  const api = Object.fromEntries(Object.keys(answers).map(name => [name, async () => answers[name]]));
  const router = mountAdministration(express.Router(), api, { path: '/access', identityOf: () => ({ householdId: 'home' }), onSaved: () => told.push('saved') });
  const client = request(express().use(express.json(), (req, _res, next) => { req.householdId = 'home'; next(); }, router));
  await client.post('/access/activate').send({});
  await client.post('/access/preview').send({});
  await client.post('/access/effective').send({});
  await client.get('/access');
  expect(told).toEqual([]);
  answers.activate = { revision: 2 };
  expect((await client.post('/access/activate').send({})).body).toEqual({ revision: 2 });
  expect(told).toEqual(['saved']);
});
