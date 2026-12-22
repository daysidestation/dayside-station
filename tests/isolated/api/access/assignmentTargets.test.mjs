// @vitest-environment node
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createPolicyAdministration } from '#composition/access/policyAdministration.mjs';
import { nfcContracts } from '#composition/access/deviceDispatch.mjs';
import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { withRequestContext } from '#system/http/middleware/requestContext.mjs';
import { createAccessFoundation } from '#composition/access/foundation.mjs';
import { createAdministration, mountAdministration } from '../../../../__capabilities/iam/server/public.mjs';

const householdId = 'home';
const map = 'nfc.tags.map', read = 'nfc.tags.read';
const role = (id, direct = [], parents = []) => ({ id, name: id, direct, parents });
const teacher = role('teacher', [map]);
const leaves = [map, read].map(id => ({ id, serviceId: 'nfc', resourceType: 'device', scope: 'household',
  defaultRoles: ['admin', 'owner'], effects: [id === map ? 'write' : 'read'], sensitive: false, authority: null, operations: [] }));
const descriptors = leaves.map(p => ({ ...p, callerKinds: ['account', 'device'], surfaces: ['browser', 'service'], proof: ['session', 'device'],
  resource: { type: 'device', id: null, householdId }, editable: false }));
const assignment = (id, roleId, subject) => ({ id, roleId, subject, resource: { type: 'device', id: 'A' } });
let root, runtime, configService, dataService, api, app, identity, catalog, targets;
const current = () => runtime.policies.read(householdId);
const change = (fields) => runtime.policies.activate(householdId, current().revision, { ...current(), ...fields });
const candidate = role => ({ householdId, kind: 'saveRole', role });
const preview = (candidate, revision = current().revision) => request(app).post('/api/v1/admin/access/preview').send({ candidate, revision });
const publish = prepared => request(app).post('/api/v1/admin/access/activate').send({ digest: prepared.body.digest, revision: current().revision });
const denyRead = () => change({ grants: [...current().grants, { id: 'deny.read', action: read, scope: 'household', effect: 'deny', grantee: { kind: 'person', id: 'ada' } }] });

beforeEach(() => {
  targets = ['A', 'B'].map(id => ({ type: 'device', id, label: 'Phone ' + id, householdId, binding: 'enrollment-' + id }));
  root = mkdtempSync(join(tmpdir(), 'dayside-assignment-targets-'));
  configService = { getDataDir: () => root, getHouseholdPath: (path, id) => join(root, id, path),
    getAllHouseholdIds: () => ['home', 'other'], householdExists: id => ['home', 'other'].includes(id) };
  dataService = new DataService({ configService });
  dataService.system.writeAtomic('auth/home-registry', { schema: 'dayside-homes/v1', revision: 1, homes: [
    { householdId, primary: true, personIds: ['ola', 'ada', 'pat'] }, { householdId: 'other', primary: false, personIds: ['stranger'] },
  ] });
  const adminActions = ['admin.enter', 'grants.change'].map(id => ({ id, scope: 'household', authority: 'admin', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] }));
  catalog = { permissions: () => leaves, action: id => [...descriptors, ...adminActions].find(a => a.id === id) };
  runtime = createAccessFoundation({ dataService, configService, catalog });
  const members = ['ola', 'ada', 'pat'].map(personId => ({ householdId, personId, accountId: personId, storageKey: personId,
    ageClass: 'adult', active: true, revision: 1, roles: personId === 'ola' ? ['owner', 'admin'] : personId === 'ada' ? ['admin'] : ['member'] }));
  runtime.memberships.write(householdId, { householdId, schema: 'household-memberships/v1', revision: 1, members });
  runtime.policies.activate(householdId, 0, { roles: [teacher], groups: [{ id: 'Staff', personIds: ['pat'] }],
    grants: adminActions.map(({ id }) => ({ id, action: id, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' } })) });
  identity = { householdId, actor: { kind: 'account', id: 'ada' }, membership: runtime.directory.member(householdId, 'ada'),
    session: { id: 'session', authMethod: 'passkey', proofAt: Date.now() }, evidence: [{ kind: 'session', expiresAt: Date.now() + 60000 }] };
  api = createAdministration({ ...runtime, hash: value => createHash('sha256').update(JSON.stringify(value)).digest('hex'),
    history: () => [], current: () => true, eligibleTargets: async () => targets, permissions: () => leaves, actions: () => descriptors, services: () => [] });
  app = express().use(express.json(), withRequestContext((req, _res, next) => { req.authIdentity = identity; req.householdId = householdId; next(); }));
  app.use('/api/v1/admin/access', mountAdministration(express.Router(), api));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));


const path = '/api/v1/admin/access';
const grant = (resource = { type: 'device', id: 'A' }, subject = { kind: 'person', id: 'pat' }) =>
  ({ householdId, kind: 'assign', assignment: { id: 'pat.teacher', roleId: 'teacher', subject, resource } });

it('deleted target never becomes household scope', async () => {
  const discovery = await request(app).get(path + '/targets?roleId=teacher').expect(200);
  expect(discovery.body.targets.map(t => t.id)).toEqual(['A','B']);
  expect(discovery.headers['cache-control']).toBe('no-store');
  expect(discovery.headers['x-request-id']).toBeTruthy();
  const revision = current().revision;
  const prepared = await preview(grant()).expect(200);
  targets = targets.filter(t => t.id !== 'A');
  const afterDeletion = await publish(prepared);
  expect(afterDeletion.headers['x-request-id']).toBeTruthy();
  expect(afterDeletion.headers['x-request-id']).not.toBe(prepared.headers['x-request-id']);
  expect(afterDeletion.status).toBe(409);
  expect(current().revision).toBe(revision);
});

it('rejects unscoped, foreign, wrong-type and unknown external assignments', async () => {
  const unscoped = await preview(grant(null));
  expect(unscoped.status).toBe(403);
  targets[0].householdId = 'other';
  const foreign = await preview(grant());
  expect(foreign.status).toBe(403);
  await preview(grant({ type: 'service', id: 'B' })).expect(403);
  await preview(grant({ type: 'device', id: 'B' }, { kind: 'account', id: 'foreign' })).expect(403);
  await preview(grant({ type: 'device', id: 'B' }, { kind: 'person', id: 'ada' })).expect(403);
});

it('publishes a narrow assignment and permits revoking an orphan by ID', async () => {
  const prepared = await preview(grant()).expect(200);
  expect(prepared.body.changes).toContainEqual(expect.objectContaining({
    subject: { kind: 'person', id: 'pat' }, action: map, resource: expect.objectContaining({ id: 'A', type: 'device' }),
    after: expect.objectContaining({ effect: 'allow' }),
  }));
  await publish(prepared).expect(200);
  const saved = current();
  expect(saved.assignments[0].resource).toEqual({ type: 'device', id: 'A' });
  expect((await request(app).get(path).expect(200)).body.assignments[0]).toMatchObject({ id: 'pat.teacher' });
  targets = [];
  await publish(await preview({ householdId, kind: 'revoke', assignmentId: 'pat.teacher' }).expect(200)).expect(200);
  expect(current().assignments).toEqual([]);
  await preview({ householdId, kind: 'restore', sourceRevision: saved.revision }).expect(403);
});

it('pins the target and subject through publication and the next effective decision', async () => {
  const prepared = await preview(grant()).expect(200);
  targets[0] = { ...targets[0], binding: 'replacement-A' };
  await publish(prepared).expect(409);
  targets[0] = { ...targets[0], binding: 'enrollment-A' };
  await publish(await preview(grant()).expect(200)).expect(200);
  const saved = current();
  expect(saved.assignments[0]).toMatchObject({ targetBinding: 'enrollment-A', subjectAccountId: 'pat' });
  const ctx = { householdId, actor: { kind: 'account', id: 'pat' }, surface: 'browser', evidence: [{ kind: 'session', expiresAt: Date.now() + 60000 }] };
  const execute = binding => runtime.accessService.runAuthorized({
    ctx, action: map, resource: { type: 'device', id: 'A', householdId, binding }, revalidate: () => true,
  }, () => 'executed');
  await expect(execute('enrollment-A')).resolves.toBe('executed');
  await expect(execute('replacement-A')).rejects.toThrow();
  await expect(execute(undefined)).rejects.toThrow();
  await publish(await preview({ householdId, kind: 'revoke', assignmentId: 'pat.teacher' }).expect(200)).expect(200);
  targets[0].binding = 'replacement-A';
  await preview({ householdId, kind: 'restore', sourceRevision: saved.revision }).expect(403);
});

it('intersects actor delegation scope and refuses mixed targets or caller-supplied binding metadata', async () => {
  change({ grants: [...current().grants, { id: 'deny.b', action: map, scope: 'resource', resource: { type: 'device', id: 'B' },
    effect: 'deny', mandatory: false, grantee: { kind: 'person', id: 'ada' } }] });
  const discovery = await request(app).get(path + '/targets?roleId=teacher').expect(200);
  expect(discovery.body.targets).toEqual([{ type: 'device', id: 'A', label: 'Phone A' }]);
  await preview(grant({ type: 'device', id: 'B' })).expect(403);
  const forged = grant();
  forged.assignment.targetBinding = 'enrollment-A';
  await preview(forged).expect(403);
  const newLeaf = { ...leaves[0], id: 'nfc.mixed', resourceType: 'service' };
  leaves.push(newLeaf);
  try {
    change({ roles: [{ ...teacher, direct: [map, newLeaf.id] }] });
    expect((await request(app).get(path + '/targets?roleId=teacher').expect(200)).body.targets).toEqual([]);
    await preview(grant()).expect(403);
  } finally { leaves.pop(); }
});

it('lists and publishes only currently verified enrolled NFC phones in composition', async () => {
  const configured = { A: { owner: 'pat', nfc_admin: true, label: 'Kitchen phone', content_control: { provider: 'phone-inbox' } },
    B: { owner: 'pat', nfc_admin: false, label: 'Office phone', content_control: { provider: 'phone-inbox' } } };
  const secret = new NodeServiceCredentialSecrets();
  const tokens = {};
  const credentialStore = new YamlServiceCredentialStore({ dataService, householdIds: () => ['home', 'other'] });
  const enrollments = [];
  for (const id of ['A', 'B']) {
    const credentialId = 'credential-' + id;
    const grants = [{ id: 'map-' + id, action: map, grantee: { kind: 'device', id }, scope: 'resource',
      resource: { type: 'device', id }, effect: 'allow' }];
    tokens[id] = { token: secret.generate() };
    enrollments.push({ id, credentialId, kind: 'device', usages: ['phone-inbox'], grants, ownerPersonId: 'pat' });
    await credentialStore.write({ householdId, id, credentialId, kind: 'device', usages: ['phone-inbox'], grants,
      owner: { householdId, accountId: 'pat', personId: 'pat' }, bindingRevision: 1,
      version: 1, revoked: false, verifierDigest: secret.digest(tokens[id].token), previous: null }, null);
  }
  dataService.household.writeAtomic('auth/workloads', { entries: enrollments }, householdId);
  configService.getHouseholdDevices = () => ({ devices: configured });
  configService.getHouseholdAuth = () => tokens;
  const operation = { action: map, resolver: 'nfc.device' };
  const mapped = { ...leaves[0], operations: [operation] };
  catalog.permissions = () => [mapped, { ...leaves[1], operations: [{ action: read, resolver: 'nfc.device' }] }];
  catalog.contractOperation = value => value;
  catalog.contractResolver = id => nfcContracts.resolvers[id];
  // External account reviews must use browser context for a browser-only leaf.
  const browserMap = { ...descriptors[0], surfaces: ['browser'] };
  const originalAction = catalog.action;
  catalog.action = id => id === map ? browserMap : originalAction(id);
  catalog.inventory = () => ({ actions: [browserMap, descriptors[1]], surfaces: [] });
  runtime.routes = { isCurrent: () => true };
  runtime.eligibilityConflicts = () => false;
  runtime.sessionStore = { resolve: () => identity.session };
  runtime.memberships.write('other', { schema: 'household-memberships/v1', householdId: 'other', revision: 1, members: [{
    householdId: 'other', personId: 'stranger', accountId: 'external-account', storageKey: 'stranger',
    ageClass: 'adult', active: true, revision: 1, roles: ['member'],
  }] });
  const relationship = { homeId: 'other', hostId: householdId, personId: 'stranger', memberRevision: 1,
    action: map, resource: 'A', expiresAt: Date.now() + 60000 };
  const homes = runtime.delegation.snapshot();
  dataService.system.writeAtomic('auth/home-registry', { ...homes, revision: 2, shares: [relationship] });
  const mounted = express().use(express.json(), withRequestContext((req, res, next) => {
    req.authIdentity = identity; req.householdId = householdId; next();
  }));
  mounted.use(path, mountAdministration(express.Router(), createPolicyAdministration({ runtime, dataService,
    browserCutover: { surface: () => ({ enabledFor: () => false }) } })));
  const targetList = await request(mounted).get(path + '/targets?roleId=teacher').expect(200);
  expect(targetList.body.targets).toEqual([{ type: 'device', id: 'A', label: 'Kitchen phone' }]);
  expect(targetList.text).not.toContain('credential-A');
  const revision = current().revision;
  const external = grant({ type: 'device', id: 'A' }, { kind: 'account', id: 'external-account' });
  const externalPreview = await request(mounted).post(path + '/preview').send({ revision, candidate: external }).expect(200);
  await request(mounted).post(path + '/preview').send({ revision, candidate: { ...external,
    assignment: { ...external.assignment, subject: { kind: 'person', id: 'stranger' } } } }).expect(403);
  dataService.system.writeAtomic('auth/home-registry', { ...homes, revision: 3, shares: [{ ...relationship, expiresAt: Date.now() - 1 }] });
  await request(mounted).post(path + '/activate').send({ revision, digest: externalPreview.body.digest }).expect(409);
  await request(mounted).post(path + '/preview').send({ revision, candidate: external }).expect(403);
  const draft = await request(mounted).post(path + '/preview').send({ revision, candidate: grant() }).expect(200);
  const originalPhone = configured.A;
  delete configured.A;
  await request(mounted).post(path + '/activate').send({ revision, digest: draft.body.digest }).expect(409);
  expect(current().revision).toBe(revision);

  configured.A = originalPhone;
  dataService.system.writeAtomic('auth/home-registry', { ...homes, revision: 4, shares: [relationship] });
  const approvedExternal = await request(mounted).post(path + '/preview').send({ revision, candidate: external }).expect(200);
  await request(mounted).post(path + '/activate').send({ revision, digest: approvedExternal.body.digest }).expect(200);
  const inspected = (await request(mounted).get(path).expect(200)).body;
  expect(inspected.assignmentSubjects).toContainEqual({ kind: 'account', id: 'external-account', label: 'stranger (external)' });
  expect(inspected.assignments).toContainEqual(external.assignment);
  expect(inspected.assignments.find(row => row.id === external.assignment.id)).not.toHaveProperty('available');
  expect(inspected.directAssignments).toEqual([]);
  expect(inspected.unavailableAssignments).toEqual([]);

  const selection = { subject: external.assignment.subject, action: map,
    resource: { type: 'device', id: 'A', householdId }, revision: inspected.revision };
  const matrix = (await request(mounted).post(path + '/effective').send(selection).expect(200)).body;
  expect(matrix).toMatchObject({ effect: 'deny', reason: 'forbidden', conditional: false });
  const revoke = (await request(mounted).post(path + '/preview').send({ revision: inspected.revision,
    candidate: { householdId, kind: 'revoke', assignmentId: external.assignment.id } }).expect(200)).body;
  const roleEdit = (await request(mounted).post(path + '/preview').send({ revision: inspected.revision,
    candidate: candidate({ ...teacher, direct: [] }) }).expect(200)).body;
  expect(approvedExternal.body.changes[0].after.effective).toEqual({ ...matrix, policyRevision: revision });
  expect(revoke.changes[0].before.effective).toEqual(matrix);
  expect(roleEdit.changes[0].before.effective).toEqual(matrix);
  expect(roleEdit.changes[0].after.effective).toEqual(revoke.changes[0].after.effective);
  expect(current().revision).toBe(inspected.revision);
});

it('does not transfer a group assignment to a replacement account', async () => {
  const groupGrant = grant({ type: 'device', id: 'A' }, { kind: 'group', id: 'Staff' });
  await preview({ ...groupGrant, assignment: { ...groupGrant.assignment, subjectMembers: [{ personId: 'pat', accountId: 'pat' }] } }).expect(403);
  await publish(await preview(groupGrant).expect(200)).expect(200);
  const assigned = current();
  const execute = accountId => runtime.accessService.runAuthorized({
    ctx: { householdId, actor: { kind: 'account', id: accountId }, surface: 'browser',
      evidence: [{ kind: 'session', expiresAt: Date.now() + 60000 }] },
    action: map, resource: { type: 'device', id: 'A', householdId, binding: 'enrollment-A' }, revalidate: () => true,
  }, () => 'executed');
  await expect(execute('pat')).resolves.toBe('executed');
  const roster = runtime.directory.snapshot(householdId);
  runtime.memberships.write(householdId, { ...roster, revision: roster.revision + 1,
    members: roster.members.map(member => member.personId === 'pat'
      ? { ...member, revision: member.revision + 1, accountId: 'replacement-pat' } : member),
  });
  await expect(execute('pat')).rejects.toThrow();
  await expect(execute('replacement-pat')).rejects.toThrow();
  expect(current().assignments[0].subjectMembers).toEqual([{ personId: 'pat', accountId: 'pat' }]);
  await preview(candidate({ ...teacher, direct: [map, read] })).expect(403);
  await publish(await preview({ householdId, kind: 'revoke', assignmentId: 'pat.teacher' }).expect(200)).expect(200);
  await preview({ householdId, kind: 'restore', sourceRevision: assigned.revision }).expect(403);
  // A previously authored pinned-target group row without member evidence
  // requires regrant. An account replacement must never reactivate it.
  const { subjectMembers, ...unpinned } = assigned.assignments[0];
  change({ assignments: [unpinned] });
  await expect(execute('replacement-pat')).rejects.toThrow();
});
