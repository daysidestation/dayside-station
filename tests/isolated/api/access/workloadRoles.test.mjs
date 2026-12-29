// @vitest-environment node
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createAccessFoundation } from '#composition/access/foundation.mjs';
import { createPolicyAdministration } from '#composition/access/policyAdministration.mjs';
import { dispatchContract, workloadPermission } from '#composition/access/contractDispatch.mjs';
import { nfcContracts, nfcDeviceBinding } from '#composition/access/deviceDispatch.mjs';
import { createWorkloads } from '#composition/access/workloads.mjs';
import { withRequestContext } from '#system/http/middleware/requestContext.mjs';
import { workloadScope, mountAdministration } from '../../../../__capabilities/iam/server/public.mjs';

const householdId = 'home';
const read = 'lens.read', remove = 'lens.remove';
const resource = { type: 'device', id: 'A' };
const subject = { kind: 'service', id: 'Lens' };
const role = { id: 'reader', name: 'Reader', direct: [read], parents: [] };
const actions = [read, remove].map(id => ({ id, resourceType: 'device', serviceId: 'lens', scope: 'household',
  callerKinds: ['account', 'service'], surfaces: ['browser', 'service'], proof: ['session', 'service'],
  sensitive: false, effects: [id === read ? 'read' : 'write'], defaultRoles: ['admin'], operations: [{ action: id, resolver: 'target' }] }));
const adminActions = ['admin.enter', 'grants.change'].map(id => ({ id, scope: 'household', authority: 'admin',
  callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] }));
const catalog = { permissions: () => actions, action: id => [...actions, ...adminActions].find(row => row.id === id),
  inventory: () => ({ actions: [...adminActions, ...actions], surfaces: [] }), contractOperation: row => row,
  contractResolver: id => id === 'nfc.device' ? nfcContracts.resolvers[id] : (_ctx, input) => ({ ...resource, id: input.id ?? resource.id, householdId }) };
let root, runtime, dataService, app, registry, credential, enrollment, effects, configService, expireAtBoundary, administration;
const path = '/api/v1/admin/access';
const current = () => runtime.policies.read(householdId);
const preview = candidate => request(app).post(path + '/preview').send({ revision: current().revision, candidate: { householdId, ...candidate } });
const publish = draft => request(app).post(path + '/activate').send({ revision: current().revision, digest: draft.body.digest });
const assign = { kind: 'assign', assignment: { id: 'lens.reader', roleId: role.id, subject, resource } };
function enroll(row = enrollment) { dataService.household.writeAtomic('auth/workloads', { entries: [row] }, householdId); }
// The server as a restart builds it: a fresh runtime over the saved files.
function start() {
  runtime = createAccessFoundation({ dataService, configService, catalog });
  const identity = { householdId, actor: { kind: 'account', id: 'ada' }, membership: runtime.directory.member(householdId, 'ada'),
    session: { id: 'session', authMethod: 'passkey', proofAt: Date.now() }, evidence: [{ kind: 'session', expiresAt: Date.now() + 60000 }] };
  runtime.routes = { isCurrent: () => true };
  runtime.eligibilityConflicts = () => false;
  runtime.sessionStore = { resolve: () => identity.session };
  registry = createWorkloads({ runtime, dataService, householdIds: () => ['home', 'other'] });
  app = express().use(express.json(), withRequestContext((req, _res, next) => { req.authIdentity = identity; req.householdId = householdId; next(); }));
  administration = createPolicyAdministration({ runtime, dataService, browserCutover: { surface: () => ({ enabledFor: () => false }) } });
  app.use(path, mountAdministration(express.Router(), administration));
  app.post('/invoke/:action/:id', async (req, res) => {
    const target = { ...resource, id: req.params.id, householdId };
    const verify = workloadScope(registry, householdId, req.get('Authorization'));
    const principal = await verify(req.params.action, target);
    if (!principal) return res.sendStatus(403);
    try {
      const descriptor = catalog.action(req.params.action);
      const ctx = { householdId, actor: { kind: principal.kind, id: principal.id },
        surface: 'service', evidence: [{ kind: principal.kind, expiresAt: Date.now() + 1000 }] };
      if (principal.kind === 'device') {
        ctx.deviceOwner = principal.owner;
        const device = runtime.nfcAssignmentDevices(householdId).find(row => row.principal.id === principal.id);
        if (device) ctx.nfcBinding = nfcDeviceBinding(device.principal);
      }
      let verifications = 0;
      const pinned = workloadPermission(principal, async (action, resource) => {
        if (++verifications === 2 && expireAtBoundary) enroll({ ...enrollment, expiresAt: Date.now() - 1 });
        return verify(action, resource);
      });
      await dispatchContract({
        catalog, accessService: runtime.accessService, ctx,
        key: { access: 'protected', action: descriptor.id, resolver: descriptor.operations[0].resolver,
          scope: 'household', resourceType: 'device' },
        input: { id: target.id, deviceId: target.id }, verifyPermission: pinned,
        invoke: () => effects.push(req.params.action),
      });
      res.sendStatus(200);
    } catch { res.sendStatus(403); }
  });
  return identity;
}
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'dayside-workload-roles-'));
  configService = { getDataDir: () => root, getHouseholdPath: (path, id) => join(root, id, path),
    getAllHouseholdIds: () => ['home', 'other'], householdExists: id => ['home', 'other'].includes(id) };
  dataService = new DataService({ configService });
  dataService.system.writeAtomic('auth/home-registry', { schema: 'dayside-homes/v1', revision: 1, homes: [
    { householdId, primary: true, personIds: ['ola', 'ada', 'pat'] }, { householdId: 'other', primary: false, personIds: [] },
  ] });
  runtime = createAccessFoundation({ dataService, configService, catalog });
  runtime.memberships.write(householdId, { householdId, schema: 'household-memberships/v1', revision: 1,
    members: ['ola', 'ada', 'pat'].map(personId => ({ householdId, personId, accountId: personId, storageKey: personId,
      ageClass: 'adult', active: true, revision: 1, roles: personId === 'ola' ? ['owner', 'admin'] : personId === 'ada' ? ['admin'] : ['member'] })) });
  runtime.policies.activate(householdId, 0, { roles: [role],
    grants: adminActions.map(({ id }) => ({ id, action: id, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' } })) });
  const identity = start();
  enrollment = { ...subject, category: 'agent', label: 'Limited agent', credentialId: 'lens-secret-id',
    usages: ['lens'], grants: [read, remove].map(action => ({ id: action, action, grantee: subject, scope: 'resource', resource })),
    expiresAt: Date.now() + 60000, secret: 'never-display' };
  enroll();
  credential = (await registry.issue({ ctx: identity, householdId, credentialId: enrollment.credentialId })).credential;
  effects = [];
  expireAtBoundary = false;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const invoke = (action, id = resource.id) => request(app).post('/invoke/' + action + '/' + id).set('Authorization', credential);

it('limited agent loses next call with the same credential', async () => {
  const inspected = (await request(app).get(path).expect(200)).body;
  const subjects = inspected.subjects;
  expect(subjects).toContainEqual(expect.objectContaining({ ...subject, category: 'agent', limits: expect.arrayContaining([read, remove]) }));
  expect(JSON.stringify(inspected)).not.toContain(credential);
  expect(JSON.stringify(inspected)).not.toContain(enrollment.credentialId);
  expect(JSON.stringify(inspected)).not.toContain('never-display');
  const draft = await preview(assign).expect(200);
  expect(draft.headers['x-request-id']).toBeTruthy();
  expect(draft.body.changes[0].after.effect).toBe('allow');
  expect(draft.body.changes[0].after.access).toBe('conditional');
  expect(effects).toHaveLength(0);
  await publish(draft).expect(200);
  const saved = current();
  expect((await request(app).get(path).expect(200)).body.assignments[0]).toMatchObject({ available: true });
  const selection = { subject, action: read, resource: { ...resource, householdId }, revision: saved.revision };
  const explained = await request(app).post(path + '/effective').send(selection).expect(200);
  const revokePreview = await preview({ kind: 'revoke', assignmentId: assign.assignment.id }).expect(200);
  expect(explained.body).toEqual(revokePreview.body.changes[0].before.effective);
  expect(explained.body).toMatchObject({ effect: 'deny', conditional: true, unmetConditions: ['service'],
    roleSources: [expect.objectContaining({ paths: [[role.id]], source: { kind: 'assignment', id: assign.assignment.id } })] });
  expect(effects).toEqual([]);
  const allowed = await invoke(read);
  const denied = await invoke(remove);
  await invoke(read, 'B').expect(403);
  await preview({ kind: 'saveRole', role: { ...role, direct: [read, remove] } }).expect(403);
  await preview({ kind: 'saveRole', role: { ...role, parents: ['admin'] } }).expect(403);
  await publish(await preview({ kind: 'revoke', assignmentId: assign.assignment.id }).expect(200)).expect(200);
  const revoked = await invoke(read);
  expect([allowed.status, denied.status, revoked.status]).toEqual([200, 403, 403]);
  expect(effects).toHaveLength(1);
  await publish(await preview({ kind: 'restore', sourceRevision: saved.revision }).expect(200)).expect(200);
  enroll({ ...enrollment, expiresAt: Date.now() - 1 });
  await invoke(read).expect(403);
  expect((await request(app).get(path).expect(200)).body.assignments[0]).toMatchObject({ available: false });
  await publish(await preview({ kind: 'revoke', assignmentId: assign.assignment.id }).expect(200)).expect(200);
  await preview({ kind: 'restore', sourceRevision: saved.revision }).expect(403);
});

// Enrolls beside the agent, so both have to stay apart in what the administrator sees.
async function secondWorkload(entry, action, assignmentId) {
  const issuer = start();
  const save = (row = entry) => dataService.household.writeAtomic('auth/workloads', { entries: [enrollment, ...(row ? [row] : [])] }, householdId);
  save();
  const token = (await registry.issue({ ctx: issuer, householdId, credentialId: entry.credentialId })).credential;
  const actor = { kind: entry.kind, id: entry.id };
  const assignment = { id: assignmentId, roleId: action === read ? role.id : 'phone-reader', subject: actor, resource };
  const inspect = async () => (await request(app).get(path).expect(200)).body;
  const listed = async () => (await inspect()).assignments.find(row => row.id === assignmentId);
  const call = (id = resource.id) => request(app).post('/invoke/' + action + '/' + id).set('Authorization', token);
  return { token, actor, save, inspect, listed, call, grant: { kind: 'assign', assignment } };
}

async function expectBoundedAndRevocable(entry, workload, action) {
  const { token, actor, save, inspect, listed, call, grant } = workload;
  const seen = await inspect();
  expect(seen.subjects.filter(row => row.id === entry.id && row.kind === entry.kind)).toEqual([
    { ...actor, label: entry.label, category: entry.kind, limits: [action],
      targets: [expect.objectContaining({ ...resource, actions: [action] })] }]);
  expect(seen.subjects).toContainEqual(expect.objectContaining({ ...subject, category: 'agent' }));
  // Without the role, the credential alone opens nothing.
  await call().expect(403);
  await preview({ ...grant, assignment: { ...grant.assignment, resource: { ...resource, id: 'B' } } }).expect(403);
  await publish(await preview(grant).expect(200)).expect(200);
  await call().expect(200);
  await call('B').expect(403);
  // Unknown, disabled and stale: never shown as usable, never usable, never assignable.
  const other = { ...grant, assignment: { ...grant.assignment, id: 'another' } };
  for (const row of [null, { ...entry, enabled: false }, { ...entry, expiresAt: Date.now() - 1 }]) {
    save(row);
    expect(await listed()).toMatchObject({ available: false });
    expect((await inspect()).subjects.some(row => row.id === entry.id && row.kind === entry.kind)).toBe(false);
    await call().expect(403);
    await preview(other).expect(403);
  }
  save();
  expect(await listed()).toMatchObject({ available: true });
  await call().expect(200);
  const revoke = await preview({ kind: 'revoke', assignmentId: grant.assignment.id }).expect(200);
  const whole = JSON.stringify([await inspect(), revoke.body]);
  for (const hidden of [token, entry.credentialId, entry.secret, enrollment.credentialId, enrollment.secret]) expect(whole).not.toContain(hidden);
  await publish(revoke).expect(200);
  expect(await listed()).toBeUndefined();
  await call().expect(403);
  expect(effects).toEqual([action, action]);
}

it('an enrolled service shows its limits, hides its credential and loses its next call on revoke', async () => {
  const actor = { kind: 'service', id: 'Doorbell' };
  const entry = { ...actor, label: 'Door chime', credentialId: 'chime-key', secret: 'chime-secret', usages: ['lens'],
    grants: [{ id: read, action: read, grantee: actor, scope: 'resource', resource }] };
  await expectBoundedAndRevocable(entry, await secondWorkload(entry, read, 'chime.reader'), read);
});

it('an enrolled device shows its limits, hides its credential and loses its next call on revoke', async () => {
  const actor = { kind: 'device', id: 'A' };
  const action = { ...actions[0], id: 'nfc.tags.read', serviceId: 'nfc', callerKinds: ['account', 'device'],
    proof: ['session', 'device'], relationship: 'device-owner', operations: [{ action: 'nfc.tags.read', resolver: 'nfc.device' }] };
  const entry = { ...actor, label: 'Enrolled phone', credentialId: 'phone-key', secret: 'phone-secret', ownerPersonId: 'pat', usages: ['phone-inbox'],
    grants: [{ id: action.id, action: action.id, grantee: actor, scope: 'resource', resource }] };
  actions.push(action);
  try {
    const workload = await secondWorkload(entry, action.id, 'phone.reader');
    configService.getHouseholdAuth = () => ({ A: { token: workload.token } });
    configService.getHouseholdDevices = () => ({ devices: { A: { owner: 'pat', nfc_admin: true, content_control: { provider: 'phone-inbox' } } } });
    runtime.policies.activate(householdId, current().revision, { ...current(),
      roles: [role, { id: 'phone-reader', name: 'Phone reader', direct: [action.id], parents: [] }],
      grants: [...current().grants, { id: 'owner.read', action: action.id, grantee: { kind: 'person', id: 'pat' },
        scope: 'resource', resource, effect: 'allow' }] });
    await expectBoundedAndRevocable(entry, workload, action.id);
  } finally { actions.pop(); }
});

it.each(['lens', 'nfc'])('a limited agent stays limited when a release adds an action to its %s service', async service => {
  const held = service + '.read', tune = service + '.tune';
  const installed = actions.length;
  const limited = { ...role, direct: [held] };
  try {
    if (held !== read) {
      // The agent already works with this service before the release.
      actions.push({ ...actions[0], id: held, serviceId: service, operations: [{ action: held, resolver: 'target' }] });
      const identity = start();
      enrollment = { ...enrollment, credentialId: service + '-agent', usages: [service], grants: [{ id: held, action: held, grantee: subject, scope: 'resource', resource }] };
      enroll();
      credential = (await registry.issue({ ctx: identity, householdId, credentialId: enrollment.credentialId })).credential;
      await publish(await preview({ kind: 'saveRole', role: limited }).expect(200)).expect(200);
    }
    await publish(await preview(assign).expect(200)).expect(200);
    await invoke(held).expect(200);
    const saved = current();
    actions.push({ ...actions[1], id: tune, serviceId: service, operations: [{ action: tune, resolver: 'target' }] });
    const identity = start();
    // The administrator's built-in role gains it without an edit. The agent's role does not.
    const roles = (await request(app).get(path).expect(200)).body.roles;
    expect(roles.find(row => row.id === 'admin').direct).toContain(tune);
    expect(roles.find(row => row.id === role.id).direct).toEqual([held]);
    expect(current()).toEqual(saved);
    await invoke(tune).expect(403);
    await invoke(remove).expect(403);
    await invoke(held).expect(200);
    // Even a key that lists the new action does not replace the role it lacks.
    enrollment = { ...enrollment, credentialId: service + '-wider', grants: [...enrollment.grants,
      { id: tune, action: tune, grantee: subject, scope: 'resource', resource }] };
    enroll();
    credential = (await registry.issue({ ctx: identity, householdId, credentialId: enrollment.credentialId })).credential;
    const target = { ...resource, householdId };
    expect(await workloadScope(registry, householdId, credential)(tune, target)).toBeTruthy();
    await invoke(tune).expect(403);
    expect(effects).toEqual([held, held]);
  } finally { actions.length = installed; }
});

it('refuses a scope change, stale enrollment and an unverified actor kind', async () => {
  await preview({ ...assign, assignment: { ...assign.assignment, resource: null } }).expect(403);
  await preview({ ...assign, assignment: { ...assign.assignment, resource: { ...resource, id: 'B' } } }).expect(403);
  await preview({ ...assign, assignment: { ...assign.assignment, subject: { ...subject, kind: 'device' } } }).expect(403);
  const draft = await preview(assign).expect(200);
  enroll({ ...enrollment, expiresAt: Date.now() - 1 });
  await publish(draft).expect(409);
});

it('revalidates enrollment at the effect boundary and keeps role editing disabled by default', async () => {
  await publish(await preview(assign).expect(200)).expect(200);
  expireAtBoundary = true;
  await invoke(read).expect(403);
  expect(effects).toEqual([]);
  app.use('/off', mountAdministration(express.Router(), administration, { includeCatalog: false }));
  const inspected = (await request(app).get('/off').expect(200)).body;
  expect(inspected).not.toHaveProperty('subjects');
  await request(app).post('/off/preview').send({ revision: current().revision,
    candidate: { householdId, kind: 'revoke', assignmentId: 'lens.reader' } }).expect(403);
});

it('requires the current exact credential and keeps independent device-owner and target checks', async () => {
  const exact = { kind: 'device', id: 'A' };
  const action = { ...actions[0], id: 'nfc.tags.read', serviceId: 'nfc', callerKinds: ['account', 'device'],
    proof: ['session', 'device'], relationship: 'device-owner', operations: [{ action: 'nfc.tags.read', resolver: 'nfc.device' }] };
  const deviceRole = { id: 'phone-reader', name: 'Phone reader', direct: [action.id], parents: [] };
  actions.push(action);
  try {
    const deviceEnrollment = { ...exact, credentialId: 'phone-key', ownerPersonId: 'pat', usages: ['phone-inbox'],
      grants: [{ id: 'phone.read', action: action.id, grantee: exact, scope: 'resource', resource }] };
    dataService.household.writeAtomic('auth/workloads', { entries: [enrollment, deviceEnrollment] }, householdId);
    const identity = { householdId, actor: { kind: 'account', id: 'ada' }, membership: runtime.directory.member(householdId, 'ada'),
      session: runtime.sessionStore.resolve(), evidence: [{ kind: 'session', expiresAt: Date.now() + 60000 }] };
    const phone = (await registry.issue({ ctx: identity, householdId, credentialId: deviceEnrollment.credentialId })).credential;
    configService.getHouseholdAuth = () => ({ A: { token: phone } });
    const configured = { owner: 'pat', nfc_admin: true, content_control: { provider: 'phone-inbox' } };
    configService.getHouseholdDevices = () => ({ devices: { A: configured } });
    runtime.policies.activate(householdId, current().revision, { ...current(), roles: [role, deviceRole],
      grants: [...current().grants, { id: 'owner.read', action: action.id, grantee: { kind: 'person', id: 'pat' },
        scope: 'resource', resource, effect: 'allow' }] });
    const deviceAssign = { kind: 'assign', assignment: { id: 'phone.reader', roleId: deviceRole.id, subject: exact, resource } };
    expect((await request(app).get(path).expect(200)).body.subjects).toContainEqual(expect.objectContaining({ ...exact, category: 'device', limits: [action.id] }));
    await publish(await preview(deviceAssign).expect(200)).expect(200);
    const call = () => request(app).post('/invoke/' + action.id + '/A').set('Authorization', phone);
    await call().expect(200);
    configured.nfc_admin = false;
    // The real NFC router independently checks nfc_admin. Here removal of the
    // current configured device binding exercises the shared pinned grant.
    configService.getHouseholdDevices = () => ({ devices: {} });
    await call().expect(403);
    configService.getHouseholdDevices = () => ({ devices: { A: configured } });
    configured.nfc_admin = true;
    runtime.policies.activate(householdId, current().revision, { ...current(), grants: current().grants.filter(row => row.id !== 'owner.read') });
    await call().expect(403);
  } finally { actions.pop(); }
});

it('refuses a new service credential with the same actor ID until explicitly regranted', async () => {
  await publish(await preview(assign).expect(200)).expect(200);
  const saved = current();
  const replacement = { ...enrollment, credentialId: 'replacement-lens' };
  enroll(replacement);
  const identity = { householdId, actor: { kind: 'account', id: 'ada' }, membership: runtime.directory.member(householdId, 'ada'),
    session: runtime.sessionStore.resolve(), evidence: [{ kind: 'session', expiresAt: Date.now() + 60000 }] };
  const next = (await registry.issue({ ctx: identity, householdId, credentialId: replacement.credentialId })).credential;
  await invoke(read).expect(403);
  await request(app).post('/invoke/' + read + '/A').set('Authorization', next).expect(403);
  await publish(await preview({ kind: 'revoke', assignmentId: assign.assignment.id }).expect(200)).expect(200);
  await preview({ kind: 'restore', sourceRevision: saved.revision }).expect(403);
});

it('does not delegate past the administrator’s exact resource ceiling', async () => {
  const snapshot = current();
  runtime.policies.activate(householdId, snapshot.revision, { ...snapshot,
    grants: [...snapshot.grants, { id: 'deny.ada.read', action: read, grantee: { kind: 'person', id: 'ada' },
      scope: 'resource', resource, effect: 'deny', mandatory: false }] });
  const inspected = (await request(app).get(path).expect(200)).body;
  const lens = inspected.subjects.find(row => row.kind === subject.kind && row.id === subject.id);
  expect(lens.targets.flatMap(row => row.actions)).not.toContain(read);
  await preview(assign).expect(403);
});

it('keeps disjoint credential scopes separate and refuses an action absent from the credential', async () => {
  const absent = 'lens.rename';
  actions.push({ ...actions[1], id: absent, operations: [{ action: absent, resolver: 'target' }] });
  try {
    const targetB = { ...resource, id: 'B' };
    const disjoint = { ...enrollment, credentialId: 'lens-disjoint',
      grants: enrollment.grants.map(grant => grant.action === remove ? { ...grant, resource: targetB } : grant) };
    enroll(disjoint);
    const identity = { householdId, actor: { kind: 'account', id: 'ada' }, membership: runtime.directory.member(householdId, 'ada'),
      session: runtime.sessionStore.resolve(), evidence: [{ kind: 'session', expiresAt: Date.now() + 60000 }] };
    credential = (await registry.issue({ ctx: identity, householdId, credentialId: disjoint.credentialId })).credential;
    const combined = { id: 'combined', name: 'Combined', direct: [read, remove], parents: [] };
    const remover = { id: 'remover', name: 'Remover', direct: [remove], parents: [] };
    const missing = { id: 'missing', name: 'Missing', direct: [absent], parents: [] };
    for (const definition of [combined, remover, missing]) {
      await publish(await preview({ kind: 'saveRole', role: definition }).expect(200)).expect(200);
    }
    const inspected = (await request(app).get(path).expect(200)).body;
    const lens = inspected.assignmentSubjects.find(row => row.kind === subject.kind && row.id === subject.id);
    expect(lens.limits).toEqual([read, remove]);
    expect(lens.targets).toEqual([
      { ...resource, label: 'A', actions: [read] },
      { ...targetB, label: 'B', actions: [remove] },
    ]);
    const assignment = (definition, target) => ({ kind: 'assign', assignment: {
      id: 'lens.' + definition.id, roleId: definition.id, subject, resource: target,
    } });
    expect(inspected.effectiveSubjects.find(row => row.kind === subject.kind && row.id === subject.id).actions).toEqual([
      { id: read, resources: [{ ...resource, label: 'A' }] },
      { id: remove, resources: [{ ...targetB, label: 'B' }] },
    ]);
    const revision = current().revision;
    for (const target of [resource, targetB]) {
      await preview(assignment(combined, target)).expect(403);
      await preview(assignment(missing, target)).expect(403);
    }
    expect(current().revision).toBe(revision);
    expect(current().assignments ?? []).toEqual([]);
    expect(effects).toEqual([]);

    // Each valid half remains independently delegable, with no cross-product.
    await publish(await preview(assignment(role, resource)).expect(200)).expect(200);
    await publish(await preview(assignment(remover, targetB)).expect(200)).expect(200);
    for (const [action, target, status] of [[read, resource, 200], [remove, targetB, 200],
      [read, targetB, 403], [remove, resource, 403], [absent, resource, 403]]) {
      await request(app).post(path + '/effective').send({ subject, action, resource: { ...target, householdId }, revision: current().revision }).expect(status);
    }
    expect(effects).toEqual([]);
    await invoke(read, 'A').expect(200);
    await invoke(remove, 'B').expect(200);
    await invoke(read, 'B').expect(403);
    await invoke(remove, 'A').expect(403);
    await invoke(absent, 'A').expect(403);
    await invoke(absent, 'B').expect(403);
    expect(effects).toEqual([read, remove]);
  } finally { actions.pop(); }
});
