import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createAdministration, mountAdministration } from '../../../../__capabilities/iam/server/public.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';

it('admits a secondary household owner through the mounted membership route and spends one proof at the write', async () => {
  const householdId = 'east';
  const members = ['owner', 'member'].map(role => ({ householdId, personId: role, accountId: role,
    ageClass: 'adult', active: true, roles: [role], revision: 1 }));
  let roster = { revision: 1, members };
  const write = vi.fn((_, value) => { roster = value; });
  const directory = { snapshot: () => roster, forAccount: (_, id) => members.find(m => m.accountId === id),
    member: (_, id) => members.find(m => m.personId === id), memberships: { write } };
  const catalog = createFoundationActionCatalog();
  const consume = vi.fn(() => true);
  const policy = { householdId, revision: 3, grants: [{ id: 'assign', scope: 'household', action: 'household.assign', effect: 'allow',
    grantee: { kind: 'role', id: 'owner' }, resource: { type: 'person', id: 'member' } },
  { id: 'assign-owner', scope: 'household', action: 'household.assign', effect: 'allow',
    grantee: { kind: 'role', id: 'owner' }, resource: { type: 'person', id: 'owner' } }] };
  const accessService = new AccessService({ catalog, memberships: directory, policies: { read: () => policy }, clock: () => 20,
    domains: { 'one-shot': { check: () => ({ effect: 'allow', reason: 'approved', consume }) } } });
  const descriptor = catalog.action('household.assign');
  accessService.catalog = { action: id => id === descriptor.id ? { ...descriptor, checks: ['one-shot'] } : catalog.action(id) };
  const runtime = { catalog, directory, accessService, routes: { enabledFor: () => true, isCurrent: () => true }, sessionStore: { resolve: () => true } };
  let credentialReady = true;
  const api = createAdministration({ directory, accessService, current: () => true, clock: () => 20,
    credentialReady: () => credentialReady });
  const { result, mounted } = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'primary', enforce: true }), assemble() {
      const app = express();
      app.use(express.json(), (req, _res, next) => {
        req.householdId = householdId;
        const membership = members.find(m => m.accountId === req.get('test-account'));
        if (membership) req.authIdentity = { householdId, actor: { kind: 'account', id: membership.accountId }, membership,
          session: { id: 's', proofAt: 10, authMethod: 'passkey' }, evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
        next();
      });
      app.use('/api/v1', permissionGate({ requireAdmission: true, appRoutes: { admin: ['admin/*'] }, inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }));
      app.use('/api/v1/admin/access', mountAdministration(express.Router(), api));
      return app;
    } });
  const path = '/api/v1/admin/access/membership';
  const send = (account, body = {}) => request(result).post(path).set('test-account', account).send({ personId: 'member', roles: ['admin'], expectedRevision: 1, ...body });
  await send('owner', { expectedRevision: 0 }).expect(409);
  expect(write).not.toHaveBeenCalled();
  expect(consume).not.toHaveBeenCalled();
  credentialReady = false;
  await send('owner').expect(403);
  expect(write).not.toHaveBeenCalled();
  expect(consume).not.toHaveBeenCalled();
  credentialReady = true;
  await send('owner', { personId: 'owner', roles: ['member'], successorId: 'owner' }).expect(403);
  expect(write).not.toHaveBeenCalled();
  expect(consume).not.toHaveBeenCalled();
  await send('owner').expect(200).expect({ revision: 2 });
  expect(mounted.find(row => row.operation === 'POST ' + path).inheritedPolicy.action).toBe('household.assign');
  expect(consume).toHaveBeenCalledTimes(1);
  await send('member').expect(403);
  await send('owner', { householdId: 'foreign' }).expect(403);
  expect(write).toHaveBeenCalledTimes(1);
});
