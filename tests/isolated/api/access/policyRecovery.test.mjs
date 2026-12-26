// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createAccessFoundation } from '#composition/access/foundation.mjs';
import { createPolicyAdministration } from '#composition/access/policyAdministration.mjs';
import { withRequestContext } from '#system/http/middleware/requestContext.mjs';
import { mountAdministration } from '../../../../__capabilities/iam/server/public.mjs';

let root, dataService, foundation, runtime, identity, before, app, configService, audit, events;
const householdId = 'home';
const candidate = { householdId, personId: 'pat', action: 'finance.enter', effect: 'allow' };
const preview = (candidate, revision = before.revision) => request(app).post('/preview').set('X-Request-Id', 'forged').send({ revision, candidate });
const activate = ({ body: { digest } }, revision = before.revision) => request(app).post('/activate').send({ revision, digest });
const history = async () => (await request(app).get('/').expect(200)).body.history;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dayside-recovery-'));
  configService = { getDataDir: () => root, getHouseholdPath: (path, id) => join(root, id, path),
    getAllHouseholdIds: () => [householdId], householdExists: id => id === householdId };
  dataService = new DataService({ configService });
  events = [];
  foundation = createAccessFoundation({ dataService, configService, logger: {
    info: (event, value) => events.push({ event, value }), warn() {}, error() {},
  } });
  const members = ['ola', 'ada', 'pat'].map(personId => ({ householdId, personId, accountId: personId, storageKey: personId,
    ageClass: 'adult', active: true, revision: 1, roles: personId === 'ola' ? ['owner', 'admin'] : personId === 'ada' ? ['admin'] : ['member'] }));
  foundation.memberships.write(householdId, { householdId, schema: 'household-memberships/v1', revision: 1, members });
  const grants = ['admin.enter', 'grants.change'].map(action => ({ id: action, action, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' } }));
  before = foundation.policies.activate(householdId, 0, { grants });
  identity = { householdId, actor: { kind: 'account', id: 'ada' }, membership: foundation.directory.member(householdId, 'ada'),
    session: { id: 'private-session', authMethod: 'passkey', proofAt: Date.now() },
    evidence: [{ kind: 'session', ref: 'private-session', expiresAt: Date.now() + 60000 }] };
  audit = vi.fn(foundation.audit);
  runtime = { ...foundation, audit, routes: { isCurrent: () => true }, eligibilityConflicts: () => false,
    sessionStore: { resolve: () => identity.session } };
  const api = createPolicyAdministration({ runtime, dataService, browserCutover: { surface: () => ({ enabledFor: () => true, revisionFor: () => 1 }) } });
  app = express();
  app.use(express.json(), withRequestContext((req, res, next) => { req.authIdentity = identity; req.householdId = householdId; next(); }));
  app.use(mountAdministration(express.Router(), api));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('resolves history labels through the scoped profile reader and never falls back to an unverified storage key', async () => {
  const prepared = await preview(candidate).expect(200);
  await activate(prepared).expect(200);
  dataService.user.writeAtomic('profile', { display_name: 'Unverified' }, 'pat');
  runtime.profileForHousehold = vi.fn(() => ({ display_name: 'Checked' }));
  const read = () => request(app).get('/history?kind=person&id=pat').expect(200);
  expect((await read()).body.history[0].sentence).toContain('Checked (pat)');
  expect(runtime.profileForHousehold).toHaveBeenCalledWith(householdId, 'pat');
  runtime.profileForHousehold.mockImplementation(() => { throw new Error('unverified storage owner'); });
  const response = await read();
  expect(response.body.history[0].sentence).toContain('Household member (pat)');
  expect(JSON.stringify(response.body)).not.toContain('Unverified');
});

it('failed write leaves no committed history', async () => {
  const prepared = await preview(candidate).expect(200);
  const write = dataService.household.writeAtomic.bind(dataService.household);
  vi.spyOn(dataService.household, 'writeAtomic').mockImplementation((path, ...args) => path === 'auth/access' ? false : write(path, ...args));
  const failed = await activate(prepared);
  expect(failed.status).toBe(503);
  expect(foundation.policies.read(householdId)).toEqual(before);
  expect(await history()).toEqual([]);
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({ requestId: failed.headers['x-request-id'], realActor: 'ada' }));
});

it('refuses publication if audit is unavailable', async () => {
  const prepared = await preview(candidate).expect(200);
  audit.mockReturnValue(false);
  await activate(prepared).expect(403);
  expect(foundation.policies.read(householdId)).toEqual(before);
  expect(await history()).toEqual([]);
});

it('binds competing previews to revision, actor and session and requires recent proof', async () => {
  const [first, second] = await Promise.all([preview(candidate).expect(200), preview({ ...candidate, effect: 'deny' }).expect(200)]);
  expect(first.body.digest).not.toBe(second.body.digest);
  expect(first.headers['x-request-id']).not.toBe('forged');
  const session = identity.session;
  identity.session = { ...session, id: 'another-session' };
  await activate(first).expect(409);
  identity.session = { ...session, proofAt: Date.now() - 301000 };
  const expired = await activate(first).expect(403);
  identity.session = session;
  await activate(first).expect(200);
  const stale = await activate(second);
  expect(stale.status).toBe(409);
  for (const response of [first, second, stale, expired]) {
    expect(events).toContainEqual(expect.objectContaining({ value: expect.objectContaining({ requestId: response.headers['x-request-id'] }) }));
  }
});

it('reopens stored history and recovers a prior revision through a fresh preview', async () => {
  const prepared = await preview(candidate).expect(200);
  expect(prepared.body.changes).toContainEqual(expect.objectContaining({ subject: { kind: 'person', id: 'pat' }, action: candidate.action,
    before: expect.objectContaining({ effect: 'deny' }), after: expect.objectContaining({ effect: 'allow' }) }));
  const published = await activate(prepared).expect(200);
  const reopened = createAccessFoundation({ dataService, configService }).policies;
  expect(reopened.read(householdId).revision).toBe(published.body.revision);
  const restore = { householdId, kind: 'restore', sourceRevision: before.revision };
  await preview({ ...restore, grants: [] }, published.body.revision).expect(403);
  await preview({ ...restore, householdId: 'other' }, published.body.revision).expect(403);
  const recovery = await preview(restore, published.body.revision).expect(200);
  expect(recovery.body.changes[0]).toMatchObject({ before: { effect: 'allow' }, after: { effect: 'deny' } });
  const restored = (await activate(recovery, published.body.revision).expect(200)).body;
  expect(restored.revision).toBe(before.revision + 2);
  expect(reopened.read(householdId).grants).toEqual(before.grants);
  const rows = await history();
  expect(rows).toHaveLength(2);
  const raw = dataService.household.readStrict('auth/access', householdId);
  expect(raw.changes[0]).toMatchObject({ receipt: expect.any(String), realActor: 'ada', effectiveActor: 'ada',
    subjects: [{ kind: 'person', id: 'pat' }], actions: [candidate.action], scopes: [{ action: candidate.action, resource: { type: 'app', id: 'finance' } }] });
  expect(raw.recovery.map(row => row.revision)).toEqual([before.revision + 1, before.revision]);
  for (const snapshot of raw.recovery) expect(snapshot).not.toHaveProperty('recovery');
  // The changed person is public to this administrator. The account that published it is private.
  expect(JSON.stringify(rows)).not.toMatch(/"ada"|realActor|effectiveActor|storageKey/);
  for (const row of rows) {
    expect(row.entities).toContainEqual({ kind: 'person', id: 'pat', label: 'Household member' });
    expect(row.sentence).toContain('Household member (pat)');
  }
  expect(rows[0].sentence).toContain('Restored revision ' + before.revision);
  const filtered = await request(app).get('/history?kind=person&id=pat').expect(200);
  expect(filtered.body).toEqual({ revision: restored.revision, history: rows });
  await request(app).head('/history?kind=person&id=pat').expect(200);
  expect((await request(app).get('/history?kind=person&id=ada').expect(200)).body.history).toEqual([]);
  for (const response of [prepared, published, recovery]) {
    expect(events).toContainEqual(expect.objectContaining({ value: expect.objectContaining({ requestId: response.headers['x-request-id'] }) }));
  }
  expect(rows[0]).toMatchObject({ oldRevision: before.revision + 1, newRevision: restored.revision, sourceRevision: before.revision });
  expect(JSON.stringify(rows)).not.toMatch(/private-session|recovery|password|"grants"/);
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({ requestId: published.headers['x-request-id'] }));
});


it('checks live directory and installation revisions and refuses to restore mandatory limits', async () => {
  const first = await preview(candidate).expect(200);
  const roster = foundation.memberships.read(householdId);
  foundation.memberships.write(householdId, { ...roster, revision: roster.revision + 1 });
  await activate(first).expect(409);
  const second = await preview(candidate).expect(200);
  foundation.policies.activate(null, 0, { grants: [] });
  await activate(second).expect(409);
  const third = await preview(candidate).expect(200);
  const published = (await activate(third).expect(200)).body;
  const current = foundation.policies.read(householdId);
  const mandatory = { id: 'mandatory.finance', action: candidate.action, effect: 'deny', mandatory: true,
    scope: 'household', grantee: { kind: 'person', id: 'pat' } };
  const changed = foundation.policies.activate(householdId, current.revision, { ...current, grants: [...current.grants, mandatory] });
  expect(changed.revision).toBe(published.revision + 1);
  await preview({ householdId, kind: 'restore', sourceRevision: before.revision }, changed.revision).expect(403);
  expect(foundation.policies.read(householdId).grants).toContainEqual(expect.objectContaining(mandatory));
});

it('keeps legacy authorization records distinct from committed revisions', async () => {
  dataService.household.writeAtomic('auth/policy-audit', { entries: [{ receipt: 'legacy-receipt', at: 1, revision: 0, actor: 'ada' }] }, householdId);
  const legacy = { kind: 'authorization', receipt: 'legacy-receipt', at: 1, revision: 0, entities: [],
    sentence: 'A change was authorized. No revision was recorded with it.' };
  expect(await history()).toEqual([legacy]);
  expect((await request(app).get('/history?kind=person&id=ada').expect(200)).body.history).toEqual([]);
  const prepared = await preview(candidate).expect(200);
  await activate(prepared).expect(200);
  expect(await history()).toEqual([
    expect.objectContaining({ kind: 'published', oldRevision: before.revision, newRevision: before.revision + 1 }),
    legacy,
  ]);
});
