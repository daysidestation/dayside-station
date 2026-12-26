import { it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createAdministration, mountAdministration } from '../../../../__capabilities/iam/server/public.mjs';

it.each(['primary', 'secondary'])('Preview and publish policy (%s)', async householdId => {
  const member = personId => ({ householdId, personId, accountId: personId, roles: ['admin'], ageClass: 'adult', active: true });
  const actor = { householdId, membership: member('alice'), actor: { kind: 'account', id: 'alice' },
    session: { authMethod: 'passkey', proofAt: 1 }, evidence: [{ kind: 'session', expiresAt: 30 }] };
  let policy = { revision: 1, grants: ['admin.enter', 'grants.change'].map(action => ({
    id: action, action, effect: 'allow', scope: 'household', grantee: { kind: 'role', id: 'admin' },
  })) };
  let current = true;
  const activate = vi.fn((id, revision, candidate) => {
    expect(id).toBe(householdId);
    return policy = { ...candidate, revision: revision + 1 };
  });
  const accessService = new AccessService({ audit: () => 'fixture-receipt',
    catalog: createFoundationActionCatalog(), policies: { readForDecision: () => policy },
    memberships: { forAccount: (_, id) => member(id), member: (_, id) => member(id) }, clock: () => 10,
  });
  const api = createAdministration({
    policies: { readForDecision: () => policy, activate }, audit: vi.fn(() => 'receipt'),
    directory: { member: (_, id) => member(id), forAccount: (_, id) => member(id), snapshot: () => ({ members: [actor.membership, member('bob')] }) },
    accessService,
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
  expect(diff.before).toMatchObject({ effect: 'deny', access: 'denied', effective: { effect: 'deny', reason: 'forbidden', conditional: false } });
  expect(diff.after).toMatchObject({ effect: 'allow', access: 'conditional', effective: { effect: 'deny', reason: 'unauthenticated', conditional: true } });
  const previewWrites = activate.mock.calls.length;
  const foreign = await api.preview(actor, { ...candidate, householdId: 'foreign' }, 1);
  current = false;
  expect((await api.activate(actor, digest, 1)).status).toBe(403);
  current = true;
  const explain = accessService.explain.bind(accessService);
  const spy = vi.spyOn(accessService, 'explain').mockImplementation(async input => {
    const result = await explain(input);
    if (input.action === 'finance.enter') current = false;
    return result;
  });
  expect((await api.activate(actor, digest, 1)).status).toBe(403);
  expect(activate).not.toHaveBeenCalled();
  spy.mockRestore();
  current = true;
  expect(await api.activate(actor, digest, 1)).toEqual({ revision: 2 });
  const stale = await api.activate(actor, digest, 1);
  expect([previewWrites, foreign.status, stale.status, activate.mock.calls.length]).toEqual([0,403,409,1]);
  expect((await api.preview(actor, { ...candidate, personId: 'alice' }, 2)).status).toBe(403);
  expect((await api.inspect(actor)).permissions.find(row => row.personId === 'bob').effect).toBe('allow');
});

import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { createBrowserSurfaceCatalog, inspectBuiltBrowserSurfaces } from '#composition/access/browserSurfaceInventory.mjs';
import { browserRoutesFromSource } from '../../../../frontend/scripts/browser-route-inventory.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { browserEntryResolvers } from '#composition/access/browserEntryContract.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { inventory } from '#composition/access/operationInventory.mjs';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

it('links the household navigation item to the registered admin route', () => {
  const source = path => readFileSync(new URL('../../../../frontend/src/' + path + '.jsx', import.meta.url), 'utf8');
  const nav = source('modules/Admin/AdminNav');
  const app = source('Apps/AdminApp');
  const operation = nav.match(/label: 'Access'.*to: '([^']+)'/)[1];
  expect(app).toContain('path="' + operation.slice('/admin/'.length) + '" element={<AccessHome />}');
  // The role editors keep their address; without scoped sign-in it leads into the Access view.
  expect(app).toContain('path="household/access" element={<LegacyAccessRoute><AccessSettings /></LegacyAccessRoute>}');
  expect(createBrowserSurfaceCatalog().surface({ surfaceId: 'admin', channel: 'spa', operation }).action).toBe('admin.enter');
  for (const jsx of [app, nav, source('modules/Admin/Household/AccessSettings')]) transformSync(jsx, { loader: 'jsx' });
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlAccessPolicyStore } from '#adapters/auth/YamlAccessPolicyStore.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { financeFixture } from '../../../_lib/api-contract/financeFixture.mjs';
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
      eligibilityConflicts: () => false, sessionStore: { resolve: () => actor.session },
      delegation: { snapshot: () => ({ integrations: [] }) },
      accessService: new AccessService({ audit: () => 'fixture-receipt', catalog, policies, memberships: directory, clock: Date.now }),
    };
    let finance = true;
    const browserCutover = { surface: () => ({ enabledFor: () => finance, revisionFor: () => 1 }) };
    const api = createPolicyAdministration({ runtime, dataService, browserCutover });
    const grant = action => ({ id: action, action, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' } });
    const candidate = { householdId, personId: 'bob', action: 'finance.enter', effect: 'allow' };
    policies.activate(householdId, 0, { grants: [grant('admin.enter')] });
    expect((await api.preview(actor, candidate, 1)).status).toBe(403);
    expect((await api.inspect(actor)).permissions.some(row => row.editable)).toBe(false);
    const grants = [grant('admin.enter'), grant('grants.change')];
    const remoteGrant = (action, effect) => ({ ...grant(action), id: 'bob.' + action, effect, mandatory: false,
      grantee: { kind: 'person', id: 'bob' } });
    const reviewGrants = [...grants, remoteGrant('finance.overview.read', 'deny'), remoteGrant('admin.enter', 'allow')];
    policies.activate(householdId, 1, { grants: reviewGrants });
    const page = await api.inspect(actor);
    expect(page.permissions).toEqual(expect.arrayContaining([
      expect.objectContaining({ personId: 'kid', action: 'access.sessions.self', editable: false, access: 'unavailable' }),
      expect.objectContaining({ personId: 'alice', action: 'admin.enter', access: 'allowed' }),
      expect.objectContaining({ personId: 'bob', action: 'finance.transaction.write', editable: false,
        access: 'denied', effect: 'deny', effective: { effect: 'deny', reason: 'forbidden', conditional: false, policyRevision: 2 } }),
      expect.objectContaining({ personId: 'bob', action: 'finance.overview.read', access: 'denied', effect: 'deny',
        effective: { effect: 'deny', reason: 'explicit_denial', conditional: false, policyRevision: 2 } }),
      expect.objectContaining({ personId: 'bob', action: 'admin.enter', access: 'denied', effect: 'allow',
        effective: { effect: 'deny', reason: 'forbidden', conditional: false, policyRevision: 2 } }),
    ]));
    const beforeFinance = page.permissions.filter(row => row.action.startsWith('finance.'));
    const fixture = await financeFixture({ catalog });
    const [browser] = loadContractManifests(['frontend']);
    const mounted = inspectBuiltBrowserSurfaces(browserRoutesFromSource(
      readFileSync(new URL('../../../../frontend/src/main.jsx', import.meta.url), 'utf8')), catalog).mounted;
    const entries = inventory({ mounted, registrations: catalog.inventory() }).rows
      .filter(row => row.observed && row.surfaceId === 'finance-household');
    const compiled = compileContracts({ catalog, manifests: [...fixture.manifests, {
      ...browser, permissions: browser.permissions.filter(row => row.id === 'finance.enter'),
      operations: browser.operations.filter(row => row.surfaceId === 'finance-household'),
    }], rows: [...fixture.rows, ...entries], resolvers: browserEntryResolvers });
    expect(compiled.issues).toEqual([]);
    const afterFinance = (await api.inspect(actor)).permissions.filter(row => row.action.startsWith('finance.'));
    // Declaring the permissions changes nothing for a member. The administrator holds a household permission from the moment it is declared.
    const others = rows => rows.filter(row => row.personId !== 'alice').map(({ serviceId, effects, ...row }) => row);
    expect(others(afterFinance)).toEqual(others(beforeFinance));
    expect(beforeFinance.find(row => row.personId === 'alice' && row.action === 'finance.enter').access).toBe('denied');
    expect(afterFinance.find(row => row.personId === 'alice' && row.action === 'finance.enter').access).toBe('allowed');
    const compiledPage = await api.inspect(actor, { catalogAvailable: true });
    expect(compiledPage.roleActions.filter(action => action.startsWith('finance.'))).toContain('finance.enter');
    expect(compiledPage.permissions.find(row => row.personId === 'bob' && row.action === 'finance.enter').editable).toBe(true);
    expect(compiledPage.permissions.find(row => row.personId === 'bob' && row.action === 'finance.overview.read').editable).toBe(true);
    expect(compiledPage.permissions.find(row => row.personId === 'bob' && row.action === 'finance.transaction.write').editable).toBe(false);
    expect((await api.preview(actor, { ...candidate, action: 'finance.overview.read' }, 2)).digest).toBeTruthy();
    expect((await api.preview(actor, { ...candidate, action: 'finance.transaction.write' }, 2)).status).toBe(403);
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
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
