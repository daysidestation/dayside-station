// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createAccessFoundation } from '#composition/access/foundation.mjs';
import { createPolicyAdministration } from '#composition/access/policyAdministration.mjs';
import { withRequestContext } from '#system/http/middleware/requestContext.mjs';
import { mountAdministration } from '../../../../__capabilities/iam/server/public.mjs';

const householdId = 'home';
const action = 'finance.overview.read';
const resource = { type: 'app', id: 'finance', householdId };
const path = '/api/v1/admin/access';
let root, runtime, app, identity, api, dataService;
const revision = () => runtime.policies.read(householdId).revision;
const query = (subject = { kind: 'person', id: 'pat' }) => ({ subject, action, resource, revision: revision() });
const matrix = body => request(app).post(path + '/effective').send(body);
const preview = effect => request(app).post(path + '/preview').send({ revision: revision(), candidate: { householdId, personId:'pat', action, effect } });
const publish = draft => request(app).post(path + '/activate').send({ revision: revision(), digest: draft.body.digest });
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dayside-access-matrix-'));
  const configService = { getDataDir: () => root, getHouseholdPath: (key, id) => join(root, id, key),
    getAllHouseholdIds: () => ['home', 'other'], householdExists: id => ['home', 'other'].includes(id) };
  dataService = new DataService({ configService });
  dataService.system.writeAtomic('auth/home-registry', { schema: 'dayside-homes/v1', revision: 1, homes: [
    { householdId: 'home', primary: true, personIds: ['ola', 'ada', 'pat'] },
    { householdId: 'other', primary: false, personIds: ['stranger'] },
  ] });
  runtime = createAccessFoundation({ dataService, configService });
  for (const [id, people] of [['home', ['ola', 'ada', 'pat']], ['other', ['stranger']]]) {
    runtime.memberships.write(id, { householdId: id, schema: 'household-memberships/v1', revision: 1, members: people.map(personId => ({
      householdId: id, personId, accountId: personId, storageKey: personId, ageClass: 'adult', active: true, revision: 1,
      roles: personId === 'ola' || personId === 'stranger' ? ['owner', 'admin'] : personId === 'ada' ? ['admin'] : ['member'],
    })) });
  }
  runtime.policies.activate(householdId, 0, { grants: ['admin.enter', 'grants.change', action].map(action => ({
    id: action, action, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' },
  })) });
  identity = { householdId, actor: { kind: 'account', id: 'ada' }, membership: runtime.directory.member(householdId, 'ada'),
    session: { id: 'session', authMethod: 'passkey', proofAt: Date.now() },
    evidence: [{ kind: 'session', expiresAt: Date.now() + 60000 }] };
  runtime.routes = { isCurrent: () => true };
  runtime.eligibilityConflicts = () => false;
  runtime.sessionStore = { resolve: () => identity.session };
  api = createPolicyAdministration({ runtime, dataService, browserCutover: { surface: () => ({ enabledFor: () => true, revisionFor: () => 1 }) } });
  app = express().use(express.json(), withRequestContext((req, _res, next) => { req.authIdentity = identity; req.householdId = householdId; next(); }));
  app.use(path, mountAdministration(express.Router(), api));
  app.use('/off', mountAdministration(express.Router(), api, { includeCatalog: false }));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('same context same outcome across matrix, preview and live decisions', async () => {
  const execute = vi.fn();
  const audit = vi.spyOn(runtime, 'audit');
  const authorized = vi.spyOn(runtime.accessService, 'runAuthorized');
  const initial = await preview('allow').expect(200);
  expect(initial.headers['x-request-id']).toBeTruthy();
  const activation = await publish(initial).expect(200);
  expect(activation.headers['x-request-id']).toBeTruthy();
  expect(activation.headers['x-request-id']).not.toBe(initial.headers['x-request-id']);
  const allowedRevision = revision();
  const prepared = await preview('allow').expect(200);
  const result = await matrix(query()).expect(200);
  expect(result.headers['x-request-id']).toBeTruthy();
  expect(result.headers['cache-control']).toBe('no-store');
  const receipt = audit.mock.results.at(-1).value;
  const record = dataService.system.readStrict('auth/audit/' + receipt);
  expect(record).toMatchObject({ requestId: result.headers['x-request-id'], realActor: 'ada', effectiveActor: 'ada',
    subjectKind: 'person', subjectId: 'pat', reviewedAction: action, effect: 'deny' });
  expect(record).not.toHaveProperty('session');
  expect(record).not.toHaveProperty('evidence');
  expect(result.body).toEqual(prepared.body.changes[0].after.effective);
  expect(result.body).toMatchObject({ effect: 'deny', reason: 'unauthenticated', conditional: true, unmetConditions: ['session'] });
  const viewer = await matrix(query({ kind: 'person', id: 'ada' })).expect(200);
  const live = await runtime.accessService.authorize({ ...identity, surface:'browser' }, action, resource);
  expect(viewer.body.effect).toBe(live.effect);
  expect(viewer.body.reason).toBe(live.reason);
  expect(viewer.body.conditional).toBe(false);
  const remoteLive = await runtime.accessService.authorize({ householdId, actor: { kind: 'account', id: 'pat' }, surface: 'browser' }, action, resource);
  expect(result.body.effect).toBe(remoteLive.effect);
  expect(result.body.reason).toBe(remoteLive.reason);
  expect(authorized.mock.calls.filter(([input]) => input.action === action)).toHaveLength(0);
  expect(execute).not.toHaveBeenCalled();
  await runtime.accessService.runAuthorized({ ctx: { ...identity, surface: 'browser' }, action, resource }, execute);
  expect(execute).toHaveBeenCalledTimes(1);
  const legacy = (await request(app).get(path).expect(200)).body.permissions.find(row => row.personId === 'pat' && row.action === action);
  expect(legacy.effective).toEqual(result.body);
  const deny = await preview('deny').expect(200);
  await publish(deny).expect(200);
  const restricted = await matrix(query()).expect(200);
  expect(restricted.body).toMatchObject({ effect: 'deny', reason: 'explicit_denial', conditional: false, exceptions: [expect.objectContaining({ effect: 'deny' })] });
  await publish(await preview('inherit').expect(200)).expect(200);
  expect((await matrix(query()).expect(200)).body.sources).toEqual([]);
  const restored = await request(app).post(path + '/preview').send({ revision: revision(),
    candidate: { householdId, kind: 'restore', sourceRevision: allowedRevision } }).expect(200);
  const restoreActivation = await publish(restored).expect(200);
  expect(restored.headers['x-request-id']).toBeTruthy();
  expect(restoreActivation.headers['x-request-id']).toBeTruthy();
  expect(restoreActivation.headers['x-request-id']).not.toBe(restored.headers['x-request-id']);
  expect((await matrix(query()).expect(200)).body).toMatchObject({ conditional: true, reason: 'unauthenticated' });
  runtime.policies.activate(null, 0, { grants: [{ id: 'installation-limit', action, scope: 'system',
    effect: 'deny', mandatory: true, grantee: { kind: 'account', id: 'ada' } }] });
  const limit = await matrix(query({ kind: 'person', id: 'ada' })).expect(200);
  expect(limit.body).toMatchObject({ effect: 'deny', reason: 'explicit_denial', conditional: false,
    mandatoryLimits: [{ id: 'installation-limit', effect: 'deny' }] });
});

it('refuses stale revisions, unverified principals, foreign resources and supplied invocation evidence', async () => {
  for (const body of [{ ...query(), revision: revision() - 1 }, { ...query(), resource: { ...resource, householdId:'other' } },
    { ...query(), subject: { kind: 'person', id: 'stranger' } }, { ...query(), resource: { ...resource, id:'B' } },
    { ...query(), actor: identity.actor }, { ...query(), subject: { ...query().subject, evidence: identity.evidence } },
    { ...query(), resource: { ...resource, ownerId: 'ada' } }, { ...query(), session: identity.session }]) {
    const response = await matrix(body);
    expect(response.status).toBe(body.revision !== revision() ? 409 : 403);
    expect(response.headers['x-request-id']).toBeTruthy();
  }
  await request(app).post('/off/effective').send(query()).expect(404);
});
