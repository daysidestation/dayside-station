import { it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createAdministration, mountAdministration, previewBindings } from '../../../../__capabilities/iam/server/public.mjs';

it('blocks a stale entitlement period before publication validation', () => {
  const bindings = { validateCandidate: vi.fn() };
  expect(previewBindings({ candidate: {}, roster: [], bindings,
    period: { kind: 'day', id: '2026-12-16' }, currentPeriod: { kind: 'day', id: '2026-12-17' },
  })).toEqual({ ok: false, reason: 'period_changed' });
  expect(bindings.validateCandidate).not.toHaveBeenCalled();
});

import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { createAuthorization } from '../../../../__capabilities/authorization/server/public.mjs';
import { sensitiveBrowserAccess } from '#api/middleware/sensitiveBrowserAccess.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { ConfigService } from '#system/config/ConfigService.mjs';
import { createScopedAuthRuntime } from '#composition/access/scopedAuth.mjs';

// This fixture starts with an authenticated session. It never enrolls a factor.
vi.mock('#adapters/auth/NodeFactorVerifier.mjs', () => ({ NodeFactorVerifier: class {} }));
import { mkdirSync, writeFileSync } from 'node:fs';

function mountAssignments({ runtime, api, path, householdId, guard, identityForRequest }) {
  return captureExpressAssembly({ Router: express.Router, catalog: runtime.catalog,
    policyRuntime: () => ({ runtime, primary: 'primary', enforce: true }), assemble() {
      const server = express();
      server.use(express.json(), (req, res, next) => { req.authIdentity = identityForRequest(); req.householdId = householdId; next(); });
      if (guard) server.use('/api/v1', sensitiveBrowserAccess({ scopedAuth: runtime, installationHousehold: 'primary',
        appRoutes: { admin: ['admin/*'] }, sessionCurrent: runtime.routes.isCurrent,
        browserCutover: { surface: () => ({ enabledFor: () => true, captureAvailability: () => () => {} }) },
      }));
      server.use('/api/v1', permissionGate({ requireAdmission: true, appRoutes: { admin: ['admin/*'] },
        inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }));
      server.use(path, mountAdministration(express.Router(), api));
      return server;
    } });
}

const assignmentCases = [['primary', false], ['secondary', false], ['secondary', true]];
it.each(assignmentCases)('stages a household assignment without policy writes (%s, browser guard %s)', async (householdId, guard) => {
  const root = mkdtempSync(join(tmpdir(), 'assignment-'));
  try {
    let now = 100;
    const otherId = householdId === 'primary' ? 'secondary' : 'primary';
    const configService = new ConfigService({
      system: { dataDir: root, defaultHouseholdId: 'primary' },
      households: {
        [householdId]: { devices: { devices: { tv: { type: 'smart-tv', location: 'lounge' },
          disabled: { location: 'closed', enabled: false } } } },
        [otherId]: { devices: { devices: { foreign: { type: 'smart-tv', location: 'elsewhere' } } } },
      },
    });
    const dataService = new DataService({ configService });
    for (const name of ['family', 'kids', 'both', 'archive/retired']) dataService.household.writeAtomic('content-filter/profiles/' + name, { name }, householdId);
    dataService.household.writeAtomic('content-filter/profiles/foreign', { name: 'foreign' }, otherId);
    mkdirSync(join(root, householdId, 'state-gates'));
    const activePolicyCandidate = { policyRevision: 2, digest: 'v2',
      gates: { gate: { periodKinds: ['interval'] } },
      entitlements: { custom: { capabilityId: 'custom', gateId: 'gate', failurePosture: 'fail_closed' } } };
    const period = { kind: 'interval', id: 'today' };
    const saveGraph = () => writeFileSync(join(root, householdId, 'state-gates/current.json'), JSON.stringify({
      schema: 'dayside.state-gates-state/v2', projection: { activePolicyCandidate,
        decisions: [{ capabilityId: 'custom', period: { ...period, startsAt: 0, endsAt: 200 } }] },
    }));
    saveGraph();
    const members = ['alice', 'bob', 'inactive'].map(personId => ({
      householdId, personId, storageKey: personId, accountId: personId, active: personId !== 'inactive', revision: 1,
      roles: personId === 'inactive' ? ['removed'] : ['admin', 'member'], ageClass: 'adult',
    }));
    const roster = { schema: 'household-memberships/v1', householdId, revision: 1, members };
    dataService.system.writeAtomic('auth/home-registry', { schema: 'dayside-homes/v1', revision: 1, homes: [
      { householdId, primary: householdId === 'primary', personIds: members.map(row => row.personId) },
      { householdId: otherId, primary: otherId === 'primary', personIds: ['foreign'] },
    ] });
    const { catalog, policies, bindings, directory, memberships } = createScopedAuthRuntime({
      configService, dataService, enabledHouseholds: ['primary', 'secondary'], logger: {}, clock: () => now,
    });
    memberships.write(householdId, roster);
    const action = 'piano.read';
    const grants = ['admin.enter', 'grants.change'].map(id => ({ id, action: id, scope: 'household', effect: 'allow',
      grantee: { kind: 'role', id: 'admin' } }));
    const original = { id: 'home-rule', action, target: { kind: 'role', id: 'member' }, profileId: 'family' };
    const tv = { ...original, id: 'tv-rule', profileId: 'kids', resource: { type: 'device', id: 'tv' } };
    const candidateFor = selector => ({ householdId, groupProfiles: [], bindings: [{ ...original, ...selector }] });
    for (const [kind, allowed, foreign, disabled] of [['device', 'tv', 'foreign', 'disabled'], ['room', 'lounge', 'elsewhere', 'closed']]) {
      for (const field of ['target', 'resource']) {
        const candidate = id => candidateFor({ [field]: { [field === 'target' ? 'kind' : 'type']: kind, id } });
        expect(bindings.validateCandidate(candidate(allowed))).toEqual([]);
        for (const id of [foreign, disabled]) expect(bindings.validateCandidate(candidate(id))).toMatchObject([{ field: 'bindings[0].' + field }]);
      }
    }
    policies.activate(householdId, 0, { grants, bindings: [original, tv] });
    const descriptor = catalog.action('grants.change');
    const consume = vi.fn(() => true);
    const audit = vi.fn(() => 'receipt');
    const accessService = new AccessService({ catalog: {
      action: id => id === descriptor.id ? { ...descriptor, checks: ['once'] } : catalog.action(id),
      projection: (...args) => catalog.projection(...args),
    },
      policies, memberships: directory, clock: () => now, audit,
      domains: { once: { check: () => ({ effect: 'allow', reason: 'approved', consume }) } } });
    let sessionCurrent = true;
    const api = createAdministration({ catalog, bindings, policies, directory, accessService, audit,
      actions: () => [], services: () => [], history: () => [], current: () => sessionCurrent, clock: () => now });
    const actor = { householdId, actor: { kind: 'account', id: 'alice' }, membership: members[0],
      session: { id: 's', authMethod: 'passkey', proofAt: 1 }, evidence: [{ kind: 'session', ref: 's', expiresAt: 1000 }] };
    let identity = actor;
    const runtime = { catalog, directory, accessService,
      authorization: ports => createAuthorization({ catalog, accessService, ...ports }),
      routes: { enabledFor: () => true, isCurrent: () => sessionCurrent },
      sessionStore: { resolve: () => sessionCurrent } };
    const path = '/api/v1/admin/access';
    const { result: app } = await mountAssignments({ runtime, api, path, householdId, guard, identityForRequest: () => identity });
    const page = (await request(app).get(path).expect(200)).body;
    expect(page.bindingCatalog).toMatchObject({ profiles: ['both', 'family', 'kids'], roles: ['admin', 'member'],
      people: ['alice', 'bob'], entitlements: [{ capabilityId: 'custom', failurePosture: 'fail_closed', periods: [period] }] });
    audit.mockClear();
    // The outer sensitive browser guard always audits application entry.
    // A preview itself must produce neither a grants.change audit nor a policy write.
    function expectNoMutationAudit() {
      if (!guard) expect(audit).not.toHaveBeenCalled();
      else {
        expect(audit).toHaveBeenCalled();
        expect(audit.mock.calls.every(([event]) => event.action === 'admin.enter')).toBe(true);
      }
    }
    const write = vi.spyOn(dataService.household, 'writeAtomic');
    const stage = (operation, expectedRevision = 1) => request(app).post(path + '/preview').send({ operation, expectedRevision });
    const publish = (digest, expectedRevision = 1) => request(app).post(path + '/activate').send({ digest, expectedRevision });
    identity = { ...actor, householdId: 'other' };
    await request(app).get(path).expect(403);
    await stage({ kind: 'remove', bindingId: tv.id }).expect(403);
    identity = actor;
    const binding = { id: 'personal', action, target: { kind: 'person', id: 'bob' }, profileId: 'kids' };
    const add = row => ({ kind: 'add', bindingId: row.id, binding: row });
    for (const change of [{ target: { kind: 'person', id: 'foreign' } }, { target: { kind: 'person', id: 'inactive' } },
      { target: { kind: 'role', id: 'removed' } }, { target: { kind: 'role', id: 'admin' } }, { profileId: 'foreign' },
      { action: 'installation.assign' }, { resource: { type: 'device', id: 'foreign' } }]) {
      await stage(add({ ...binding, ...change })).expect(403);
    }
    const entitlement = { id: 'gate', action, target: binding.target, requiredEntitlement: 'custom' };
    await stage(add(entitlement)).expect(403);
    const gated = (await stage(add({ ...entitlement, period })).expect(200)).body;
    expect(gated.decisions.find(row => row.personId === 'bob').after.requirements[0]).toMatchObject({ period, requiredEntitlement: 'custom' });
    expectNoMutationAudit();
    expect(write).not.toHaveBeenCalled();
    expect(consume).not.toHaveBeenCalled();
    now = 200;
    await publish(gated.digest).expect(409);
    now = 100;
    activePolicyCandidate.digest = 'changed';
    saveGraph();
    await publish(gated.digest).expect(409);
    audit.mockClear();
    const removal = (await stage({ kind: 'remove', bindingId: tv.id }).expect(200)).body;
    expect(removal.decisions[0]).toMatchObject({ before: { profileId: 'kids' }, after: { profileId: 'family' } });
    const group = { profiles: ['family', 'kids'], use: 'both' };
    await stage({ kind: 'add', group: { ...group, use: 'foreign' } }).expect(403);
    await stage({ kind: 'add', group }).expect(200);
    const draft = (await stage(add(binding)).expect(200)).body;
    expect(draft.decisions.find(row => row.personId === 'bob')).toMatchObject({ before: { profileId: 'family' }, after: { profileId: 'kids' } });
    expectNoMutationAudit();
    identity = { ...actor, session: { ...actor.session, id: 's2' } };
    await publish(draft.digest).expect(409);
    identity = { ...actor, actor: { kind: 'account', id: 'bob' }, membership: members[1] };
    await publish(draft.digest).expect(409);
    identity = actor;
    sessionCurrent = false;
    await publish(draft.digest).expect(guard ? 401 : 403);
    await stage(add(binding)).expect(guard ? 401 : 403);
    sessionCurrent = true;
    expect(write).not.toHaveBeenCalled();
    memberships.write(householdId, { ...roster, revision: 2 });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith('auth/memberships', expect.anything(), householdId);
    write.mockClear();
    await publish(draft.digest).expect(409);
    const fresh = (await stage(add(binding)).expect(200)).body;
    policies.activate(null, 0, { grants: [] });
    await publish(fresh.digest).expect(409);
    expect(write).not.toHaveBeenCalled();
    expect(consume).not.toHaveBeenCalled();
    const accepted = (await stage(add(binding)).expect(200)).body;
    await publish(accepted.digest).expect(200, { revision: 2 });
    expect(consume).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(policies.read(householdId).bindings).toEqual([original, tv, binding]);
    await publish(removal.digest, 2).expect(409);
    await publish(accepted.digest).expect(409);
    await stage(add(binding), 1).expect(409);
    const grouped = (await stage({ kind: 'add', group }, 2).expect(200)).body;
    await publish(grouped.digest, 2).expect(200, { revision: 3 });
    expect(policies.read(householdId)).toMatchObject({ groupProfiles: [group], grants, bindings: [original, tv, binding] });
    const changed = { ...binding, profileId: 'both' };
    const replacement = (await stage({ kind: 'replace', bindingId: binding.id, binding: changed }, 3).expect(200)).body;
    expect(replacement.diff).toMatchObject({ before: binding, after: changed });
    await publish(replacement.digest, 3).expect(200, { revision: 4 });
    const remove = (await stage({ kind: 'remove', bindingId: tv.id }, 4).expect(200)).body;
    await publish(remove.digest, 4).expect(200, { revision: 5 });
    const floor = { id: 'floor', target: binding.target, action, floorProfileId: 'family' };
    const withFloor = (await stage(add(floor), 5).expect(200)).body;
    expect(withFloor.decisions[1].after).toMatchObject({ effect: 'deny', reason: 'audience_profile_conflict',
      matchedBindingIds: ['floor', 'home-rule', 'personal'] });
    const acceptedFloor = { ...floor, floorProfileId: 'both' };
    const approveFloor = (await stage(add(acceptedFloor), 5).expect(200)).body;
    await publish(approveFloor.digest, 5).expect(200, { revision: 6 });
    const gate = { ...entitlement, period };
    const withGate = (await stage(add(gate), 6).expect(200)).body;
    await publish(withGate.digest, 6).expect(200, { revision: 7 });
    expect(policies.read(householdId)).toMatchObject({ groupProfiles: [group], grants, bindings: [original, changed, acceptedFloor, gate] });
    const resolved = bindings.resolve({ ctx: { householdId, participants: [{ person: { kind: 'user', id: 'bob' } }] }, action });
    expect(resolved).toMatchObject({ effect: 'allow', profileId: 'both',
      requirements: [{ requiredEntitlement: 'custom', period, personId: 'bob' }] });
    const removeGate = (await stage({ kind: 'remove', bindingId: gate.id }, 7).expect(200)).body;
    const replaceGate = (await stage({ kind: 'replace', bindingId: gate.id,
      binding: { id: gate.id, target: gate.target, action, profileId: 'both' } }, 7).expect(200)).body;
    now = 200;
    await publish(removeGate.digest, 7).expect(409);
    await publish(replaceGate.digest, 7).expect(409);
    expect(policies.read(householdId).revision).toBe(7);
    expect(policies.read(otherId).revision).toBe(0);
    expect(write).toHaveBeenCalledTimes(6);
    expect(consume).toHaveBeenCalledTimes(6);
    const reviewedAgain = (await stage({ kind: 'remove', bindingId: gate.id }, 7).expect(200)).body;
    expect(reviewedAgain.digest).not.toBe(removeGate.digest);
    await publish(reviewedAgain.digest, 7).expect(200, { revision: 8 });
    expect(write).toHaveBeenCalledTimes(7);
    expect(consume).toHaveBeenCalledTimes(7);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it.each(['primary', 'secondary'])('Preview and publish policy (%s)', async householdId => {
  const member = personId => ({ householdId, personId, accountId: personId, roles: ['admin'], ageClass: 'adult', active: true });
  const actor = { householdId, membership: member('alice'), actor: { kind: 'account', id: 'alice' },
    session: { authMethod: 'passkey', proofAt: 1 } };
  let policy = { revision: 1, grants: [] };
  let current = true;
  const activate = vi.fn((id, revision, candidate) => {
    expect(id).toBe(householdId);
    return policy = { ...candidate, revision: revision + 1 };
  });
  const api = createAdministration({
    policies: { readForDecision: () => policy, activate }, audit: vi.fn(() => 'receipt'),
    directory: { member: (_, id) => member(id), forAccount: (_, id) => member(id), snapshot: () => ({ members: [actor.membership, member('bob')] }) },
    accessService: { runAuthorized: async ({ revalidate }, effect) => {
      if (!await revalidate()) throw Error();
      return effect();
    } },
    current: () => current, actions: () => [{ id: 'finance.enter', scope: 'household', editable: true, resource: { type: 'app', id: 'finance', householdId } }], clock: () => 10,
    services: () => [], history: () => [],
  });
  const candidate = { householdId, personId: 'bob', action: 'finance.enter', effect: 'allow' };
  const app = express();
  app.use(express.json(), (req, res, next) => {
    req.authIdentity = actor;
    req.householdId = householdId;
    next();
  }, mountAdministration(express.Router(), api));
  const page = await request(app).get('/').expect(200);
  expect(page.body.householdId).toBe(householdId);
  await request(app).post('/preview').send({ revision: 1, candidate: { ...candidate, householdId: 'foreign' } }).expect(403);
  const { digest, diff } = await api.preview(actor, candidate, 1);
  expect(diff.after.effect).toBe('allow');
  const previewWrites = activate.mock.calls.length;
  const foreign = await api.preview(actor, { ...candidate, householdId: 'foreign' }, 1);
  current = false;
  expect((await api.activate(actor, digest, 1)).status).toBe(403);
  current = true;
  expect(await api.activate(actor, digest, 1)).toEqual({ revision: 2 });
  const stale = await api.activate(actor, digest, 1);
  expect([previewWrites, foreign.status, stale.status, activate.mock.calls.length]).toEqual([0,403,409,1]);
  expect((await api.preview(actor, { ...candidate, personId: 'alice' }, 2)).status).toBe(403);
  expect((await api.inspect(actor)).permissions.find(row => row.personId === 'bob').effect).toBe('allow');
});

import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

it('links the household navigation item to the registered admin route', () => {
  const source = path => readFileSync(new URL('../../../../frontend/src/' + path + '.jsx', import.meta.url), 'utf8');
  const nav = source('modules/Admin/AdminNav');
  const app = source('Apps/AdminApp');
  const operation = nav.match(/label: 'Access'.*to: '([^']+)'/)[1];
  expect(app).toContain('path="' + operation.slice('/admin/'.length) + '" element={<AccessSettings />}');
  expect(createFoundationActionCatalog().surface({ surfaceId: 'admin', channel: 'spa', operation }).action).toBe('admin.enter');
  for (const jsx of [app, nav, source('modules/Admin/Household/AccessSettings')]) transformSync(jsx, { loader: 'jsx' });
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlAccessPolicyStore } from '#adapters/auth/YamlAccessPolicyStore.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createWorkloads } from '#composition/access/workloads.mjs';
import { createPolicyAdministration } from '#composition/access/policyAdministration.mjs';

it('requires explicit management authority and rejects a competing persisted revision', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dayside-policy-'));
  try {
    const householdId = 'secondary';
    const dataService = new DataService({ configService: {
      getDataDir: () => root, getHouseholdPath: (path, id) => join(root, id, path),
    } });
    const catalog = createFoundationActionCatalog();
    const policies = new YamlAccessPolicyStore({ dataService, catalog });
    const members = ['alice', 'bob', 'kid'].map(personId => ({
      householdId, personId, active: true, revision: 1, roles: personId === 'alice' ? ['admin'] : ['member'],
      ageClass: personId === 'kid' ? 'child' : 'adult', accountId: personId === 'kid' ? null : personId,
    }));
    const directory = {
      snapshot: () => ({ members }), forAccount: (_, id) => members.find(m => m.accountId === id),
      member: (_, id) => members.find(m => m.personId === id),
    };
    const actor = { householdId, actor: { kind: 'account', id: 'alice' }, membership: members[0],
      session: { id: 's', authMethod: 'passkey', proofAt: Date.now() },
      evidence: [{ kind: 'session', ref: 's', expiresAt: Date.now() + 60000 }] };
    const runtime = {
      catalog, policies, directory, audit: () => 'receipt', routes: { isCurrent: () => true },
      accounts: { credentialFor: () => null },
      eligibilityConflicts: () => false, sessionStore: { resolve: () => actor.session },
      delegation: { snapshot: () => ({ integrations: [] }) },
      accessService: new AccessService({ catalog, policies, memberships: directory, clock: Date.now }),
    };
    let finance = true;
    const browserCutover = { surface: () => ({ enabledFor: () => finance, revisionFor: () => 1 }) };
    const workloads = createWorkloads({ runtime, dataService, householdIds: () => [householdId] });
    const api = createPolicyAdministration({ runtime, dataService, browserCutover, workloads });
    const grant = action => ({ id: action, action, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' } });
    const candidate = { householdId, personId: 'bob', action: 'finance.enter', effect: 'allow' };
    policies.activate(householdId, 0, { grants: [grant('admin.enter')] });
    expect((await api.preview(actor, candidate, 1)).status).toBe(403);
    expect((await api.inspect(actor)).permissions.some(row => row.editable)).toBe(false);
    const grants = [grant('admin.enter'), grant('grants.change')];
    policies.activate(householdId, 1, { grants });
    const page = await api.inspect(actor);
    expect(page.permissions).toEqual(expect.arrayContaining([
      expect.objectContaining({ personId: 'kid', action: 'access.sessions.self', editable: false, access: 'unavailable' }),
      expect.objectContaining({ personId: 'alice', action: 'admin.enter', access: 'conditional' }),
      expect.objectContaining({ personId: 'bob', action: 'finance.transaction.write', editable: false }),
    ]));
    for (const changes of [{ action: 'grants.change' }, { personId: 'kid' }, { action: 'finance.transaction.write' }]) {
      expect((await api.preview(actor, { ...candidate, ...changes }, 2)).status).toBe(403);
    }
    const { digest } = await api.preview(actor, candidate, 2);
    expect(digest).toBeTruthy();
    new YamlAccessPolicyStore({ dataService, catalog }).activate(householdId, 2, { grants });
    expect(await api.activate(actor, digest, 2)).toEqual({ status: 409 });
    expect(policies.read(householdId).grants).toHaveLength(2);
    const next = await api.preview(actor, candidate, 3);
    expect(await api.activate(actor, next.digest, 3)).toEqual({ revision: 4 });
    const pending = await api.preview(actor, { ...candidate, effect: 'inherit' }, 4);
    expect(pending.digest).toBeTruthy();
    policies.activate(householdId, 4, { grants: [grant('admin.enter')] });
    expect(await api.activate(actor, pending.digest, 4)).toEqual({ status: 403 });
    expect(policies.read(householdId).revision).toBe(5);
    finance = false;
    expect((await api.inspect(actor)).permissions.some(row => row.action.startsWith('finance.'))).toBe(false);
    const declaration = { credentialId: 'screen', kind: 'device', id: 'hall' };
    dataService.household.writeAtomic('auth/workloads', { entries: [declaration] }, householdId);
    expect((await api.inspect(actor)).enrollments).toEqual([]);
    policies.activate(householdId, 5, { grants });
    const descriptor = catalog.action('grants.change');
    runtime.accessService.catalog = { action: id => id === descriptor.id
      ? { ...descriptor, checks: ['one-shot'] } : catalog.action(id) };
    let remaining = 1;
    runtime.accessService.domains['one-shot'] = { check: () => ({
      effect: remaining ? 'allow' : 'deny', reason: 'approved', consume: () => remaining-- === 1,
    }) };
    expect((await api.inspect(actor)).enrollments).toEqual([{ ...declaration, version: null, revoked: false }]);
    expect(remaining).toBe(1);
    await runtime.accessService.runAuthorized({ ctx: { ...actor, surface: 'browser' }, action: 'grants.change',
      resource: { type: 'policy', id: householdId, householdId } }, () => true);
    expect(remaining).toBe(0);
    vi.spyOn(workloads, 'metadata').mockRejectedValue(new Error('storage failure'));
    expect(await api.inspect(actor)).toEqual({ status: 503 });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
