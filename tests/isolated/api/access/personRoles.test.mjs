// @vitest-environment node
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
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
  resource: { type: 'device', id: null, householdId }, editable: true }));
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
  runtime.memberships.write('other', { householdId: 'other', schema: 'household-memberships/v1', revision: 1, members: [{
    householdId: 'other', personId: 'stranger', accountId: 'foreign-account', storageKey: 'stranger', ageClass: 'adult',
    active: true, revision: 1, roles: ['owner', 'admin'],
  }] });
  runtime.policies.activate(householdId, 0, { roles: [teacher, role('educator', [], ['teacher'])], groups: [{ id: 'Staff', personIds: ['pat'] }],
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

const saveGroup = personIds => ({ householdId, kind: 'saveGroup', group: { id: 'Staff', personIds } });
const groupGrant = { ...grant(), assignment: { ...grant().assignment, subject: { kind: 'group', id: 'Staff' }, id: 'staff.educator', roleId: 'educator' } };
const publishCandidate = async value => publish(await preview(value).expect(200)).expect(200);
const decide = id => runtime.accessService.explain({
  ctx: { householdId, actor: { kind: 'account', id }, surface: 'browser' },
  action: map, resource: { type: 'device', id: 'A', householdId, binding: 'enrollment-A' },
});

it('indirect self elevation refused including parent widening and restore', async () => {
  await publishCandidate(groupGrant);
  const selfJoin = await preview(saveGroup(['pat', 'ada']));
  expect(selfJoin.status).toBe(403);
  await publishCandidate(saveGroup(['pat', 'ola']));
  const elevated = current().revision;
  await publishCandidate(saveGroup(['pat']));
  identity = { ...identity, actor: { kind: 'account', id: 'ola' }, membership: runtime.directory.member(householdId, 'ola') };
  await preview({ householdId, kind: 'restore', sourceRevision: elevated }).expect(403);
  identity = { ...identity, actor: { kind: 'account', id: 'ada' }, membership: runtime.directory.member(householdId, 'ada') };
  change({ groups: [{ id: 'Staff', personIds: ['ada'] }], assignments: [{ ...current().assignments[0], subjectMembers: [{ personId: 'ada', accountId: 'ada' }] }] });
  await preview(candidate({ ...teacher, direct: [map, read] })).expect(403);
});

it('projects the verified household roster and denies owner authority mutation, nesting and foreign members', async () => {
  const roster = (await request(app).get(path).expect(200)).body.subjects;
  expect(runtime.directory.member('other', 'stranger').personId).toBe('stranger');
  expect(roster.map(s => s.id)).not.toContain('stranger');
  expect(roster.map(s => s.id)).not.toContain('foreign-account');
  expect(roster.map(s => s.id)).toContain('pat');
  const removeOwner = await preview({ householdId, kind: 'saveGroup', group: { id: 'Staff', personIds: [], roles: [], removeOwner: 'ola' } });
  expect(removeOwner.status).toBe(403);
  await preview(saveGroup(['stranger'])).expect(403);
  await preview(saveGroup(['Staff'])).expect(403);
  await publishCandidate(saveGroup(['pat', 'pat']));
  expect(current().groups[0].personIds).toEqual(['pat']);
  expect(runtime.directory.member(householdId, 'ola').roles).toContain('owner');
});

it('removes derived group sources while preserving direct grants and supports recovery', async () => {
  await publishCandidate(grant());
  const directSource = (await decide('pat')).matchedGrants.sources[0];
  await publishCandidate(groupGrant);
  const assigned = current().revision;
  expect((await decide('pat')).matchedGrants.sources).toHaveLength(2);
  const prepared = await preview(saveGroup([])).expect(200);
  expect(prepared.body.diff.groupChanges).toEqual([{ id: 'Staff', added: [], removed: ['pat'] }]);
  expect(prepared.body.changes[0].after.sources).toEqual([directSource]);
  expect(prepared.headers['x-request-id']).toBeTruthy();
  await publish(prepared).expect(200);
  const afterRemoval = (await decide('pat')).matchedGrants;
  expect(afterRemoval.sources).toEqual([directSource]);
  await publishCandidate({ householdId, kind: 'restore', sourceRevision: assigned });
  expect((await decide('pat')).matchedGrants.sources).toHaveLength(2);
});

it('keeps stale retained pins on a group edit and only pins newly approved members', async () => {
  await publishCandidate(groupGrant);
  const roster = runtime.directory.snapshot(householdId);
  runtime.memberships.write(householdId, { ...roster, revision: roster.revision + 1, members: roster.members.map(m =>
    m.personId === 'pat' ? { ...m, accountId: 'replacement-pat', revision: m.revision + 1 } : m) });
  await publishCandidate(saveGroup(['pat', 'ola']));
  expect(current().assignments[0].subjectMembers).toEqual([{ personId: 'pat', accountId: 'pat' }, { personId: 'ola', accountId: 'ola' }]);
  expect((await decide('replacement-pat')).matchedGrants.effect).toBe('deny');
  await publishCandidate(saveGroup(['ola']));
  expect(current().assignments[0].subjectMembers).toEqual([{ personId: 'ola', accountId: 'ola' }]);
});

it('grants ordinary built-in bundle leaves and leaves membership authority unchanged', async () => {
  await publishCandidate({ ...grant(), assignment: { ...grant().assignment, roleId: 'admin' } });
  expect((await decide('pat')).matchedGrants.effect).toBe('allow');
  expect(runtime.directory.member(householdId, 'pat').roles).toEqual(['member']);
  const denied = await runtime.accessService.explain({
    ctx: { householdId, actor: { kind: 'account', id: 'pat' }, surface: 'browser' },
    action: 'grants.change', resource: { type: 'policy', id: householdId, householdId },
  });
  expect(denied.effect).toBe('deny');
});

it('rejects child assignments, membership group collision and disabled authoring', async () => {
  const roster = runtime.directory.snapshot(householdId);
  runtime.memberships.write(householdId, { ...roster, revision: roster.revision + 1, members: roster.members.map(m =>
    m.personId === 'pat' ? { ...m, ageClass: 'child', groups: ['Family'], revision: m.revision + 1 } : m) });
  await preview(grant()).expect(403);
  await preview({ householdId, kind: 'saveGroup', group: { id: 'policy.Children', personIds: ['pat'] } }).expect(403);
  await preview({ householdId, kind: 'saveGroup', group: { id: 'Family', personIds: [] } }).expect(403);
  const result = await api.preview(identity, saveGroup([]), current().revision, { catalogAvailable: false });
  expect(result.status).toBe(403);
  const inspected = await api.inspect(identity, { catalogAvailable: false });
  expect(inspected.groups).toBeUndefined();
  expect(inspected.subjects).toBeUndefined();
});

it('refuses a stale group review after a membership revision changes', async () => {
  await publishCandidate(groupGrant);
  const prepared = await preview(saveGroup(['pat', 'ola'])).expect(200);
  const roster = runtime.directory.snapshot(householdId);
  runtime.memberships.write(householdId, { ...roster, revision: roster.revision + 1, members: roster.members.map(m =>
    m.personId === 'ola' ? { ...m, revision: m.revision + 1, accountId: 'replacement-ola' } : m) });
  const stale = await publish(prepared).expect(409);
  expect(stale.headers['x-request-id']).toBeTruthy();
  expect(stale.headers['x-request-id']).not.toBe(prepared.headers['x-request-id']);
  expect(current().groups[0].personIds).toEqual(['pat']);
});

it('requires new policy group IDs to use the policy namespace and preserves legacy edits', async () => {
  await preview({ householdId, kind: 'saveGroup', group: { id: 'Unprefixed', personIds: ['pat'] } }).expect(403);
  await publishCandidate({ householdId, kind: 'saveGroup', group: { id: 'policy.Team', personIds: ['pat'] } });
  await publishCandidate(saveGroup(['pat', 'ola']));
  expect(current().groups).toContainEqual({ id: 'policy.Team', personIds: ['pat'] });
  expect(current().groups).toContainEqual({ id: 'Staff', personIds: ['pat', 'ola'] });
});

it('refuses recovery that removes the acting account’s personal deny', async () => {
  const prior = current().revision;
  identity = { ...identity, actor: { kind: 'account', id: 'ola' }, membership: runtime.directory.member(householdId, 'ola') };
  await publishCandidate({ householdId, personId: 'ada', action: map, effect: 'deny' });
  expect((await decide('ada')).matchedGrants.effect).toBe('deny');
  identity = { ...identity, actor: { kind: 'account', id: 'ada' }, membership: runtime.directory.member(householdId, 'ada') };
  await preview({ householdId, kind: 'restore', sourceRevision: prior }).expect(403);
  expect((await decide('ada')).matchedGrants.effect).toBe('deny');
});

it('projects only runtime-eligible sources and retains unavailable assignments for revocation', async () => {
  await publishCandidate(grant());
  await publishCandidate(groupGrant);
  const raw = current().assignments;
  const invalidGroup = { ...assignment('legacy.scoped.group', 'teacher', { kind: 'group', id: 'Staff' }), targetBinding: 'enrollment-A' };
  const invalidBuiltIn = assignment('legacy.admin.group', 'admin', { kind: 'group', id: 'Staff' });
  change({ assignments: [...raw, invalidGroup, invalidBuiltIn] });
  const before = (await request(app).get(path).expect(200)).body;
  expect(before.directAssignments.map(row => row.id)).toEqual(['pat.teacher']);
  expect(before.derivedAssignments.map(row => row.id)).toEqual(['staff.educator']);
  expect(before.unavailableAssignments.map(row => row.id)).toEqual(['legacy.scoped.group', 'legacy.admin.group']);
  const roster = runtime.directory.snapshot(householdId);
  runtime.memberships.write(householdId, { ...roster, revision: roster.revision + 1, members: roster.members.map(m =>
    m.personId === 'pat' ? { ...m, accountId: 'replacement-pat', revision: m.revision + 1 } : m) });
  const after = (await request(app).get(path).expect(200)).body;
  expect(after.directAssignments).toEqual([]);
  expect(after.derivedAssignments).toEqual([]);
  expect(after.unavailableAssignments.map(row => row.id)).toEqual(['pat.teacher', 'staff.educator', 'legacy.scoped.group', 'legacy.admin.group']);
  expect(after.assignments.every(row => row.available === false)).toBe(true);
  await publishCandidate({ householdId, kind: 'revoke', assignmentId: 'pat.teacher' });
  expect(current().assignments.map(row => row.id)).not.toContain('pat.teacher');
});

it('marks verified direct and group grants unavailable when a recipient ceases to be adult', async () => {
  await publishCandidate(grant());
  await publishCandidate(groupGrant);
  const roster = runtime.directory.snapshot(householdId);
  runtime.memberships.write(householdId, { ...roster, revision: roster.revision + 1, members: roster.members.map(m =>
    m.personId === 'pat' ? { ...m, ageClass: 'teen', revision: m.revision + 1 } : m) });
  const inspected = (await request(app).get(path).expect(200)).body;
  expect(inspected.directAssignments).toEqual([]);
  expect(inspected.derivedAssignments).toEqual([]);
  expect(inspected.unavailableAssignments.map(row => row.id)).toEqual(['pat.teacher', 'staff.educator']);
});

it('keeps nonlocal account assignments without a local availability claim and identifies stale local pins', async () => {
  const external = { ...assignment('external.teacher', 'teacher', { kind: 'account', id: 'foreign-account' }),
    subjectHomeId: 'other', subjectPersonId: 'stranger', targetBinding: 'enrollment-A' };
  const staleLocal = { ...assignment('stale.local', 'teacher', { kind: 'account', id: 'pat' }),
    subjectPersonId: 'ada' };
  change({ assignments: [external, staleLocal] });
  const inspected = (await request(app).get(path).expect(200)).body;
  expect(inspected.assignments.find(row => row.id === external.id)).not.toHaveProperty('available');
  expect(inspected.assignments.find(row => row.id === staleLocal.id)).toMatchObject({ available: false });
  expect(inspected.unavailableAssignments.map(row => row.id)).toEqual([staleLocal.id]);
  expect(inspected.directAssignments).toEqual([]);
});
