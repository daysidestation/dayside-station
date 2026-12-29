import express from 'express';
import request from 'supertest';
import { expect, it, vi, onTestFinished } from 'vitest';
import { createDeviceRouter } from '#api/v1/routers/device.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { NodeServiceCredentialSecrets, YamlServiceCredentialStore } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { workloadResolver } from '#api/middleware/deviceResolver.mjs';
import { workloadScope } from '../../../__capabilities/iam/server/public.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { inventory } from '../../../scripts/access/api-inventory.mjs';
import { createPhoneNfcTagAdmin, createPhoneNfcTapIngress } from '../../../__capabilities/device-dispatch/server/composition/phoneNfcTaps.mjs';
import { createAccessFoundation, selectInstalledContracts } from '#composition/access/foundation.mjs';
import { createDeviceTokenCheck } from '#composition/modules/phoneInbox.mjs';
import { unscopedHousehold } from '../api/access/_unscopedHousehold.mjs';
import { build } from './phoneNfcFixtures.mjs';

it('dispatches a Member tap with the reviewed condition and refuses inspection without read', async () => {
  const house = unscopedHousehold();
  onTestFinished(house.remove);
  const { dataService, configService } = house;
  const member = { householdId: 'home', accountId: 'account', personId: 'pat', storageKey: 'adult-b',
    roles: ['member'], ageClass: 'adult', active: true, revision: 1 };
  const device = { owner: member.storageKey, nfc_admin: true };
  const logger = { info() {}, warn() {}, error() {}, debug() {} };
  dataService.system.writeAtomic('auth/nfc-contract-active', { schema: 'nfc-contract-rollout/v1', householdId: 'home', reviewId: 'fixture' });
  const contractRegistry = selectInstalledContracts({ dataService, configService, scopedHouseholds: ['home'] });
  const runtime = createAccessFoundation({ dataService, configService, contractRegistry, logger });
  runtime.routes = { enabledFor: () => true, isCurrent: () => true };
  runtime.eligibilityConflicts = () => false;
  dataService.system.writeAtomic('auth/home-registry', { schema: 'dayside-homes/v1', revision: 1,
    homes: [{ householdId: 'home', primary: true, personIds: [member.personId] }] });
  runtime.memberships.write('home', { householdId: 'home', schema: 'household-memberships/v1', revision: 1, members: [member] });
  const grants = ['nfc.taps.submit', 'nfc.tags.read'].map(action => ({ id: action, action, effect: 'allow',
    grantee: { kind: 'device', id: 'phone' }, scope: 'resource', resource: { type: 'device', id: 'phone' } }));
  const registry = new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({ dataService, householdIds: () => ['home'] }),
    secrets: new NodeServiceCredentialSecrets(), now: Date.now,
    runManagementAuthorized: (_request, effect) => effect(),
    resolveEnrollment: () => ({ kind: 'device', id: 'phone', usages: ['phone-inbox'], ownerPersonId: member.personId, grants }),
    resolveMembership: () => member,
  });
  const { credential } = await registry.issue({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 'phone-key' });
  const phoneInbox = { serves: id => id === 'phone', authorize: (_id, token) => ({ ok: token === 'Bearer ' + credential }) };
  const phoneNfcTokenCheck = createDeviceTokenCheck({ tokenFor: () => credential });
  const tags = build();
  const phoneNfcAdmin = createPhoneNfcTagAdmin({ householdId: 'home', tags: tags.repo, deviceConfigOf: () => device,
    describeContent: async () => ({ title: 'Synthetic book' }), logger });
  const handleEvent = vi.fn(async () => ({ ok: true, label: 'Synthetic book', phoneResponse: { title: 'Synthetic book' } }));
  const phoneNfcTaps = createPhoneNfcTapIngress({ triggerDispatchService: { handleEvent }, triggerConfig: tags.registry,
    ownerOf: () => device.owner, tagAdmin: phoneNfcAdmin, logger });
  const capture = await captureExpressAssembly({
    Router: express.Router, catalog: runtime.catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble: () => {
      const router = express.Router();
      router.use(express.json(), (req, _res, next) => { req.householdId = 'home'; next(); }, workloadResolver(registry, workloadScope));
      router.use('/api/v1/device', createDeviceRouter({ phoneInbox, phoneNfcAdmin, phoneNfcTaps, phoneNfcTokenCheck }));
      return router;
    },
  });
  runtime.installContracts(inventory(capture).rows);
  const key = { surfaceId: 'http.device', channel: 'http', operation: 'POST /api/v1/device/:deviceId/nfc/taps', variant: '' };
  const rule = runtime.catalog.contractOperation(key);
  expect(rule).toMatchObject({ action: 'nfc.taps.submit', additionalActions: ['nfc.tags.read'],
    additionalPermissions: [{ action: 'nfc.tags.read' }] });
  const saved = runtime.policies.read('home');
  runtime.policies.activate('home', saved.revision, { ...saved, grants });
  const app = express().use(capture.result);
  const post = (route, body) => request(app).post('/api/v1/device/phone/nfc/' + route).set('Authorization', 'Bearer ' + credential).send(body);
  const tap = { uid: '04bb', tapId: 'tap-ordinary', lockState: 'unlocked' };
  const inspect = { ...tap, tapId: 'tap-inspect', edit: true };
  const detail = { op: 'read', uid: '04aa', requestId: 'request-detail' };
  const disk = structuredClone(tags.disk);
  await post('taps', inspect).expect(403);
  await post('taps', { ...tap, runRevision: tags.repo.revisionFor(tap.uid) }).expect(403);
  await post('admin', detail).expect(403);
  const hidden = await post('taps', { ...tap, uid: detail.uid, tapId: 'tap-hidden' }).expect(403);
  expect(hidden.body).toMatchObject({ ok: false, status: 'NOT_ADMIN' });
  expect(hidden.body).not.toHaveProperty('admin');
  expect(hidden.text).not.toContain('Synthetic book');
  expect(handleEvent).not.toHaveBeenCalled();
  const sticker = await post('taps', { ...tap, tapId: 'tap-sticker' }).expect(200);
  expect(sticker.body).toMatchObject({ ok: true, status: 'triggered', response: { title: 'Done' } });
  expect(sticker.body).not.toHaveProperty('label');
  expect(sticker.body).not.toHaveProperty('admin');
  expect(sticker.text).not.toContain('Synthetic book');
  expect(handleEvent).toHaveBeenCalledOnce();
  device.nfc_admin = false;
  const ordinary = await post('taps', tap).expect(200);
  expect(ordinary.body).toMatchObject({ ok: true, status: 'triggered', label: 'Synthetic book' });
  expect(handleEvent).toHaveBeenCalledTimes(2);
  expect(tags.disk).toEqual(disk);
  expect(rule.additionalActionConditions).toEqual({ 'nfc.tags.read': 'tag_lookup' });
});
