// @vitest-environment node
import { readFileSync, writeFileSync } from 'node:fs';
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { YamlAdminConfigStore } from '#adapters/persistence/yaml/YamlAdminConfigStore.mjs';
import { HouseholdAdminService } from '#apps/admin/HouseholdAdminService.mjs';
import { createLiveBrowserPolicy } from '#composition/access/liveBrowserPolicy.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { accessModelAuthority } from '#composition/access/accessModelSources.mjs';
import { createAccessModeRuntime } from '#composition/access/accessModeRuntime.mjs';
import { createJudgeRuntime } from '#composition/access/accessWarningMode.mjs';
import { createHouseholdMembershipRoutes } from '#composition/access/householdMembership.mjs';
import { createMemberAccess } from '#composition/memberAccess.mjs';
import { createPolicySeeder } from '#composition/access/seedPolicy.mjs';
import { createUnscopedPolicyAdministration } from '#composition/access/unscopedPolicyAdministration.mjs';
import { createAdminRecheck } from '#composition/starterLibrary.mjs';
import { liveBrowserAccess } from '#api/middleware/liveBrowserAccess.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { tokenResolver } from '#api/middleware/tokenResolver.mjs';
import { withRequestContext } from '#system/http/middleware/requestContext.mjs';
import { signToken } from '#system/auth/jwt.mjs';
import { unscopedHousehold } from './_unscopedHousehold.mjs';

// A house as one runs today, with no scoped sign-in: the roles that decide are
// on the profiles, and the head of the household is in the household file.
const year = new Date().getUTCFullYear();
const people = {
  'adult-a': { household_id: 'home', birthyear: 1980, type: 'owner', roles: ['sysadmin'] },
  'adult-b': { household_id: 'home', birthyear: 1982, type: 'family_member', roles: ['parent', 'member'] },
  'adult-d': { household_id: 'home', birthyear: 1985, type: 'family_member', roles: ['admin'] },
  'adult-e': { household_id: 'home', birthyear: 1990, type: 'family_member', roles: [] },
  'child-c': { household_id: 'home', birthyear: year - 9, type: 'family_member', roles: ['member'] },
};
const roles = { sysadmin: { apps: ['*'] }, admin: { apps: ['admin', 'finance'] }, parent: { apps: ['finance'] }, member: { apps: ['fitness'] } };
const actions = ['admin.enter', 'finance.enter', 'access.sessions.manage', 'access.invite.manage'];
const OFF = { enabled: true, warn: false };
const WARN = { enabled: true, warn: true };
const modes = [['off', OFF], ['warn', WARN]];

let house;
afterEach(() => { house?.remove(); house = null; });

function fixture(record) {
  house = unscopedHousehold(record, people);
  const { configService, dataService } = house;
  const state = { sessions: Object.keys(people).map(id => ({ id: 'session-' + id, username: id })) };
  const sessionStore = {
    list: () => state.sessions, isActive: id => state.sessions.some(row => row.id === id), touch() {},
    revoke: id => { state.sessions = state.sessions.filter(row => row.id !== id); },
  };
  const profileOf = id => dataService.user.readStrictEntry('profile', id).value ?? null;
  const jwtConfig = { issuer: 'dayside-station', algorithm: 'HS256' };
  const appRoutes = { admin: ['admin/*'] };
  const judge = createJudgeRuntime({ configService, dataService, clock: Date.now });
  judge.declarePermissions();
  if (record.warn) createPolicySeeder({ dataService, clock: Date.now })(judge);
  const mode = createAccessModeRuntime({ dataService, ids: ['home'], iam: undefined, rollout: null });
  const authorize = accessModelAuthority({ householdId: 'home', checkAuthority: createAdminRecheck({
    accounts: { getAccount: async id => profileOf(id) }, sessions: sessionStore, roles }) });
  const live = createLiveBrowserPolicy({ dataService, configService, sessionStore, clock: Date.now });
  const configStore = new YamlAdminConfigStore({ dataRoot: house.root });
  const logger = { error: vi.fn() };
  const membership = createHouseholdMembershipRoutes({
    logger,
    configStore, configService, dataService, householdId: 'home', authorize,
    ...createMemberAccess({ accounts: { removeCredentials() {} }, sessions: sessionStore }),
  });
  const policy = createUnscopedPolicyAdministration({ configService, dataService, clock: Date.now, readMode: mode.read,
    sessionLive: sessionStore.isActive, authorize });
  policy.setAdvise(() => ({ routes: new Map(), rules: {} }));
  const app = express().use(express.json(), withRequestContext((req, _res, next) => { req.householdId = 'home'; req.roles = []; next(); }));
  app.use(tokenResolver({ jwtSecret: 'fixture', jwtConfig, sessionStore }));
  app.use(liveBrowserAccess({ policy: live, appRoutes }));
  app.use(permissionGate({ roles, appRoutes }));
  const admin = express.Router();
  membership.mount(admin, { path: '/access/membership' });
  policy.mount(admin, { path: '/access' });
  app.use('/admin', admin);
  const client = request(app);
  // A sign-in made now: the token carries the roles the profile has at this moment.
  const as = sub => {
    if (!state.sessions.some(row => row.username === sub)) state.sessions.push({ id: 'session-' + sub, username: sub });
    const cookie = 'dayside_session=' + signToken({ sub, hid: 'home', sid: 'session-' + sub, roles: profileOf(sub)?.roles ?? [] }, 'fixture', { ...jwtConfig, expiresIn: '1h' });
    return {
      get: path => client.get('/admin/access' + path).set('Cookie', cookie),
      post: (path, body) => client.post('/admin/access' + path).set('Cookie', cookie).send(body),
    };
  };
  const nobody = { get: path => client.get('/admin/access' + path), post: (path, body) => client.post('/admin/access' + path).send(body) };
  async function verdicts() {
    const found = {};
    for (const id of Object.keys(people)) for (const action of actions) {
      found[id + ' ' + action] = await live.run({ action, householdId: 'home',
        user: { sub: id, sid: 'session-' + id, hid: 'home', expiresAt: Date.now() + 3_600_000 } }, () => 'allowed')
        .catch(error => 'refused: ' + (error.code ?? error.message));
    }
    return found;
  }
  /** Everybody signed in again, as people do after being signed out. */
  const signInAll = () => { state.sessions = Object.keys(people).map(id => ({ id: 'session-' + id, username: id })); };
  async function change(who, wanted, confirm) {
    const preview = await who.post('/membership/preview', { change: wanted });
    if (preview.status !== 200) return preview;
    return who.post('/membership/activate', { digest: preview.body.digest, ...(confirm ? { confirm } : {}) });
  }
  const files = () => Object.fromEntries([['household', dataService.household.readStrictEntry('household', 'home').value],
    ...Object.keys(people).map(id => [id, profileOf(id)])]);
  return { as, nobody, logger, verdicts, signInAll, change, files, state, profileOf, configStore, configService, dataService };
}

const activation = loadContractManifests(['__capabilities/iam'])[0].operations.find(row => row.operationId === 'iam.membership.activate');
function checkActivation(response) {
  const schema = activation.http.responses[response.status].content['application/json'].schema;
  expect(validateApiPayload(schema, response.body, {})).toEqual([]);
}

const moved = (before, after) => [...new Set(Object.keys(before).filter(key => before[key] !== after[key]).map(key => key.split(' ')[0]))].sort();

describe.each(modes)('membership routes in %s', (mode, record) => {
  it('refuse everybody who is not an administrator, on every route, and change nothing', async () => {
    const { as, nobody, files } = fixture(record);
    const before = files();
    const calls = [['get', '/membership'], ['post', '/membership/preview', { change: { kind: 'handover', personId: 'adult-b' } }],
      ['post', '/membership/activate', { digest: 'none', confirm: 'adult-b' }]];
    for (const [method, path, body] of calls) {
      expect((await nobody[method](path, body)).status).toBe(401);
      for (const who of ['adult-b', 'adult-e', 'child-c']) expect([who, (await as(who)[method](path, body)).status]).toEqual([who, 403]);
    }
    expect(files()).toEqual(before);
  });

  it('show an administrator who is not the owner the member list, and refuse every change they ask for', async () => {
    const { as, change, files } = fixture(record);
    const before = files();
    const admin = as('adult-d');
    const read = await admin.get('/membership');
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ ownerId: 'adult-a', you: 'adult-d', canChange: false });
    for (const wanted of [{ kind: 'role', personId: 'adult-b', role: 'admin' }, { kind: 'role', personId: 'adult-d', role: 'admin' },
      { kind: 'role', personId: 'adult-a', role: 'member' }, { kind: 'handover', personId: 'adult-d' }]) {
      const refused = await change(admin, wanted, wanted.personId);
      expect([refused.status, refused.body]).toEqual([403, { code: 'owner_only' }]);
    }
    // Nor with a digest the owner was given.
    const preview = await as('adult-a').post('/membership/preview', { change: { kind: 'handover', personId: 'adult-d' } });
    expect((await admin.post('/membership/activate', { digest: preview.body.digest, confirm: 'adult-d' })).status).toBe(409);
    expect(files()).toEqual(before);
  });

  it('let the owner make an administrator and a member, for that person only', async () => {
    const { as, change, verdicts, signInAll, files } = fixture(record);
    const before = await verdicts();
    const made = await change(as('adult-a'), { kind: 'role', personId: 'adult-b', role: 'admin' });
    expect([made.status, made.body.done]).toEqual([200, true]);
    // Signed out until they sign in again: a session carries the roles it was made with.
    expect((await verdicts())['adult-b finance.enter']).toMatch(/^refused/);
    signInAll();
    const after = await verdicts();
    expect(moved(before, after)).toEqual(['adult-b']);
    expect(after).toMatchObject({ 'adult-b admin.enter': 'allowed', 'adult-b access.sessions.manage': before['adult-d access.sessions.manage'] });
    expect((await as('adult-b').get('/membership')).body).toMatchObject({ canChange: false });

    const unmade = await change(as('adult-a'), { kind: 'role', personId: 'adult-d', role: 'member' });
    expect(unmade.status).toBe(200);
    signInAll();
    const last = await verdicts();
    expect(moved(after, last)).toEqual(['adult-d']);
    expect(last['adult-d admin.enter']).toBe('refused: forbidden');
    expect((await as('adult-d').get('/membership')).status).toBe(403);
    expect(files().household.head).toBe('adult-a');
  });

  it('have the warning judge take up a change of place within seconds, so nobody is warned about by the place they just left', async () => {
    const { as, change, configService, dataService } = fixture(record);
    let now = Date.now();
    const judge = createJudgeRuntime({ configService, dataService, clock: () => now });
    const rolesOf = id => judge.directory.member('home', id)?.roles ?? [];
    expect(rolesOf('adult-b')).not.toContain('admin');
    const made = await change(as('adult-a'), { kind: 'role', personId: 'adult-b', role: 'admin' });
    expect(made.status).toBe(200);
    now += 6000;
    expect(rolesOf('adult-b')).toContain('admin');
    expect((await change(as('adult-a'), { kind: 'role', personId: 'adult-b', role: 'member' })).status).toBe(200);
    now += 6000;
    expect(rolesOf('adult-b')).not.toContain('admin');
  });

  it(`refuse a child, a person with no password, the owner’s own role, and a handover that is not confirmed (${mode})`, async () => {
    const { as, change, files, dataService } = fixture(record);
    const owner = as('adult-a');
    const before = files();
    expect((await change(owner, { kind: 'role', personId: 'child-c', role: 'admin' })).body).toEqual({ code: 'not_adult' });
    expect((await change(owner, { kind: 'handover', personId: 'child-c' }, 'child-c')).body).toEqual({ code: 'not_adult' });
    expect((await change(owner, { kind: 'role', personId: 'adult-a', role: 'member' })).body).toEqual({ code: 'owner_needs_handover' });
    dataService.user.writeAtomic('account/login', { invite_token: 'unused' }, 'adult-e');
    expect((await change(owner, { kind: 'handover', personId: 'adult-e' }, 'adult-e')).body).toEqual({ code: 'no_sign_in' });
    const unconfirmed = await change(owner, { kind: 'handover', personId: 'adult-b' });
    expect([unconfirmed.status, unconfirmed.body]).toEqual([400, { code: 'confirm_required' }]);
    expect(files()).toEqual({ ...before });
  });

  it('let the owner hand over: the successor decides from then on, the former owner stays an administrator, and the history says so', async () => {
    const { as, change, verdicts, signInAll, files, configService, dataService } = fixture(record);
    const before = await verdicts();
    const done = await change(as('adult-a'), { kind: 'handover', personId: 'adult-e' }, 'adult-e');
    expect([done.status, done.body.done]).toEqual([200, true]);
    expect(files()).toMatchObject({ household: { head: 'adult-e' }, 'adult-e': { type: 'owner', roles: ['sysadmin'] },
      'adult-a': { type: 'owner', roles: ['admin', 'household-admin'] } });
    signInAll();
    const after = await verdicts();
    expect(moved(before, after).filter(id => !['adult-a', 'adult-e'].includes(id))).toEqual([]);
    for (const action of actions) expect(after['adult-e ' + action]).toBe(before['adult-a ' + action]);
    expect(after['adult-a admin.enter']).toBe('allowed');

    // The former owner is an administrator now, and refused like one.
    const former = await change(as('adult-a'), { kind: 'handover', personId: 'adult-a' }, 'adult-a');
    expect([former.status, former.body]).toEqual([403, { code: 'owner_only' }]);
    expect((await as('adult-e').get('/membership')).body).toMatchObject({ ownerId: 'adult-e', canChange: true });

    // The member list the access rules read follows, with no restart.
    const roster = createJudgeRuntime({ configService, dataService, clock: Date.now }).directory.snapshot('home');
    expect(Object.fromEntries(roster.members.map(member => [member.personId, member.roles]))).toMatchObject({
      'adult-e': ['member', 'owner'], 'adult-a': ['member', 'admin'], 'adult-b': ['member'], 'adult-d': ['member'] });

    const policy = await as('adult-e').get('');
    expect(policy.status).toBe(200);
    expect(policy.body.history.filter(row => row.kind === 'membership')).toMatchObject([
      { change: 'handover', actor: 'adult-a', person: 'adult-e', from: 'member', to: 'owner' }]);
    for (const id of ['adult-a', 'adult-e']) {
      const filtered = await as('adult-e').get('/history?kind=person&id=' + id);
      expect(filtered.body.history).toContainEqual(policy.body.history.find(row => row.kind === 'membership'));
    }
    expect((await as('adult-e').get('/history?kind=person&id=adult-b')).body.history).toEqual([]);
  });
});

describe('membership history on disk', () => {
  const history = 'auth/membership-history';
  const handover = { kind: 'handover', personId: 'adult-b' };
  const promotion = { kind: 'role', personId: 'adult-b', role: 'admin' };
  const diskError = () => { throw new Error('private disk detail'); };

  it.each([
    ['returns false', promotion, false],
    ['returns false', handover, false],
    ['throws', handover, diskError],
    ['returns a truthy non-boolean', promotion, 1],
  ])('stops before any side effects when the initial write %s for %j', async (_, wanted, result) => {
    const { as, change, files, state, configStore, dataService, logger } = fixture(WARN);
    const before = files();
    const sessions = structuredClone(state.sessions);
    const profileWrite = vi.spyOn(configStore, 'writeMemberProfile');
    const householdWrite = vi.spyOn(configStore, 'writeHousehold');
    const write = vi.spyOn(dataService.household, 'writeAtomic');
    if (typeof result === 'function') write.mockImplementationOnce(result);
    else write.mockReturnValueOnce(result);
    const owner = as('adult-a');
    const response = await change(owner, wanted, wanted === handover ? wanted.personId : null);
    expect(response.status).toBe(503);
    checkActivation(response);
    expect(response.body).toEqual({ code: 'history_unavailable', retryable: true, message: expect.stringMatching(/review.*again/i) });
    expect(logger.error).toHaveBeenCalledWith('access.membership.history_failed', { change: wanted.kind, stage: 'before' });
    expect(profileWrite).not.toHaveBeenCalled();
    expect(householdWrite).not.toHaveBeenCalled();
    expect(files()).toEqual(before);
    expect(state.sessions).toEqual(sessions);
    expect(dataService.household.readStrictEntry(history, 'home').found).toBe(false);
    // A fresh review succeeds once the store is writable.
    const retry = await change(owner, wanted, wanted === handover ? wanted.personId : null);
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ done: true, summary: { kind: wanted.kind } });
    checkActivation(retry);
    expect(retry.body.summary.warning).toBeUndefined();
    expect(dataService.household.readStrictEntry(history, 'home').value.entries)
      .toEqual([expect.objectContaining({ change: wanted.kind, actor: 'adult-a', person: 'adult-b' })]);
  });

  it.each(['entries: [', 'entries: wrong-shape', ''])('keeps unreadable or malformed history intact (%j)', async contents => {
    const { as, change, files, state, configService, dataService } = fixture(WARN);
    const path = configService.getHouseholdPath(history + '.yml');
    writeFileSync(path, contents);
    const before = files();
    const sessions = structuredClone(state.sessions);
    const write = vi.spyOn(dataService.household, 'writeAtomic');
    const response = await change(as('adult-a'), handover, handover.personId);
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ code: 'history_unavailable', retryable: true });
    expect(write).not.toHaveBeenCalled();
    expect(readFileSync(path, 'utf8')).toBe(contents);
    expect(files()).toEqual(before);
    expect(state.sessions).toEqual(sessions);
  });

  it.each(['false', 'throw'])('reports an actual transfer even if recording the incomplete handover fails (%s)', async failure => {
    const { as, change, files, configStore, dataService, logger } = fixture(WARN);
    const save = configStore.writeMemberProfile.bind(configStore);
    vi.spyOn(configStore, 'writeMemberProfile').mockImplementationOnce(save).mockImplementationOnce(save).mockImplementationOnce(diskError);
    const append = dataService.household.writeAtomic.bind(dataService.household);
    const write = vi.spyOn(dataService.household, 'writeAtomic').mockImplementationOnce(append);
    if (failure === 'throw') write.mockImplementationOnce(diskError);
    else write.mockReturnValueOnce(false);
    const response = await change(as('adult-a'), handover, handover.personId);
    expect(files().household.head).toBe('adult-b');
    expect(response.status).toBe(200);
    checkActivation(response);
    expect(response.body.summary).toMatchObject({ kind: 'handover', personId: 'adult-b', warning: 'handover_history_incomplete',
      text: expect.stringMatching(/owner.*history/i) });
    expect(response.text).not.toContain('private disk detail');
    expect(write.mock.calls[1][1].entries[0]).toMatchObject({ incomplete: true });
    expect(write.mock.calls[1][1].entries[0].failed).toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith('access.membership.history_failed', { change: 'handover', stage: 'incomplete' });
    expect(logger.error).not.toHaveBeenCalledWith('access.membership.change_failed', expect.anything());
  });

  it('warns that the history is misleading when a failed change cannot be marked failed', async () => {
    const { as, change, files, configStore, dataService, logger } = fixture(WARN);
    const before = files();
    vi.spyOn(configStore, 'writeHousehold').mockImplementationOnce(diskError);
    const append = dataService.household.writeAtomic.bind(dataService.household);
    const write = vi.spyOn(dataService.household, 'writeAtomic').mockImplementationOnce(append).mockReturnValueOnce(false);
    const response = await change(as('adult-a'), handover, handover.personId);
    expect(response.status).toBe(503);
    checkActivation(response);
    expect(response.body).toMatchObject({ code: 'membership_history_incomplete', retryable: false, message: expect.stringMatching(/history/i) });
    expect(files()).toEqual(before);
    expect(write.mock.calls[1][1].entries[0]).toMatchObject({ incomplete: true, failed: true });
    expect(logger.error).toHaveBeenCalledWith('access.membership.history_failed', { change: 'handover', stage: 'failed' });
  });
});

it('no profile edit on the Members page makes an owner or an administrator, for an administrator or for the owner', () => {
  const { configStore, files } = fixture(WARN);
  const members = new HouseholdAdminService({ configStore, logger: {} });
  const before = files();
  for (const call of [
    () => members.updateMember('adult-d', { roles: ['admin', 'sysadmin'] }),
    () => members.updateMember('adult-d', { type: 'owner' }),
    () => members.updateMember('adult-b', { roles: ['parent', 'member', 'admin'] }),
    () => members.updateMember('child-c', { roles: ['member', 'household-admin'] }),
    () => members.updateMember('adult-a', { roles: [] }),
    () => members.updateHousehold({ head: 'adult-d' }),
  ]) expect(call).toThrow(/Owner and Administrator/);
  expect(files()).toEqual(before);
});
