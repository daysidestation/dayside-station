// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLiveBrowserPolicy } from '#composition/access/liveBrowserPolicy.mjs';
import { accessModelAuthority } from '#composition/access/accessModelSources.mjs';
import { createAccessModeRuntime } from '#composition/access/accessModeRuntime.mjs';
import { createJudge, createJudgeRuntime } from '#composition/access/accessWarningMode.mjs';
import { createPolicySeeder, SEED_NOTE } from '#composition/access/seedPolicy.mjs';
import { createUnscopedPolicyAdministration } from '#composition/access/unscopedPolicyAdministration.mjs';
import { createAdminRecheck } from '#composition/starterLibrary.mjs';
import { liveBrowserAccess } from '#api/middleware/liveBrowserAccess.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';
import { withRequestContext } from '#system/http/middleware/requestContext.mjs';
import { signToken } from '#system/auth/jwt.mjs';
import { legacyRoles, profiles, unscopedHousehold } from './_unscopedHousehold.mjs';

// The Admin parent as it is mounted without scoped sign-in: the live browser policy,
// the permission gate, then the policy routes over an invented household on disk.
let house;
afterEach(() => house?.remove());

function fixture(record, { seeded = record?.warn === true, networkRoles = [], surveyed = true } = {}) {
  house = unscopedHousehold(record);
  const { configService, dataService } = house;
  const state = { sessions: [{ id: 'session-a', username: 'adult-a' }, { id: 'session-b', username: 'adult-b' }], now: Date.now() };
  const clock = () => state.now;
  const sessionStore = { list: () => state.sessions, isActive: id => state.sessions.some(row => row.id === id), touch() {} };
  const jwtConfig = { issuer: 'dayside-station', algorithm: 'HS256' };
  const appRoutes = { admin: ['admin/*'] };
  // What warning mode does as it starts: the judge's rules, and the seed.
  const judge = createJudgeRuntime({ configService, dataService, clock });
  judge.declarePermissions();
  if (seeded) createPolicySeeder({ dataService, clock })(judge);
  const mode = createAccessModeRuntime({ dataService, ids: ['home'], iam: undefined, rollout: null });
  const logger = { error: vi.fn(), warn: vi.fn() };
  const policy = createUnscopedPolicyAdministration({
    configService, dataService, clock, readMode: mode.read, logger, sessionLive: sessionStore.isActive,
    authorize: accessModelAuthority({ householdId: 'home', checkAuthority: createAdminRecheck({
      accounts: { getAccount: async id => profiles[id] ?? null }, sessions: sessionStore, roles: legacyRoles }) }),
  });
  if (surveyed) policy.setAdvise(() => ({ routes: new Map(), rules: {} }));
  const app = express().use(express.json(), withRequestContext((req, _res, next) => { req.householdId = 'home'; req.roles = [...networkRoles]; next(); }));
  app.use(tokenResolver({ jwtSecret: 'fixture', jwtConfig, sessionStore }));
  app.use(liveBrowserAccess({ policy: createLiveBrowserPolicy({ dataService, configService, sessionStore, clock }), appRoutes }));
  app.use(permissionGate({ roles: legacyRoles, appRoutes }));
  const admin = express.Router();
  policy.mount(admin, { path: '/access' });
  admin.get('/features', (_req, res) => res.json({ working: true }));
  app.use('/admin', admin);
  const cookie = (sub, sid) => 'dayside_session=' + signToken({ sub, hid: 'home', sid, roles: profiles[sub].roles ?? [] }, 'fixture', { ...jwtConfig, expiresIn: '1h' });
  const client = request(app);
  const as = who => ({
    get: path => client.get('/admin/access' + path).set('Cookie', who ?? []),
    post: (path, body) => client.post('/admin/access' + path).set('Cookie', who ?? []).send(body),
  });
  return { state, judge, logger, client, administrator: as(cookie('adult-a', 'session-a')), member: as(cookie('adult-b', 'session-b')), nobody: as(null),
    saved: () => judge.savedPolicies.read('home') };
}

const helper = { householdId: 'home', kind: 'saveRole', role: { id: 'helper', name: 'Helper', direct: ['calendar.read'], parents: [] } };
const giveHelper = { householdId: 'home', kind: 'assign', assignment: { id: 'adult-b.helper', roleId: 'helper', subject: { kind: 'person', id: 'adult-b' }, resource: null } };
// A role as it is written now: it holds patterns.
const teacher = { householdId: 'home', kind: 'saveRole', role: { id: 'teacher', name: 'Teacher', direct: [], parents: [], patterns: ['school.*'] } };
const everything = { householdId: 'home', kind: 'saveRole', role: { id: 'everything', name: 'Everything', direct: [], parents: [], patterns: ['*'] } };
const writes = [['post', '/preview', { revision: 1, candidate: helper }], ['post', '/preview', { revision: 1, candidate: teacher }],
  ['post', '/preview', { revision: 1, candidate: everything }], ['post', '/activate', { revision: 1, digest: 'none' }]];
const reads = [['get', ''], ['get', '/catalog'], ['get', '/history'], ['get', '/history?kind=person&id=adult-b'], ['get', '/targets?roleId=helper'],
  ['post', '/effective', { revision: 1, subject: { kind: 'person', id: 'adult-b' }, action: 'calendar.read', resource: { type: 'router', id: 'calendar' } }]];

async function publish(who, candidate, revision) {
  const preview = await who.post('/preview', { revision, candidate });
  expect([preview.status, preview.body.status]).toEqual([200, undefined]);
  const done = await who.post('/activate', { revision, digest: preview.body.digest });
  expect([done.status, done.body]).toEqual([200, { revision: revision + 1 }]);
  return preview.body;
}

describe.each([
  ['the switch on', { enabled: true, warn: true }],
  ['the switch off', { enabled: false, warn: true }],
])('the policy routes in warn, with %s', (_name, record) => {
  it('show an administrator the saved policy, and publish a change through preview', async () => {
    const { administrator, saved } = fixture(record);
    const shown = await administrator.get('');
    expect(shown.status).toBe(200);
    expect(shown.headers['cache-control']).toBe('no-store');
    expect(shown.body).toMatchObject({ householdId: 'home', revision: 1, canChange: true, catalogAvailable: true, mode: 'warn', policySaved: true });
    expect(shown.body.history).toEqual([expect.objectContaining({ kind: 'published', oldRevision: 0, newRevision: 1, note: SEED_NOTE })]);
    expect(shown.body.subjects.filter(row => row.kind === 'person').map(row => row.id)).toEqual(['adult-a', 'adult-b', 'child-c']);
    expect(shown.body.assignmentSubjects.map(row => row.id)).toEqual(['adult-b']);
    expect(shown.body.roleActions).toContain('calendar.read');
    expect(shown.body.roles.map(role => role.id)).toEqual(expect.arrayContaining(['owner', 'admin', 'member']));
    const preview = await publish(administrator, helper, 1);
    expect(preview.diff).toMatchObject({ kind: 'saveRole', roleChanges: [expect.objectContaining({ roleId: 'helper' })] });
    expect(saved()).toMatchObject({ revision: 2, roles: [helper.role] });
    expect((await administrator.get('')).body).toMatchObject({ revision: 2, history: [{ newRevision: 2 }, { newRevision: 1, note: SEED_NOTE }] });
    expect((await administrator.get('/catalog')).body.permissions.find(row => row.id === 'calendar.read'))
      .toMatchObject({ serviceId: 'calendar', resourceType: 'router' });
  });

  it('refuse a member who is not an administrator, and anybody not signed in, on every route', async () => {
    const { member, nobody, administrator, saved } = fixture(record);
    const written = house.policyFile();
    for (const [verb, path, body] of [...reads, ...writes]) {
      expect([verb, path, (await member[verb](path, body)).status]).toEqual([verb, path, 403]);
      expect([verb, path, (await nobody[verb](path, body)).status]).toEqual([verb, path, 401]);
    }
    // A digest somebody else was given does not publish for them either.
    const preview = await administrator.post('/preview', { revision: 1, candidate: helper });
    expect((await member.post('/activate', { revision: 1, digest: preview.body.digest })).status).toBe(403);
    expect(house.policyFile()).toBe(written);
    expect(saved().revision).toBe(1);
  });

  it('refuse a session that has ended and a change made against an older revision', async () => {
    const { administrator, state, saved } = fixture(record);
    await publish(administrator, helper, 1);
    const late = await administrator.post('/preview', { revision: 1, candidate: giveHelper });
    expect([late.status, late.body]).toEqual([409, { status: 409 }]);
    const preview = await administrator.post('/preview', { revision: 2, candidate: giveHelper });
    expect(preview.status).toBe(200);
    state.sessions = [];
    expect((await administrator.post('/activate', { revision: 2, digest: preview.body.digest })).status).toBe(401);
    expect(saved().revision).toBe(2);
  });
});

describe('the policy routes in warn', () => {
  const on = { enabled: true, warn: true };

  it('reports an unassigned role, then who received it, using names in both history reads', async () => {
    const { administrator, state } = fixture(on);
    house.dataService.user.writeAtomic('profile', { ...profiles['adult-b'], display_name: 'Bryn', email: 'not-for-history' }, 'adult-b');
    const before = house.policyFile();
    expect((await administrator.get('/history')).body).toMatchObject({ revision: 1, history: [{ note: SEED_NOTE }] });
    expect(house.policyFile()).toBe(before);
    await publish(administrator, helper, 1);
    state.now += 1;
    await publish(administrator, giveHelper, 2);
    const saved = house.policyFile();
    const response = await administrator.get('/history');
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.revision).toBe(3);
    const rows = response.body.history;
    expect(rows).toEqual((await administrator.get('')).body.history);
    expect(rows.map(row => row.newRevision)).toEqual([3, 2, 1]);
    const role = { kind: 'role', id: 'helper', label: 'Helper' };
    const person = { kind: 'person', id: 'adult-b', label: 'Bryn' };
    expect(rows[1].entities).toEqual([role]);
    expect(rows[1].sentence).toContain('Helper (helper)');
    expect(rows[0].entities).toEqual(expect.arrayContaining([role, person]));
    expect(rows[0].sentence).toContain('Bryn (adult-b)');
    expect(rows[0].sentence).toContain('Helper (helper)');
    expect((await administrator.get('/history?kind=role&id=helper')).body.history).toEqual(rows.slice(0, 2));
    expect((await administrator.get('/history?kind=person&id=adult-b')).body.history).toEqual([rows[0]]);
    expect((await administrator.get('/history?kind=permission&id=calendar.read')).body.history)
      .toEqual(rows.filter(row => row.actions.includes('calendar.read')));
    expect((await administrator.get('/history?kind=role&id=help')).body.history).toEqual([]);
    expect(JSON.stringify(rows)).not.toMatch(/not-for-history|adult-b\.helper|digest-|session-|credentialId|recovery|storageKey/);
    expect(house.policyFile()).toBe(saved);
  });

  it('finds only a group’s changes, including creation without a role, assignment and restore', async () => {
    const { administrator, member, state } = fixture(on);
    const group = { kind: 'group', id: 'policy.helpers' };
    const save = personIds => ({ householdId: 'home', kind: 'saveGroup', group: { id: group.id, personIds } });
    const path = '/history?kind=group&id=' + group.id;
    await member.get(path).expect(403);
    await administrator.get(path).expect(404, { code: 'not_found' });
    await publish(administrator, save([]), 1);
    state.now++;
    await publish(administrator, helper, 2);
    state.now++;
    await publish(administrator, save(['adult-b']), 3);
    state.now++;
    await publish(administrator, { ...giveHelper, assignment: { ...giveHelper.assignment, subject: group } }, 4);
    state.now++;
    await publish(administrator, { householdId: 'home', kind: 'restore', sourceRevision: 3 }, 5);
    const before = house.policyFile();
    const { body } = await administrator.get(path).expect(200);
    expect(body.revision).toBe(6);
    expect(body.history.map(row => row.newRevision)).toEqual([6, 5, 4, 2]);
    expect(body.history[0].sourceRevision).toBe(3);
    expect(body.history[3].entities).toEqual([{ ...group, label: 'Household group' }]);
    expect(body.history).toEqual((await administrator.get('/history')).body.history
      .filter(row => row.entities.some(entry => entry.kind === 'group' && entry.id === group.id)));
    expect(house.policyFile()).toBe(before);
  });

  it('rejects partial, repeated or unsupported history filters instead of returning all changes', async () => {
    const { administrator } = fixture(on);
    for (const bad of ['kind=group', 'kind=group&id=bad%2Fid', 'kind=group&id=a&id=b', 'kind=role', 'id=helper', 'kind=account&id=adult-b', 'kind=role&id=', 'kind=role&id=a&id=b',
      'kind=person&kind=role&id=helper', 'kind=role&id=bad%2Fid', 'kind=role&id=' + 'a'.repeat(123),
      'kind[]=person&id[]=adult-b', 'type=role&entity=helper']) {
      const answer = await administrator.get('/history?' + bad);
      expect([answer.status, answer.body], bad).toEqual([400, { code: 'invalid_history_filter' }]);
    }
  });

  it('matches a screen by its public device id without exposing unrelated devices or credential data', async () => {
    const { administrator } = fixture(on);
    house.configService.getHouseholdDevices = id => id === 'home' ? { devices: {
      'screen-a': { fleet: true, label: 'Screen A', secret: 'private-value' },
      handset: { type: 'phone', fleet: true, label: 'Private handset' },
    } } : {};
    const store = house.dataService.household;
    const policy = store.readStrict('auth/access', 'home');
    policy.changes[0].subjects = [{ kind: 'device', id: 'screen-a', credentialId: 'private-key' },
      { kind: 'device', id: 'handset' }, { kind: 'account', id: 'outside-account' }];
    store.writeAtomic('auth/access', policy, 'home');
    const { body } = await administrator.get('/history?kind=screen&id=screen-a');
    expect(body.history).toHaveLength(1);
    expect(body.history[0].entities).toContainEqual({ kind: 'screen', id: 'screen-a', label: 'Screen A' });
    expect(body.history[0].sentence).toContain('Screen A (screen-a)');
    expect(JSON.stringify(body)).not.toMatch(/handset|private-|outside-account|credentialId/);
    expect((await administrator.get('/history?kind=screen&id=handset')).body.history).toEqual([]);
  });

  it('a role given to a person changes what the judge decides for them, without a restart', async () => {
    const { administrator, judge, state } = fixture(on);
    const person = { ...judge.identityFor({ user: { sub: 'adult-b' } }), surface: 'browser' };
    const decide = async () => (await judge.accessService.authorize({ ...person, membership: judge.directory.member('home', 'adult-b') },
      'calendar.read', { type: 'router', id: 'calendar', householdId: 'home' })).effect;
    expect(await decide()).toBe('deny');
    await publish(administrator, helper, 1);
    const preview = await publish(administrator, giveHelper, 2);
    expect(preview.changes).toEqual([expect.objectContaining({ subject: { kind: 'person', id: 'adult-b' }, action: 'calendar.read',
      before: expect.objectContaining({ effect: 'deny' }), after: expect.objectContaining({ effect: 'allow' }) })]);
    // The judge keeps a policy for five seconds.
    state.now += 6000;
    expect(await decide()).toBe('allow');
    // Taking the role away again brings the refusal back.
    await publish(administrator, { householdId: 'home', kind: 'revoke', assignmentId: 'adult-b.helper' }, 3);
    state.now += 6000;
    expect(await decide()).toBe('deny');
    // And the history restores the revision that gave it.
    await publish(administrator, { householdId: 'home', kind: 'restore', sourceRevision: 3 }, 4);
    state.now += 6000;
    expect(await decide()).toBe('allow');
  });

  it('a role that names a shared room\'s permission opens that room\'s door for the person given it', async () => {
    const { administrator, judge, state } = fixture(on);
    const identity = () => ({ ...judge.identityFor({ user: { sub: 'adult-b' } }), membership: judge.directory.member('home', 'adult-b') });
    const room = express().use((req, _res, next) => { Object.assign(req, { authIdentity: identity(), householdId: 'home' }); next(); },
      roomAccess({ sharedScreen: sharedScreenPolicy, installationHousehold: 'home', scopedAuth: judge }), (_req, res) => res.sendStatus(204));
    await request(room).get('/camera').expect(403);
    // The warning judge asks the same at the door as enforcement does. The route's own rule is passed here.
    const verdict = createJudge({ runtime: judge, appRoutes: { admin: ['admin/*'] },
      rules: { ruleFor: () => ({ action: 'camera.read', isRoom: true, policy: { callerKinds: ['account'] } }), authorize: (_rule, _req, _res, next) => next() } });
    const asked = () => verdict({ layer: {}, row: { operation: 'GET /api/v1/camera' }, params: {},
      req: { method: 'GET', originalUrl: '/api/v1/camera', path: '/camera', headers: {}, get: () => undefined, user: { sub: 'adult-b' } } });
    expect(await asked()).toMatchObject({ effect: 'refuse', reason: 'not_permitted', memberId: 'adult-b' });
    await publish(administrator, { householdId: 'home', kind: 'saveRole', role: { id: 'watcher', name: 'Watcher', direct: ['camera.read'], parents: [] } }, 1);
    await publish(administrator, { householdId: 'home', kind: 'assign',
      assignment: { id: 'adult-b.watcher', roleId: 'watcher', subject: { kind: 'person', id: 'adult-b' }, resource: null } }, 2);
    state.now += 6000;
    await request(room).get('/camera').expect(204);
    expect(await asked()).toMatchObject({ effect: 'allow' });
    // The role names reading, and nothing more.
    await request(room).post('/camera/sample/move').set({ Host: 'home.example', 'X-Forwarded-Proto': 'https', Origin: 'https://home.example' }).expect(403);
  });

  it('a role that holds a pattern covers everything beneath it for the person given it, and the judge stops warning', async () => {
    const { administrator, judge, state, saved } = fixture(on);
    const identity = () => ({ ...judge.identityFor({ user: { sub: 'adult-b' } }), surface: 'browser', membership: judge.directory.member('home', 'adult-b') });
    const decide = async (action, type = 'router', id = action.split('.')[0]) => (await judge.accessService.authorize(identity(), action, { type, id, householdId: 'home' })).effect;
    const verdict = createJudge({ runtime: judge, appRoutes: { admin: ['admin/*'] },
      rules: { ruleFor: () => ({ action: 'camera.read', isRoom: true, policy: { callerKinds: ['account'] } }), authorize: (_rule, _req, _res, next) => next() } });
    const asked = () => verdict({ layer: {}, row: { operation: 'GET /api/v1/camera' }, params: {},
      req: { method: 'GET', originalUrl: '/api/v1/camera', path: '/camera', headers: {}, get: () => undefined, user: { sub: 'adult-b' } } });
    expect(await asked()).toMatchObject({ effect: 'refuse', reason: 'not_permitted', memberId: 'adult-b' });
    expect([await decide('camera.read'), await decide('school.read'), await decide('school.write')]).toEqual(['deny', 'deny', 'deny']);

    const role = { id: 'teacher', name: 'Teacher', direct: [], parents: [], patterns: ['school.*', 'camera.*'] };
    const preview = await publish(administrator, { householdId: 'home', kind: 'saveRole', role }, 1);
    const [change] = preview.diff.roleChanges;
    // The review says what each pattern covers today, by service, and that it covers what comes later.
    expect(change.addedPatterns.map(row => row.pattern)).toEqual(['school.*', 'camera.*']);
    expect(change.addedPatterns[0]).toMatchObject({ label: 'school.*', future: true, covers: { services: [{ serviceId: 'school', count: change.addedPatterns[0].covers.total }] } });
    expect(change.addedPatterns[0].covers.total).toBeGreaterThanOrEqual(3);
    expect(change.addedPatterns[0].covers.sensitive).toBeGreaterThan(0);
    // A blanket is a blanket: it hands over what only administrators could do in school, and the review says how much.
    expect(change.addedPatterns[0].covers.administratorLevel).toBe(2);
    expect(change.addedPatterns[0].text).toMatch(/^Adds school\.\*: covers \d+ permissions today \(school \d+\), including 2 things only administrators can do today; \d+ of them sensitive\. It will also cover every permission added under school later\.$/);
    expect(change.added).toEqual(expect.arrayContaining(['school.teacher.read', 'school.teacher.write']));
    expect(change.added).toEqual(expect.arrayContaining(['school.read', 'school.write', 'camera.read']));
    // Stored as the few patterns, never as the list they expand to.
    expect(saved().roles).toEqual([role]);
    await publish(administrator, { householdId: 'home', kind: 'assign',
      assignment: { id: 'adult-b.teacher', roleId: 'teacher', subject: { kind: 'person', id: 'adult-b' }, resource: null } }, 2);
    state.now += 6000;
    expect(await asked()).toMatchObject({ effect: 'allow' });
    expect([await decide('camera.read'), await decide('school.read'), await decide('school.write')]).toEqual(['allow', 'allow', 'allow']);
    // The teacher routes' own permissions are the role's now, and the judge says so for a route that needs one.
    expect([await decide('school.teacher.read'), await decide('school.teacher.write')]).toEqual(['allow', 'allow']);
    const teaching = createJudge({ runtime: judge, appRoutes: { admin: ['admin/*'] },
      rules: { ruleFor: () => ({ action: 'school.teacher.write', policy: { callerKinds: ['account'] } }), authorize: (_rule, _req, _res, next) => next() } });
    const taught = sub => teaching({ layer: {}, row: { operation: 'POST /api/v1/school/teacher/sample' }, params: {},
      req: { method: 'POST', originalUrl: '/api/v1/school/teacher/sample', path: '/school/teacher/sample', headers: {}, get: () => undefined, user: { sub } } });
    expect(await taught('adult-b')).toMatchObject({ effect: 'allow' });
    // It makes nobody an administrator. Outside the two paths every administrator-level permission is still refused,
    // and so are entering Admin, reading or changing the policy, and another service.
    const outside = judge.catalog.permissions().filter(row => row.scope === 'household' && (row.authority || row.id.startsWith('admin.'))
      && !['school', 'camera'].includes(row.serviceId));
    expect(outside.length).toBeGreaterThan(50);
    for (const row of outside) expect([row.id, await decide(row.id, row.resourceType, 'sample')]).toEqual([row.id, 'deny']);
    expect([await decide('admin.enter', 'app', 'admin'), await decide('access.policy.read'), await decide('access.policy.write'), await decide('calendar.read')])
      .toEqual(['deny', 'deny', 'deny', 'deny']);
    expect(judge.directory.member('home', 'adult-b').roles).not.toContain('admin');
    // A child given the same role by a hand-edited policy gets none of the administrator-level part.
    const edited = saved();
    judge.savedPolicies.activate('home', edited.revision, { ...edited, assignments: [...edited.assignments,
      { id: 'child-c.teacher', roleId: 'teacher', subject: { kind: 'person', id: 'child-c' }, resource: null }] });
    state.now += 6000;
    const child = { ...judge.identityFor({ user: { sub: 'child-c' } }), surface: 'browser', membership: judge.directory.member('home', 'child-c') };
    expect((await judge.accessService.authorize(child, 'school.teacher.write', { type: 'router', id: 'school', householdId: 'home' })).effect).toBe('deny');
    // A personal deny still beats the pattern.
    const denied = saved();
    judge.savedPolicies.activate('home', denied.revision, { ...denied, grants: [...denied.grants,
      { id: 'no-camera', action: 'camera.read', effect: 'deny', mandatory: false, scope: 'household', grantee: { kind: 'person', id: 'adult-b' } }] });
    state.now += 6000;
    expect([await decide('camera.read'), await decide('school.read')]).toEqual(['deny', 'allow']);
    expect(await asked()).toMatchObject({ effect: 'refuse' });
  });

  it('nobody hands on a role whose pattern covers something they are denied themselves', async () => {
    const { administrator, judge, saved } = fixture(on);
    await publish(administrator, teacher, 1);
    const give = { householdId: 'home', kind: 'assign', assignment: { id: 'adult-b.teacher', roleId: 'teacher', subject: { kind: 'person', id: 'adult-b' }, resource: null } };
    const current = saved();
    judge.savedPolicies.activate('home', current.revision, { ...current, grants: [...current.grants,
      { id: 'no-teaching', action: 'school.teacher.write', effect: 'deny', mandatory: false, scope: 'household', grantee: { kind: 'person', id: 'adult-a' } }] });
    expect((await administrator.post('/preview', { revision: 3, candidate: give })).status).toBe(403);
    // Without the denial the review lists what the person gains, the administrator-level permissions among them.
    judge.savedPolicies.activate('home', 3, current);
    const preview = await administrator.post('/preview', { revision: 4, candidate: give });
    expect(preview.status).toBe(200);
    expect(preview.body.changes.map(row => row.action)).toEqual(expect.arrayContaining(['school.read', 'school.teacher.read', 'school.teacher.write']));
  });

  it('only the owner gives *, and nobody a pattern to a role they hold themselves', async () => {
    const { administrator, saved, judge } = fixture(on);
    // The owner may: `*` on a role a household makes is everything a role can hold, and no more.
    const preview = await publish(administrator, everything, 1);
    const [{ addedPatterns: [all], added }] = preview.diff.roleChanges;
    expect(all).toMatchObject({ pattern: '*', label: '*', future: true });
    expect(all.text).toMatch(/It will also cover every permission a role can hold that is added later\.$/);
    for (const id of added) {
      expect(id.startsWith('admin.') || id.startsWith('access.policy.') || id.startsWith('harness.') || id.startsWith('installation.') || id === 'explorer.assume', id).toBe(false);
      expect(judge.catalog.action(id).authority === 'owner', id).toBe(false);
    }
    expect(saved().roles[0].patterns).toEqual(['*']);
    for (const candidate of [
      { householdId: 'home', kind: 'assign', assignment: { id: 'self.everything', roleId: 'everything', subject: { kind: 'person', id: 'adult-a' }, resource: null } },
      { householdId: 'home', kind: 'saveRole', role: { id: 'loop', name: 'Loop', direct: [], parents: ['loop'], patterns: ['school.*'] } },
      { householdId: 'home', kind: 'saveRole', role: { id: 'opusDei', name: 'All', direct: [], parents: [], patterns: ['*'] } },
      { householdId: 'home', kind: 'saveRole', role: { id: 'member', name: 'Member', direct: [], parents: [], patterns: ['*'] } },
      { householdId: 'other', kind: 'saveRole', role: everything.role },
    ]) expect([candidate, (await administrator.post('/preview', { revision: 2, candidate })).status]).toEqual([candidate, 403]);
    expect(saved().revision).toBe(2);
  });

  it('a personal allow and deny go through the same preview and publish, and reach the judge', async () => {
    const { administrator, saved, judge, state } = fixture(on);
    // What the judge decided, and the revision it decided by.
    const decide = async () => {
      const { effect, policyRevision } = await judge.accessService.authorize({ ...judge.identityFor({ user: { sub: 'adult-b' } }), surface: 'browser' },
        'finance.enter', { type: 'app', id: 'finance', householdId: 'home' });
      return { effect, policyRevision };
    };
    // What the editor shows for the same person, and the one receipt that revision was published with.
    const shown = async revision => {
      const { body } = await administrator.get('');
      const published = saved().changes.filter(change => change.newRevision === revision);
      expect(published).toEqual([expect.objectContaining({ oldRevision: revision - 1, receipt: expect.stringMatching(/./) })]);
      expect(new Set(saved().changes.map(change => change.receipt)).size).toBe(saved().changes.length);
      const { effect, access } = body.permissions.find(entry => entry.personId === 'adult-b' && entry.action === 'finance.enter');
      return { revision: body.revision, effect, access };
    };
    const row = (await administrator.get('')).body.permissions.find(entry => entry.personId === 'adult-b' && entry.action === 'finance.enter');
    expect(row).toMatchObject({ access: 'denied', editable: true, exceptions: [] });
    expect(await decide()).toEqual({ effect: 'deny', policyRevision: 1 });
    const preview = await publish(administrator, { householdId: 'home', personId: 'adult-b', action: 'finance.enter', effect: 'allow' }, 1);
    expect(preview.diff).toMatchObject({ personId: 'adult-b', action: 'finance.enter', effect: 'allow',
      before: { effect: 'deny' }, after: { effect: 'allow' } });
    expect(saved().grants.filter(grant => grant.grantee.kind === 'person')).toEqual([
      expect.objectContaining({ action: 'finance.enter', effect: 'allow', grantee: { kind: 'person', id: 'adult-b' } })]);
    // Allowed, on the condition that the person is signed in, as the judge's caller below is.
    expect(await shown(2)).toEqual({ revision: 2, effect: 'allow', access: 'conditional' });
    state.now += 6000;
    expect(await decide()).toEqual({ effect: 'allow', policyRevision: 2 });
    await publish(administrator, { householdId: 'home', personId: 'adult-b', action: 'finance.enter', effect: 'deny' }, 2);
    expect(await shown(3)).toEqual({ revision: 3, effect: 'deny', access: 'denied' });
    state.now += 6000;
    expect(await decide()).toEqual({ effect: 'deny', policyRevision: 3 });
    // A warning is stamped with the revision the judge reads.
    expect(judge.policies.read('home').revision).toBe(3);
    await publish(administrator, { householdId: 'home', personId: 'adult-b', action: 'finance.enter', effect: 'inherit' }, 3);
    expect(saved().grants.filter(grant => grant.grantee.kind === 'person')).toEqual([]);
    // A permission with no personal exception of its own is refused, not saved.
    expect((await administrator.post('/preview', { revision: 4, candidate: { householdId: 'home', personId: 'adult-b', action: 'admin.enter', effect: 'allow' } })).status).toBe(403);
  });

  it('a whole-service selection and content limits on a custom role are previewed and published, and a wrong one is refused', async () => {
    const { administrator, member, saved } = fixture(on);
    const role = { id: 'helper', name: 'Helper', direct: [], parents: [],
      selectors: [{ serviceId: 'calendar', effects: ['read'], includeFuture: true }], content: { maxRating: 'PG', blockLabels: ['private'] } };
    const candidate = { householdId: 'home', kind: 'saveRole', role };
    expect((await member.post('/preview', { revision: 1, candidate })).status).toBe(403);
    const preview = await publish(administrator, candidate, 1);
    const [change] = preview.diff.roleChanges;
    // A selection of the older kind is read as the pattern with the same coverage, and written as one.
    const pattern = { pattern: 'calendar.*', effects: ['read'], ordinary: true };
    const { selectors: _selectors, ...stored } = { ...role, patterns: [pattern] };
    expect(change).toMatchObject({ roleId: 'helper', before: null, after: { content: role.content },
      addedFuture: [{ path: ['helper'], ...pattern, actions: [] }], removedFuture: [],
      addedPatterns: [{ ...pattern, label: 'calendar.* (read; ordinary only)', covers: { total: 0, sensitive: 0, services: [] }, future: true,
        text: 'Adds calendar.* (read; ordinary only): covers nothing today. It will also cover eligible permissions added later under calendar if every effect is read. Ordinary permissions only. Sensitive permissions are excluded.' }] });
    expect(saved().roles).toEqual([stored]);
    const removal = await administrator.post('/preview', { revision: 2, candidate: { ...candidate, role: { ...stored, patterns: [] } } });
    expect(removal.status).toBe(200);
    expect(removal.body.diff.roleChanges[0]).toMatchObject({
      removedFuture: [{ path: ['helper'], ...pattern, actions: [] }],
      removedPatterns: [{ ...pattern, label: 'calendar.* (read; ordinary only)', covers: { total: 0, sensitive: 0, services: [] }, future: true,
        text: 'Removes calendar.* (read; ordinary only): the pattern covers nothing today. It would also have covered eligible permissions added later under calendar if every effect was read. Ordinary permissions only. Sensitive permissions are excluded.' }],
    });
    // The policy read gives the editors the stored definition and the limits in force.
    expect((await administrator.get('')).body.roles.find(row => row.id === 'helper')).toMatchObject({
      canChange: true, content: role.content, definition: stored, future: [{ path: ['helper'], ...pattern }] });
    for (const wrong of [
      { ...role, content: { maxRating: 'X' } }, { ...role, content: {} }, { ...role, content: { unrestricted: true, maxRating: 'G' } },
      { ...role, selectors: [{ serviceId: 'no-such-service', effects: ['read'], includeFuture: true }] },
      { ...role, selectors: [{ serviceId: 'calendar', effects: ['delete'], includeFuture: true }] },
      { ...role, selectors: [{ serviceId: 'calendar', effects: [], includeFuture: true }] },
      { ...role, patterns: ['no-such-service.*'] }, { ...role, patterns: ['*.read'] }, { ...role, patterns: ['admin.*'] },
      { ...role, patterns: ['calendar.*', 'calendar.*'] }, { ...role, patterns: [{ pattern: 'calendar.*', effects: ['inject'] }] },
      { ...role, patterns: ['admin.enter'] }, { ...role, patterns: ['GET /api/v1/calendar'] }, { ...role, id: 'oculusDei', patterns: ['*'] },
    ]) {
      const refused = await administrator.post('/preview', { revision: 2, candidate: { ...candidate, role: wrong } });
      expect([refused.status, refused.body]).toEqual([403, { status: 403 }]);
    }
    expect(saved().revision).toBe(2);
  });

  it('the owner cannot take their own way in away, or give themselves a role', async () => {
    const { administrator, saved } = fixture(on);
    await publish(administrator, helper, 1);
    for (const candidate of [
      { householdId: 'home', personId: 'adult-a', action: 'admin.enter', effect: 'deny' },
      { householdId: 'home', personId: 'adult-a', action: 'finance.enter', effect: 'deny' },
      { householdId: 'home', kind: 'assign', assignment: { id: 'self.helper', roleId: 'helper', subject: { kind: 'person', id: 'adult-a' }, resource: null } },
      { householdId: 'home', kind: 'saveRole', role: { id: 'owner', name: 'Owner', direct: [], parents: [] } },
    ]) expect([candidate, (await administrator.post('/preview', { revision: 2, candidate })).status]).toEqual([candidate, 403]);
    expect(saved().revision).toBe(2);
    expect((await administrator.get('')).body.membershipSources.find(row => row.personId === 'adult-a').roles).toContain('owner');
  });

  it('a policy that cannot be read answers 503 there, and the rest of Admin keeps working', async () => {
    const { administrator, client } = fixture(on);
    house.dataService.household.writeAtomic('auth/access', { schema: 'not-a-policy' }, 'home');
    for (const [verb, path, body] of [...reads.slice(0, 1), ...writes]) {
      expect([path, (await administrator[verb](path, body)).status]).toEqual([path, 503]);
    }
    const other = await client.get('/admin/features').set('Cookie', administrator.get('').get('Cookie'));
    expect([other.status, other.body]).toEqual([200, { working: true }]);
  });

  it('before a policy is saved, shows the proposal and publishes nothing', async () => {
    const { administrator } = fixture(on, { seeded: false });
    expect((await administrator.get('')).body).toMatchObject({ revision: 1, mode: 'warn', policySaved: false, history: [] });
    const preview = await administrator.post('/preview', { revision: 1, candidate: helper });
    expect(preview.status).toBe(200);
    expect((await administrator.post('/activate', { revision: 1, digest: preview.body.digest })).status).toBe(409);
    expect(house.policyFile()).toBeNull();
  });
});

describe.each([
  ['the switch on', { enabled: true, warn: false }],
  ['the switch off', { enabled: false, warn: false }],
  ['no switch saved', null],
])('the policy routes in off, with %s', (_name, record) => {
  it('show an administrator the policy warn would save, and change nothing', async () => {
    const { administrator } = fixture(record);
    const shown = await administrator.get('');
    expect(shown.status).toBe(200);
    expect(shown.body).toMatchObject({ revision: 1, canChange: false, mode: 'off', policySaved: false, catalogAvailable: true, roleActions: [], assignmentSubjects: [] });
    expect(shown.body.roles.every(role => role.canChange === false)).toBe(true);
    expect(shown.body.permissions.every(row => row.editable === false)).toBe(true);
    for (const [verb, path, body] of writes) {
      const refused = await administrator[verb](path, body);
      expect([path, refused.status, refused.body]).toEqual([path, 409, { code: 'read_only_in_off' }]);
    }
    for (const [verb, path, body] of reads.slice(1, 4)) expect([path, (await administrator[verb](path, body)).status]).toEqual([path, 200]);
    expect(house.policyFile()).toBeNull();
    expect(house.rosterFile()).toBeNull();
  });

  it('refuse a member who is not an administrator, and anybody not signed in, on every route', async () => {
    const { member, nobody } = fixture(record);
    for (const [verb, path, body] of [...reads, ...writes]) {
      expect([verb, path, (await member[verb](path, body)).status]).toEqual([verb, path, 403]);
      expect([verb, path, (await nobody[verb](path, body)).status]).toEqual([verb, path, 401]);
    }
    expect(house.policyFile()).toBeNull();
  });
});

describe.each([['warn', { enabled: false, warn: true }], ['off', { enabled: false, warn: false }], ['off with no switch', null]])(
  'the house network on its own, in %s', (_name, record) => {
    it('opens none of the policy routes, even where it opens the rest of Admin', async () => {
      const { nobody, client } = fixture(record, { networkRoles: ['sysadmin'] });
      await client.get('/admin/features').expect(200);
      for (const [verb, path, body] of [...reads, ...writes]) {
        expect([verb, path, (await nobody[verb](path, body)).status]).toEqual([verb, path, 401]);
      }
    });
  });

it('publishes before the route survey has arrived', async () => {
  const { administrator, saved } = fixture({ enabled: true, warn: true }, { surveyed: false });
  await publish(administrator, helper, 1);
  expect(saved().revision).toBe(2);
});

it('a policy saved in warn is kept and shown read-only after the mode goes back to off', async () => {
  const { administrator, saved } = fixture({ enabled: true, warn: true });
  await publish(administrator, helper, 1);
  house.setSwitch({ enabled: true, warn: false });
  expect((await administrator.get('')).body).toMatchObject({ revision: 2, mode: 'off', policySaved: true, canChange: false });
  expect((await administrator.post('/preview', { revision: 2, candidate: giveHelper })).body).toEqual({ code: 'read_only_in_off' });
  expect(saved().revision).toBe(2);
  expect(house.switchFile()).toBe('enabled: true\nwarn: false\n');
});

it('lists each person\'s own exceptions and choices from the saved policy, and a saved change at once', async () => {
  const { administrator, judge, saved } = fixture({ enabled: true, warn: true });
  const own = (id, action, person, effect) => ({ id, action, effect, scope: 'household', grantee: { kind: 'person', id: person }, mandatory: false });
  const listed = body => body.permissions.map(({ personId, action, exceptions }) => ({ personId, action, exceptions }));
  // Worked out the plain way: every row against every grant.
  const expected = body => {
    const { grants } = saved();
    return body.permissions.map(({ personId, action }) => ({ personId, action, exceptions: grants
      .filter(row => row.action === action && row.grantee.kind === 'person' && row.grantee.id === personId).map(({ id, effect }) => ({ id, effect })) }));
  };
  const before = (await administrator.get('')).body;
  expect(listed(before)).toEqual(expected(before));
  judge.savedPolicies.activate('home', 1, { ...saved(), grants: [...saved().grants, own('one', 'finance.enter', 'adult-b', 'allow'),
    own('two', 'finance.enter', 'adult-b', 'deny'), own('three', 'finance.enter', 'child-c', 'deny'), own('four', 'calendar.read', 'adult-a', 'deny')] },
    { receipt: 'receipt-a', at: 1, realActor: 'system', effectiveActor: 'system', subjects: [], actions: [], scopes: [] });
  const after = (await administrator.get('')).body;
  expect(after.revision).toBe(2);
  expect(listed(after)).toEqual(expected(after));
  expect(after.permissions.find(row => row.action === 'finance.enter' && row.personId === 'adult-b').exceptions)
    .toEqual([{ id: 'one', effect: 'allow' }, { id: 'two', effect: 'deny' }]);
  expect(after.permissions.find(row => row.action === 'calendar.read' && row.personId === 'adult-a')).toMatchObject({ access: 'denied' });
  const choices = after.effectiveSubjects.find(row => row.id === 'adult-b').actions.map(row => row.id);
  expect(new Set(choices).size).toBe(choices.length);
  expect(choices).toContain('calendar.read');
});
