import express from 'express';
import request from 'supertest';
import { expect, it, vi, onTestFinished } from 'vitest';
import { createDeviceRouter } from '#api/v1/routers/device.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { workloadResolver } from '#api/middleware/deviceResolver.mjs';
import { mountAdministration, workloadScope } from '../../../__capabilities/iam/server/public.mjs';
import { createPolicyAdministration } from '#composition/access/policyAdministration.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { createAccessFoundation, installedContracts } from '#composition/access/foundation.mjs';
import { inventory } from '../../../scripts/access/api-inventory.mjs';
import { createPhoneNfcTagAdmin, createPhoneNfcTapIngress } from '../../../__capabilities/device-dispatch/server/composition/phoneNfcTaps.mjs';
import { createDeviceTrustModule } from '../../../__capabilities/device-trust/server/public.mjs';
import { MemoryKeyStore } from '../../../__capabilities/device-trust/server/application/usecases/fixtures/testPorts.mjs';
import { NOW, bioKey, build, signedAdminProof } from './phoneNfcFixtures.mjs';

it.each([false, true])('rechecks a cached map after revocation (enforce=%s)', async enforce => {
  const h = build();
  const device = { owner: 'user_1', nfc_admin: true, nfc_admin_require: 'unlock' };
  const member = { householdId: 'home', accountId: 'owner-account', personId: 'person-1',
    storageKey: device.owner, active: true, revision: 1, roles: ['teacher'], ageClass: 'adult' };
  const logger = { info() {}, warn() {}, error() {}, debug() {} };
  const deviceProofs = createDeviceTrustModule({ ownerOf: id => id === 'phone' ? device.owner : null,
    checkDeviceToken: () => true, now: () => NOW, adapters: { keys: new MemoryKeyStore([bioKey]) }, logger });
  const admin = createPhoneNfcTagAdmin({ tags: h.repo, deviceConfigOf: id => ['phone', 'other-phone'].includes(id) ? device : null,
    describeContent: async () => ({ title: 'Synthetic book', thumb: 'synthetic-thumb' }), deviceProofs, logger });
  const handleEvent = vi.fn(async () => ({ ok: true, label: 'Synthetic book', phoneResponse: { title: 'Synthetic book' } }));
  const taps = createPhoneNfcTapIngress({ triggerDispatchService: { handleEvent }, triggerConfig: h.registry,
    ownerOf: () => device.owner, deviceProofs, tagAdmin: admin, logger });

  const actions = ['nfc.tags.map', 'nfc.tags.remove', 'nfc.tags.read', 'nfc.taps.submit'];
  const grant = (action, kind, id) => ({ id: action + '.' + kind, action, effect: 'allow',
    grantee: { kind, id }, scope: 'resource', resource: { type: 'device', id: 'phone' } });
  const credentialGrants = actions.map(action => grant(action, 'device', 'phone'));
  let grants = [...credentialGrants, ...actions.map(action => grant(action, 'person', member.personId))];
  const root = mkdtempSync(join(tmpdir(), 'dayside-nfc-contract-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const configService = { getDataDir: () => root, getHouseholdPath: (key, id) => join(root, id, key),
    getAllHouseholdIds: () => ['home'], householdExists: id => id === 'home' };
  const dataService = new DataService({ configService });
  dataService.system.writeAtomic('auth/home-registry', { schema: 'dayside-homes/v1', revision: 1,
    homes: [{ householdId: 'home', primary: true, personIds: [member.personId] }] });
  const runtime = createAccessFoundation({ configService, dataService, contractRegistry: installedContracts });
  const { catalog } = runtime;
  runtime.memberships.write('home', { householdId: 'home', schema: 'household-memberships/v1', revision: 1, members: [member] });
  runtime.routes = { enabledFor: () => true, isCurrent: () => true };
  runtime.eligibilityConflicts = () => false;
  const records = new Map();
  const registry = new ServiceCredentialRegistry({
    repository: { read: (_home, id) => records.get(id) ?? null,
      write: (next, _revision, { beforeCommit }) => beforeCommit(() => records.set(next.credentialId, next)) },
    secrets: new NodeServiceCredentialSecrets(), now: Date.now,
    runManagementAuthorized: (_request, effect) => effect(),
    resolveEnrollment: (_home, key) => {
      const id = key === 'phone-key' ? 'phone' : 'other-phone';
      return { kind: 'device', id, usages: ['phone-inbox'], ownerPersonId: member.personId,
        grants: credentialGrants.map(g => ({ ...g, grantee: { kind: 'device', id }, resource: { type: 'device', id } })) };
    },
    resolveMembership: (_home, id) => id === member.personId ? member : null,
  });
  const issue = await registry.issue({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 'phone-key' });
  const otherIssue = await registry.issue({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 'other-key' });
  // The second device has standing credential/policy grants, but the owner's
  // assignment targets only phone.
  grants.push(...credentialGrants.map(g => ({ ...g, id: g.id + '.other', grantee: { kind: 'device', id: 'other-phone' },
    resource: { type: 'device', id: 'other-phone' } })));
  const phoneInbox = { serves: id => ['phone', 'other-phone'].includes(id),
    authorize: (id, token) => ({ ok: token === 'Bearer ' + (id === 'phone' ? issue.credential : otherIssue.credential) }) };
  const installPolicy = () => {
    const current = runtime.policies.read('home');
    runtime.policies.activate('home', current.revision, { ...current, grants });
  };
  const administration = createPolicyAdministration({ runtime, dataService,
    browserCutover: { surface: () => ({ enabledFor: () => false }) } });
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce }), assemble: () => {
      const router = express.Router();
      router.use(express.json(), (req, res, next) => { req.householdId = 'home'; next(); },
        workloadResolver(registry, workloadScope));
      router.use('/api/v1', permissionGate({ requireAdmission: enforce,
        roles: {}, appRoutes: {}, inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }));
      router.use('/api/v1/device', createDeviceRouter({ phoneInbox, phoneNfcAdmin: admin, phoneNfcTaps: taps }));
      const accessRouter = express.Router();
      mountAdministration(accessRouter, administration, { path: '/access' });
      router.use('/api/v1/admin', accessRouter);
      return router;
    } });
  expect(installedContracts.owners).toContain('__capabilities/device-dispatch');
  const compiled = runtime.installContracts(inventory(capture).rows);
  expect(compiled.issues).toEqual([]);
  expect(runtime.contractsReady()).toBe(true);
  const read = compiled.permissions.find(p => p.id === 'nfc.tags.read');
  expect(read.operations).toHaveLength(3);
  expect(read.operations.every(op => op.conditional)).toBe(true);
  expect(compiled.openApi.paths['/api/v1/device/{deviceId}/nfc/admin'].post['x-dayside-iam'].variants.map.additionalActions)
    .toEqual(['nfc.tags.read']);
  installPolicy();
  const path = '/api/v1/device/';
  const app = express().use(capture.result);
  const post = (suffix, body, token = issue.credential, id = 'phone') =>
    request(app).post(path + id + '/nfc/' + suffix).set('Authorization', 'Bearer ' + token).send(body);
  const body = { requestId: 'req-example1', op: 'map', uid: '04cc', contentId: 'plex:111', lockState: 'unlocked' };
  // Seeded legacy eligibility decisions are compared before pilot rollout.
  const legacy = express().use(express.json()).use('/api/v1/device', createDeviceRouter({ phoneInbox, phoneNfcAdmin: admin, phoneNfcTaps: taps }));
  const legacyPost = (payload, token = issue.credential) => request(legacy).post(path + 'phone/nfc/admin').set('Authorization', 'Bearer ' + token).send(payload);
  const before = [await legacyPost({ ...body, op: 'delete' }), await legacyPost(body, 'wrong')];
  const after = [await post('admin', { ...body, op: 'delete' }), await post('admin', body, 'wrong')];
  expect(after.map(r => r.status)).toEqual(before.map(r => r.status));
  device.nfc_admin = false;
  expect((await post('admin', body)).status).toBe((await legacyPost(body)).status);
  device.nfc_admin = true;
  const mapped = await post('admin', body);
  expect(mapped.body.admin?.mapping?.title).toBe('Synthetic book');
  const wrongToken = await post('admin', body, 'wrong');
  await post('admin', body, issue.credential, 'other-phone').expect(401);
  await post('admin', body, otherIssue.credential, 'other-phone').expect(403);
  device.nfc_admin_require = 'biometric';
  const proofBody = { ...body, requestId: 'req-example2', uid: '04aa' };
  const challenge = await post('admin', proofBody);
  expect(challenge.body.challenge).toBeDefined();
  const proof = signedAdminProof('map:04aa:plex:111:req-example2', challenge.body.challenge);
  await post('admin', { ...proofBody, proof }).expect(200);
  await post('admin', { ...proofBody, proof }).expect(401);
  device.nfc_admin_require = 'unlock';
  const unknown = await post('admin', { ...body, op: 'delete' });
  const afterMap = structuredClone(h.disk);
  grants = grants.filter(g => !(g.grantee.kind === 'person' && ['nfc.tags.map', 'nfc.tags.remove'].includes(g.action)));
  installPolicy();
  const replay = await post('admin', body);
  const remove = await post('admin', { ...body, op: 'remove', contentId: undefined });
  device.nfc_admin = false;
  const disabled = await post('admin', body);
  await post('admin', { ...body, op: 'delete' }).expect(403);
  expect([mapped.status,wrongToken.status,challenge.status,unknown.status]).toEqual([200,401,428,400]);
  expect([replay.status,remove.status,disabled.status]).toEqual([403,403,403]);
  expect(h.disk).toEqual(afterMap);
  device.nfc_admin = true;
  const tap = { tapId: 'tap-example1', uid: '04aa', lockState: 'unlocked' };
  expect((await post('taps', tap)).body.admin?.mapping?.title).toBe('Synthetic book');
  grants = grants.filter(g => g.action !== 'nfc.tags.read');
  installPolicy();
  const noView = await post('taps', tap);
  expect(noView.status).toBe(200);
  expect(noView.body).not.toHaveProperty('admin');
  expect(noView.text).not.toContain('Synthetic book');
  expect(handleEvent).toHaveBeenCalledOnce();
  grants.push(grant('nfc.tags.read', 'person', member.personId));
  installPolicy();
  grants = grants.filter(g => !(g.action === 'nfc.taps.submit' && g.grantee.kind === 'person'));
  installPolicy();
  await post('taps', { ...tap, tapId: 'tap-example2' }).expect(403);
  // Read access alone cannot substitute for map or submit.
  await post('admin', body).expect(403);
  grants = grants.filter(g => g.action !== 'nfc.tags.read');
  grants.push(grant('nfc.tags.map', 'person', member.personId));
  installPolicy();
  const writeOnly = await post('admin', body);
  expect(writeOnly.status).toBe(200);
  expect(writeOnly.text).not.toMatch(/Synthetic book|synthetic-thumb|admin/);
  const cachedLocked = await post('admin', { ...body, lockState: 'locked' });
  expect(cachedLocked.body.status).toBe('UNLOCK_REQUIRED');
  device.owner = 'other-user';
  await post('admin', body).expect(403);
  device.owner = 'user_1';
  await registry.revoke({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 'phone-key', expectedVersion: 1 });
  await post('admin', body).expect(403);
  await post('taps', tap).expect(403);
});
