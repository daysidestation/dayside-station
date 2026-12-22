import { createRequire } from 'node:module';
import express from 'express';
import { expect } from 'vitest';
import request from 'supertest';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { deviceResolver, workloadResolver } from '#api/middleware/deviceResolver.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { expandContractManifest } from '#composition/access/contractManifest.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { validateApiDocument, validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { workloadScope } from '../../../__capabilities/iam/server/public.mjs';
import { inventory } from '../../../scripts/access/api-inventory.mjs';

const actions = ['device.read', 'device.control.read', 'device.control.write', 'device.content-trim.write',
  'activity.record', 'admin.shutdown.read', 'admin.shutdown.write'];
export const deviceActor = { kind: 'device', id: 'screen-a' };
const account = { kind: 'account', id: 'adult-account' };
export const deviceGrant = (action, type, id, grantee = deviceActor) => ({
  id: action + '-' + type + '-' + id, action, effect: 'allow', scope: 'resource', grantee, resource: { type, id },
});
const member = { householdId: 'home', personId: 'adult', accountId: account.id, active: true, roles: ['admin'],
  ageClass: 'adult', revision: 1, storageKey: 'adult' };

export function compileMountedDevices(catalog, mounted, select = r => actions.includes(r.action)) {
  const observations = inventory({ mounted: mounted, registrations: catalog.inventory() });
  const rows = observations.rows.filter(r => r.channel === 'http' && select(r));
  expect(rows.every(r => r.mountedBinding)).toBe(true);
  const owners = [...new Set(rows.map(r => r.sourceOwner))];
  expect(rows.filter(r => !r.sourceOwner)).toEqual([]);
  const manifests = loadContractManifests(owners).map(manifest => {
    const { declaration, errors } = expandContractManifest(manifest);
    expect(errors).toEqual([]);
    const operations = declaration.operations.filter(op => rows.some(row => op.surfaceId === row.surfaceId && op.operation === row.operation));
    const permissions = declaration.permissions.filter(p => rows.some(r => r.action === p.id)).map(p => {
      const { sharedWith, ...permission } = p;
      const shared = sharedWith?.filter(owner => owners.includes(owner));
      return shared?.length ? { ...permission, sharedWith: shared } : permission;
    });
    return { ...declaration, operations, permissions };
  });
  const compiled = compileContracts({ catalog, manifests, rows });
  expect(compiled.issues).toEqual([]);
  expect(compiled.operations).toHaveLength(rows.length);
  expect(validateApiDocument(compiled.openApi)).toEqual([]);
  expect(compiled.permissions.every(p => p.defaultRoles.length === 0)).toBe(true);
  return { rows, compiled };
}

export async function deviceFixture({ mount, beforeGate, stationRegistry, beforeCompile, select }) {
  const catalog = createFoundationActionCatalog();
  const grants = [];
  const credentialGrants = [];
  let live = true;
  let policyAvailable = true;
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members: [member] }) } });
  const runtime = { catalog, directory, routes: { enabledFor: req => !req.get('test-disabled'), isCurrent: () => true },
    sessionStore: { resolve: () => live },
    accessService: new AccessService({ catalog, memberships: directory, audit: () => 'fixture', clock: Date.now,
      policies: { read: () => {
        if (!policyAvailable) throw new Error('Fixture policy unavailable');
        return { householdId: 'home', revision: 1, grants };
      } } }) };
  const appRoutes = { device: ['device/*'], admin: ['admin/*'], piano: ['piano/*'], fitness: ['fitness/*'], school: ['school/*'] };
  const registry = { verifyWorkload: async ({ credential }) => credential === 'fixture-proof' && live ? {
    ...deviceActor, householdId: 'home', credentialId: 'fixture-key', version: 1, grants: credentialGrants,
  } : null, ...stationRegistry };
  const capture = await captureExpressAssembly({ Router: createRequire(new URL('../../../__backend/package.json', import.meta.url))('express').Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }), assemble() {
      const app = express().set('trust proxy', 'loopback');
      app.use(express.json(), deviceResolver(), (req, _res, next) => {
        req.householdId = req.get('test-home') ?? 'home';
        if (req.get('as') === 'adult') {
          req.authIdentity = { householdId: 'home', actor: account, membership: member,
            session: { id: 'session' }, evidence: [{ kind: 'session', expiresAt: Date.now() + 60000 }] };
          req.user = { sub: req.get('test-sub') ?? 'adult', hid: 'home', roles: ['admin'] };
        }
        next();
      }, workloadResolver(registry, workloadScope));
      beforeGate?.(app, { registry, runtime, appRoutes });
      app.use('/api/v1', permissionGate({ requireAdmission: true, appRoutes,
        inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }));
      mount(app);
      return app;
    } });
  if (beforeCompile) await beforeCompile({ app: capture.result, grants, credentialGrants });
  const { rows, compiled } = compileMountedDevices(catalog, capture.mounted, select);
  const grant = (action, type, id, grantee = deviceActor) => {
    const row = deviceGrant(action, type, id, grantee);
    grants.push(row);
    if (grantee.kind === 'device') credentialGrants.push(row);
  };
  const send = (method, path, payload, { admin = false, proof = true } = {}) => {
    const req = request(capture.result)[method.toLowerCase()](path);
    if (admin) req.set('as', 'adult');
    else if (proof) req.set({ Authorization: 'Bearer fixture-proof', 'X-Dayside-Device': 'fleet:screen-a' });
    return payload === undefined ? req : req.send(payload);
  };
  const validate = (method, path, response, payload) => {
    const op = compiled.openApi.paths[path.replace(/:([\w]+)/g, '{$1}')][method.toLowerCase()];
    expect(op).toBeDefined();
    if (payload !== undefined) expect(validateApiPayload(op.requestBody.content['application/json'].schema, payload, compiled.openApi)).toEqual([]);
    const schema = op.responses[response.status]?.content?.['application/json']?.schema;
    expect(schema).toBeDefined();
    expect(validateApiPayload(schema, response.body, compiled.openApi)).toEqual([]);
  };
  return { ...capture, catalog, compiled, rows, grants, credentialGrants, grant, send, validate,
    revoke: () => { live = false; }, policyAvailable: value => { policyAvailable = value; }, account };
}
