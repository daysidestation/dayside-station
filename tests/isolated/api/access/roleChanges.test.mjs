// @vitest-environment node
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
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
let root, runtime, configService, dataService, api, app, identity, catalog;
const current = () => runtime.policies.read(householdId);
const change = (fields) => runtime.policies.activate(householdId, current().revision, { ...current(), ...fields });
const candidate = role => ({ householdId, kind: 'saveRole', role });
const preview = (candidate, revision = current().revision) => request(app).post('/preview').send({ candidate, revision });
const publish = prepared => request(app).post('/activate').send({ digest: prepared.body.digest, revision: current().revision });
const denyRead = () => change({ grants: [...current().grants, { id: 'deny.read', action: read, scope: 'household', effect: 'deny', grantee: { kind: 'person', id: 'ada' } }] });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dayside-role-changes-'));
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
    history: () => [], current: () => true, eligibleTargets: async () => ['A', 'B'].map(id => ({ type: 'device', id, label: id, householdId })), permissions: () => leaves, actions: () => descriptors, services: () => [] });
  app = express().use(express.json(), (req, _res, next) => { req.authIdentity = identity; req.householdId = householdId; next(); });
  app.use(mountAdministration(express.Router(), api));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('duplicate freezes current leaves and reloads after publish', async () => {
  const prepared = await preview(candidate(role('copy', [map]))).expect(200);
  expect(prepared.body.diff.roleChanges).toContainEqual(expect.objectContaining({ roleId: 'copy', added: [map] }));
  await publish(prepared).expect(200);
  const copy = createAccessFoundation({ dataService, configService, catalog }).policies.read(householdId).roles.find(r => r.id === 'copy');
  expect(copy.parents).toEqual([]);
  expect(copy.direct).toContain('nfc.tags.map');
  expect(copy.direct).not.toContain(read);
  const page = (await request(app).get('/').expect(200)).body;
  expect(page.roles.find(r => r.id === 'copy')).toMatchObject({ canChange: true, definition: copy });
  expect(page.roles.find(r => r.id === 'admin').canChange).toBe(false);
});

it('previews transitive changes to an existing assignee, with exact target and current recovery authority', async () => {
  change({ roles: [teacher, role('child', [], ['teacher'])], assignments: [assignment('staff', 'child', { kind: 'group', id: 'Staff' })] });
  denyRead();
  const ada = identity;
  identity = { ...identity, actor: { kind: 'account', id: 'ola' }, membership: runtime.directory.member(householdId, 'ola') };
  const original = current().revision;
  const prepared = await preview(candidate(role('teacher', [map, read]))).expect(200);
  expect(prepared.body.changes.map(c => c.subject.id)).toContain('pat');
  expect(prepared.body.changes).toContainEqual(expect.objectContaining({ subject: { kind: 'person', id: 'pat' }, action: read,
    resource: expect.objectContaining({ type: 'device', id: 'A' }), before: expect.objectContaining({ effect: 'deny' }), after: expect.objectContaining({ effect: 'allow' }) }));
  await publish(prepared).expect(200);
  const recovery = await preview({ householdId, kind: 'restore', sourceRevision: original }).expect(200);
  await publish(recovery).expect(200);
  const revisionWithRead = original + 1;
  identity = ada;
  await preview({ householdId, kind: 'restore', sourceRevision: revisionWithRead }).expect(403);
});

it('rejects denied future inheritance and indirect self-elevation', async () => {
  denyRead();
  await preview(candidate(role('future', [], ['admin']))).expect(403);
});

it('rejects indirect self-elevation even when the viewer already has the leaf', async () => {
  change({ roles: [teacher, role('child', [], ['teacher'])], groups: [{ id: 'Staff', personIds: ['ada'] }],
    assignments: [assignment('staff', 'child', { kind: 'group', id: 'Staff' })] });
  await preview(candidate(role('teacher', [map, read]))).expect(403);
  await preview(candidate(role('teacher', [], ['admin']))).expect(403);
});

it('protects active assignment and child references, built-ins, household and harness roles', async () => {
  change({ assignments: [assignment('staff', 'teacher', { kind: 'group', id: 'Staff' })] });
  const retire = { householdId, kind: 'retireRole', roleId: 'teacher' };
  const retireAssigned = await preview(retire);
  expect(retireAssigned.status).toBe(409);
  change({ assignments: [], roles: [teacher, role('child', [], ['teacher'])] });
  await preview(retire).expect(409);
  const overwriteAdmin = await preview(candidate(role('admin', [map])));
  expect(overwriteAdmin.status).toBe(403);
  await preview(candidate(role('oculusDei', [map]))).expect(403);
  await preview({ ...candidate(role('other', [map])), householdId: 'other' }).expect(403);
  await preview(candidate(role('bad', ['admin.enter']))).expect(403);
  await preview(candidate({ ...role('bad', [map]), canChange: true })).expect(403);
  change({ roles: [teacher] });
  await publish(await preview(retire).expect(200)).expect(200);
  expect(current().roles).toEqual([]);
});


it('refuses adding a fixed source to an existing dynamic leaf when the grantor is denied', async () => {
  change({ roles: [{ ...role('teacher'), selectors: [{ serviceId: 'nfc', effects: ['read'], includeFuture: true }] }],
    assignments: [assignment('lens', 'teacher', { kind: 'service', id: 'Lens' })] });
  denyRead();
  await preview(candidate({ ...current().roles[0], direct: [read] })).expect(403);
});

it('keeps role edits inaccessible on the legacy mount', async () => {
  const legacy = express().use(express.json(), (req, _res, next) => { req.authIdentity = identity; req.householdId = householdId; next(); });
  legacy.use(mountAdministration(express.Router(), api, { includeCatalog: false }));
  await request(legacy).post('/preview').send({ candidate: candidate(role('copy', [map])), revision: current().revision }).expect(403);
  expect((await request(legacy).get('/').expect(200)).body).not.toHaveProperty('roles');
});


it('refuses to broaden a scoped grant or delegate over a target-specific denial', async () => {
  change({ grants: [...current().grants, { id: 'deny.target', action: read, scope: 'resource', effect: 'deny',
    grantee: { kind: 'person', id: 'ada' }, resource: { type: 'device', id: 'B' } }] });
  await preview(candidate(role('scoped', [read]))).expect(403);
  // A new action without an administrator default is only authorized for A.
  const fixed = { ...leaves[0], id: 'nfc.fixed', defaultRoles: [] };
  const previous = catalog.action;
  catalog.action = id => id === fixed.id ? { ...descriptors[0], id } : previous(id);
  leaves.push(fixed);
  try {
    change({ grants: [...current().grants, { id: 'allow.target', action: fixed.id, scope: 'resource', effect: 'allow',
      grantee: { kind: 'person', id: 'ada' }, resource: { type: 'device', id: 'A' } }] });
    await preview(candidate(role('scoped', [fixed.id]))).expect(403);
  } finally { leaves.pop(); }
});

it.each([
  { ...teacher, name: '' }, { ...teacher, parents: ['missing'] }, { ...teacher, parents: ['teacher'] },
  { ...teacher, direct: [map, map] }, { ...teacher, direct: ['unknown'] },
])('rejects structurally invalid role definitions', async invalid => {
  await preview(candidate(invalid)).expect(403);
});

it('checks targeted role denials even when a higher-priority self grant permits the same action', async () => {
  const resource = { type: 'device', id: 'B' };
  change({ grants: [...current().grants,
    { id: 'deny.admin.B', action: read, scope: 'resource', resource, effect: 'deny', mandatory: false,
      grantee: { kind: 'role', id: 'admin' } },
    { id: 'allow.ada.self', action: read, scope: 'self', effect: 'allow',
      grantee: { kind: 'person', id: 'ada' } },
  ] });
  const ctx = { ...identity, surface: 'browser' };
  const explain = ownerId => runtime.accessService.explain({ ctx, action: read, resource: { ...resource, householdId, ownerId } });
  expect((await explain(null)).matchedGrants.effect).toBe('deny');
  expect((await explain('ada')).matchedGrants.effect).toBe('allow');
  await preview(candidate(role('copy', [read]))).expect(403);
  const page = (await request(app).get('/').expect(200)).body;
  expect(page.roleActions).not.toContain(read);
});

it('authorizes and explains only the changed future selector paths, including fixed overlaps', async () => {
  const readSelector = { serviceId: 'nfc', effects: ['read', 'execute'], includeFuture: true };
  const sameReadSelector = { includeFuture: true, effects: ['execute', 'read'], serviceId: 'nfc' };
  const writeSelector = { serviceId: 'nfc', effects: ['write'], includeFuture: true };
  change({ roles: [{ ...teacher, selectors: [readSelector] }, role('child', [], ['teacher'])],
    assignments: [assignment('staff', 'child', { kind: 'group', id: 'Staff' })] });
  denyRead();
  const added = await preview(candidate({ ...current().roles[0], selectors: [sameReadSelector, writeSelector] })).expect(200);
  expect(added.body.diff.roleChanges).toContainEqual(expect.objectContaining({ roleId: 'child', added: [],
    addedFuture: [{ path: ['child', 'teacher'], ...writeSelector, actions: [map] }] }));
  expect(added.body.changes.map(change => change.action)).toEqual([map]);
  await publish(added).expect(200);
  expect(current().roles[0].selectors).toEqual([sameReadSelector, writeSelector]);
  const removed = await preview(candidate({ ...current().roles[0], selectors: [readSelector] })).expect(200);
  expect(removed.body.changes.map(change => change.action)).toEqual([map]);
  expect(removed.body.diff.roleChanges).toContainEqual(expect.objectContaining({ roleId: 'child', removed: [],
    removedFuture: [{ path: ['child', 'teacher'], ...writeSelector, actions: [map] }] }));
  await publish(removed).expect(200);
  expect(current().changes[0].actions).toEqual([map]);
});

it('refuses adding a future selector that overlaps an already fixed denied action', async () => {
  change({ roles: [role('teacher', [read])] });
  denyRead();
  const future = { serviceId: 'nfc', effects: ['read'], includeFuture: true };
  await preview(candidate({ ...current().roles[0], selectors: [future] })).expect(403);
});
