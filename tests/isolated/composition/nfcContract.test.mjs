import { observeOutcome } from '../../_lib/api-contract/observeOutcome.mjs';
import { mountInspectableRouter } from '#system/http/inspectableRouterMount.mjs';
import { TabletEscape } from '../../../__capabilities/state-gates/server/application/usecases/TabletEscape.mjs';
import { createAdminNfcRouter } from '#api/v1/routers/admin/nfc.mjs';
import express from 'express';
import { randomUUID } from 'node:crypto';
import { createPhoneOtpEnrollment } from '#composition/modules/stateGates.mjs';
import request from 'supertest';
import { expect, it, vi, onTestFinished } from 'vitest';
import { createDeviceRouter } from '#api/v1/routers/device.mjs';
import { createDeviceTokenCheck, createHouseholdTokenLookup } from '#composition/modules/phoneInbox.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { NodeServiceCredentialSecrets, YamlServiceCredentialStore } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { workloadResolver } from '#api/middleware/deviceResolver.mjs';
import { mountAdministration, workloadScope } from '../../../__capabilities/iam/server/public.mjs';
import { nfcDeviceBinding } from '#composition/access/deviceDispatch.mjs';
import { createApiExplorerRouter } from '#api/v1/routers/apiExplorer.mjs';
import { createPolicyAdministration } from '#composition/access/policyAdministration.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { createAccessFoundation, installedContracts, selectInstalledContracts } from '#composition/access/foundation.mjs';
import { validateApiDocument, validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { inventory } from '../../../scripts/access/api-inventory.mjs';
import { iamBrowserMounts } from './iamBrowserFixtures.mjs';
import { checkSurfaceCoverage } from '#composition/access/surfaceCatalog.mjs';
import { createPhoneNfcTagAdmin, createPhoneNfcTapIngress } from '../../../__capabilities/device-dispatch/server/composition/phoneNfcTaps.mjs';
import { createDeviceTrustModule } from '../../../__capabilities/device-trust/server/public.mjs';
import { MemoryKeyStore } from '../../../__capabilities/device-trust/server/application/usecases/fixtures/testPorts.mjs';
import { NOW, bioKey, build, signedAdminProof, sampleNfcHousehold } from './phoneNfcFixtures.mjs';

// Each case walks real files or compiles the contract: on a busy host that can exceed the default limit.
vi.setConfig({ testTimeout: 120_000 });

function observedWithSpa(capture) {
  return inventory({ ...capture, mounted: [...capture.mounted, ...iamBrowserMounts()] }).rows;
}

it.each([false, true])('preserves NFC rollout modes and rechecks exact permissions after revocation (enforce=%s)', async enforce => {
  const h = build();
  const device = { owner: 'user_1', nfc_admin: true, nfc_admin_require: 'unlock' };
  const member = { householdId: 'home', accountId: 'owner-account', personId: 'person-1',
    storageKey: device.owner, active: true, revision: 1, roles: ['teacher'], ageClass: 'adult' };
  const browser = {...member,roles:['admin'],personId:'web',accountId:'browser',storageKey:'web'};
  const keeper = {...member,roles:['owner'],personId:'keeper',accountId:'keeper',storageKey:'keeper'};
  // The owner of a second household on the same installation.
  const stranger = {...keeper,householdId:'away',roles:['owner','admin'],personId:'stranger',accountId:'stranger',storageKey:'stranger'};
  let sessionActive = true;
  const session = {id:'session',authMethod:'passkey',proofAt:Date.now()};
  const phoneOwnerSession = { ...session, id: 'phone-owner' };
  const strangerSession = { ...session, id: 'stranger' };
  const logger = { info() {}, warn() {}, error() {}, debug() {} };
  const deviceProofs = createDeviceTrustModule({ ownerOf: id => id === 'phone' ? device.owner : null,
    checkDeviceToken: () => true, now: () => NOW, adapters: { keys: new MemoryKeyStore([bioKey]) }, logger });
  const describeContent = vi.fn(async () => ({ title: 'Synthetic book', thumb: 'synthetic-thumb' }));
  const admin = createPhoneNfcTagAdmin({ householdId:'home', tags: h.repo, deviceConfigOf: id => ['phone', 'other-phone'].includes(id) ? device : null,
    describeContent, deviceProofs, logger });
  const handleEvent = vi.fn(async () => ({ ok: true, label: 'Synthetic book', phoneResponse: { title: 'Synthetic book' } }));
  const taps = createPhoneNfcTapIngress({ triggerDispatchService: { handleEvent }, triggerConfig: h.registry,
    ownerOf: () => device.owner, deviceProofs, tagAdmin: admin, logger });

  const actions = ['otp.cards.enroll', 'nfc.tags.map', 'nfc.tags.remove', 'nfc.tags.read', 'nfc.taps.submit'];
  const grant = (action, kind, id) => ({ id: action + '.' + kind, action, effect: 'allow',
    grantee: { kind, id }, scope: 'resource', resource: { type: 'device', id: 'phone' } });
  const credentialGrants = actions.map(action => grant(action, 'device', 'phone'));
  let grants = [...credentialGrants, ...actions.map(action => grant(action, 'person', member.personId))];
  const tabletGrant = (id, kind) => ({ ...grant('tablet.escape.request', kind, kind === 'device' ? id : member.personId),
    id: 'escape.' + kind + '.' + id, resource: { type: 'device', id } });
  for (const id of ['t', 'u']) grants.push(tabletGrant(id, 'device'), tabletGrant(id, 'person'));
  const tabletEscape = new TabletEscape({ now: Date.now, parents: { parentIds: () => ['p'] }, phone: {
    devicesOwnedBy: () => ['f'], keysOf: () => [{ deviceId: 'f', keyId: 'k', status: 'active', confirmedBy: 'p',
      purpose: 'biometric', userAuth: 'biometric-per-use' }],
    raise: () => ({ ok: true, requestId: 'r', expiresAt: Date.now() + 100000 }),
  } });
  const root = mkdtempSync(join(tmpdir(), 'dayside-nfc-contract-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  let configuredToken = 'legacy-token';
  let configuredOtherToken = '';
  const configService = { getDataDir: () => root, getHouseholdPath: (key, id) => join(root, id, key),
    getAllHouseholdIds: () => ['home', 'away'], householdExists: id => ['home', 'away'].includes(id), getDefaultHouseholdId: () => 'home',
    getHouseholdAuth: (_ref, householdId) => householdId === 'home' ? { phone: { token: configuredToken }, 'other-phone': { token: configuredOtherToken } } : null,
    getHouseholdDevices: () => ({ devices: { phone: { ...device, content_control: { provider: 'phone-inbox' } } } }) };

  const auth = { otp: { credentials: [{ id: 'sample-card', owner: { type: 'role', id: 'parent' },
    kind: 'card', enabled: true, enrollmentStep: 1, secret: 'A'.repeat(32) }] } };
  const otp = createPhoneOtpEnrollment({ householdId: 'home', deviceProofs, now: () => NOW,
    configService: { ...configService, canCommitHouseholdAuth: () => true, getHouseholdUsers: () => [device.owner],
      getHouseholdAuth: service => auth[service] ?? null,
      commitHouseholdAuth: (service, _, value) => { auth[service] = value; return true; } }, getProfile: () => ({ active: true }) });
  const dataService = new DataService({ configService });
  dataService.system.writeAtomic('auth/home-registry', { schema: 'dayside-homes/v1', revision: 1,
    homes: [{ householdId: 'home', primary: true, personIds: [member.personId, browser.personId, keeper.personId] },
      { householdId: 'away', primary: false, personIds: [stranger.personId] }] });
  const choose = (enabled = true) => selectInstalledContracts({ enabled, configService, dataService, scopedHouseholds: ['home'] });
  expect(choose().owners).not.toContain('__capabilities/device-dispatch');
  const legacyRuntime = createAccessFoundation({ configService, dataService, contractRegistry: choose() });
  legacyRuntime.memberships.write('home', { householdId: 'home', schema: 'household-memberships/v1', revision: 1, members: [member,browser,keeper] });
  legacyRuntime.memberships.write('away', { householdId: 'away', schema: 'household-memberships/v1', revision: 1, members: [stranger] });
  legacyRuntime.routes = { enabledFor: () => true, isCurrent: () => true };
  legacyRuntime.eligibilityConflicts = () => false;
  const registry = new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({ dataService, householdIds: () => ['home'] }),
    secrets: new NodeServiceCredentialSecrets(), now: Date.now,
    runManagementAuthorized: (_request, effect) => effect(),
    resolveEnrollment: (_home, key) => {
      if (['t','u'].includes(key)) return { kind: 'device', id: key, usages: ['tablet-escape'],
        ownerPersonId: member.personId, grants: [tabletGrant(key, 'device')] };
      const id = key === 'phone-key' ? 'phone' : 'other-phone';
      return { kind: 'device', id, usages: ['phone-inbox'], ownerPersonId: member.personId,
        grants: credentialGrants.map(g => ({ ...g, grantee: { kind: 'device', id }, resource: { type: 'device', id } })) };
    },
    resolveMembership: (_home, id) => id === member.personId ? member : null,
  });
  const issue = await registry.issue({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 'phone-key' });
  const otherIssue = await registry.issue({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 'other-key' });
  configuredOtherToken = otherIssue.credential;
  const phoneNfcTokenCheck = createDeviceTokenCheck({ tokenFor: createHouseholdTokenLookup({ configService, householdId: 'home', authRefFor: () => null }) });
  // The second device has standing credential/policy grants, but the owner's
  // assignment targets only phone.
  grants.push(...credentialGrants.map(g => ({ ...g, id: g.id + '.other', grantee: { kind: 'device', id: 'other-phone' },
    resource: { type: 'device', id: 'other-phone' } })));
  const phoneInbox = { serves: id => ['phone', 'other-phone'].includes(id),
    authorize: (id, token) => ({ ok: token === 'Bearer ' + (id === 'phone' ? issue.credential : otherIssue.credential)
      || (id === 'phone' && token === 'Bearer legacy-token') }) };
  const installPolicy = runtime => {
    const current = runtime.policies.read('home');
    runtime.policies.activate('home', current.revision, { ...current, grants });
  };
  const captureRuntime = (runtime, manager = admin.manager) => {
    runtime.sessionStore = { resolve: ({ sid }) => {
      if (!sessionActive) return null;
      return [phoneOwnerSession, strangerSession].find(row => row.id === sid) ?? session;
    } };

    const administration = createPolicyAdministration({ runtime, dataService,
    browserCutover: { surface: () => ({ enabledFor: () => false }) } });
    return captureExpressAssembly({ Router: express.Router, catalog: runtime.catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce }), assemble: () => {
      const router = express.Router();
      router.use(express.json(), (req, res, next) => { req.householdId = 'home';
        if (req.headers.cookie) {
          const caller = { 'sid=phone-owner': member, 'sid=stranger': stranger }[req.headers.cookie] ?? browser;
          const signedIn = caller === member ? phoneOwnerSession : caller === stranger ? strangerSession : session;
          const { householdId } = caller;
          req.householdId = householdId;
          const membership = runtime.directory.forAccount(householdId, caller.accountId);
          req.authIdentity={householdId,membership,actor:{kind:'account',id:caller.accountId},
            session: signedIn,
            evidence:[{kind:'session',ref:signedIn.id,expiresAt:Date.now()+60000}]};
          req.roles=membership.roles;
          req.user={sub:caller.personId};
        }
        next(); },
        workloadResolver(registry, workloadScope));
      router.use('/api/v1', permissionGate({ requireAdmission: enforce,
        roles:{admin:{apps:['admin']},owner:{apps:['admin']},member:{apps:['admin']}},appRoutes:{admin:['admin/*']}, inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }));
      router.use('/api/v1/device', createDeviceRouter({ tabletEscape, phoneInbox, phoneNfcAdmin: admin, phoneNfcTaps: taps,
        phoneNfcTokenCheck, phoneOtpEnrollment: otp, otpRegistry: registry, otpTlsProxyIp: '127.0.0.1' }));
      router.use('/api/v1/admin/household/nfc',createAdminNfcRouter({ manager }));
      const accessRouter = express.Router();
      mountAdministration(accessRouter, administration, { path: '/access' });
      mountInspectableRouter(accessRouter, '/api-explorer', createApiExplorerRouter(administration.explorer));
      router.use('/api/v1/admin', accessRouter);
      return router;
    } });
  };
  const path = '/api/v1/device/';
  const body = { requestId: 'req-example1', op: 'map', uid: '04cc', contentId: 'plex:111', lockState: 'unlocked' };
  const householdParent = { surfaceId: 'http.household', channel: 'http', operation: 'POST /api/v1/admin/household/nfc' };
  const householdRows = rows => rows.filter(row => row.operation === householdParent.operation);
  const phoneParent = { surfaceId: 'http.device', channel: 'http', operation: 'POST /api/v1/device/:deviceId/nfc/admin' };
  const phoneRows = rows => rows.filter(row => row.operation === phoneParent.operation);
  const browserPost = server => payload => request(server).post('/api/v1/admin/household/nfc').set('Cookie', 'sid=x').send(payload);
  const phonePost = (server, token) => payload => request(server).post(path + 'phone/nfc/admin')
    .set('Authorization', 'Bearer ' + token).send(payload);
  const phoneCommands = (label, uid) => [
    { op:'read', requestId:label+'-read' },
    { op:'map', requestId:label+'-map', uid, contentId:'plex:111', lockState:'unlocked' },
    { op:'remove', requestId:label+'-remove', uid, lockState:'unlocked' },
  ];
  const provePhone = async (server, token, label, uid) => {
    const post = phonePost(server, token);
    const commands = phoneCommands(label, uid);
    const before = structuredClone(h.disk);
    expect((await post(commands[0]).expect(200)).body.status).toBe('listed');
    expect(h.disk).toEqual(before);
    expect((await post(commands[1]).expect(200)).body.status).toBe('mapped');
    expect(h.disk).not.toEqual(before);
    expect((await post(commands[2]).expect(200)).body.status).toBe('removed');
    const changed = structuredClone(h.disk);
    for (const cmd of phoneCommands(label+'-wrong',uid)) await phonePost(server,'wrong')(cmd).expect(401);
    device.nfc_admin = false;
    try {
      for (const cmd of phoneCommands(label+'-disabled',uid)) await post(cmd).expect(403);
      expect(h.disk).toEqual(changed);
    } finally { device.nfc_admin = true; }
  };

  const legacyCapture = await captureRuntime(legacyRuntime);
  const legacyCompiled = legacyRuntime.installContracts(observedWithSpa(legacyCapture));
  expect(legacyCompiled.permissions.some(p => p.id.startsWith('nfc.'))).toBe(false);
  const legacy = express().use(legacyCapture.result);
  const disabledRuntime = createAccessFoundation({ configService, dataService, contractRegistry: choose(false) });
  disabledRuntime.routes = legacyRuntime.routes;
  disabledRuntime.eligibilityConflicts = legacyRuntime.eligibilityConflicts;
  const disabledCapture = await captureRuntime(disabledRuntime);
  disabledRuntime.installContracts(observedWithSpa(disabledCapture));
  for (const [server, legacyMode] of [[legacy, legacyRuntime], [express().use(disabledCapture.result), disabledRuntime]]) {
    const post = browserPost(server);
    expect(legacyMode.catalog.surface(householdParent)?.action).toBe('admin.household.write');
    if (enforce) expect(legacyMode.catalog.surface(phoneParent)?.action).toBe('device.manage.write');
    const legacyLabel = legacyMode === legacyRuntime ? 'legacy-phone' : 'disabled-phone';
    await provePhone(server, 'legacy-token', legacyLabel, legacyMode === legacyRuntime ? '04ee2001' : '04ee2002');
    const uid = '04ab5678';
    const initial = structuredClone(h.disk);
    await request(server).post('/api/v1/admin/household/nfc').send({op:'read',uid}).expect(401);
    if (enforce) await post({op:'read',uid}).expect(403);
    // In legacy enforced mode this exact existing router grant is required.
    // The reviewed household commands below receive no such grant.
    const policy = legacyMode.policies.read('home');
    legacyMode.policies.activate('home', policy.revision, { ...policy, grants: [{ id:'legacy-web',
      action:'admin.household.write', effect:'allow', scope:'resource', resource:{type:'router',id:'household'},
      grantee:{kind:'person',id:browser.personId} }] });
    const view = (await post({op:'read',uid}).expect(200)).body.admin;
    expect(h.disk).toEqual(initial);
    const mapped = (await post({op:'map',uid,revision:view.revision,contentId:'plex:111'}).expect(200)).body.admin;
    expect(mapped.mapping.contentId).toBe('plex:111');
    const changed = structuredClone(h.disk);
    await post({op:'unknown',uid,revision:mapped.revision}).expect(400);
    await post({op:'map',uid,revision:mapped.revision,householdId:'foreign',contentId:'plex:222'}).expect(403);
    expect(h.disk).toEqual(changed);
    expect((await post({op:'remove',uid,revision:mapped.revision}).expect(200)).body.admin.state).toBe('unmapped');
    const current = legacyMode.policies.read('home');
    legacyMode.policies.activate('home', current.revision, { ...current, grants: [] });
  }
  const legacyPost = (payload, token = 'legacy-token') => request(legacy).post(path + 'phone/nfc/admin')
    .set('Authorization', 'Bearer ' + token).send(payload);
  const enrollment = (server, body, token = issue.credential, protocol = 'https') =>
    request(server).post(path + 'phone/otp/enroll').set('X-Dayside-Device', 'fleet:phone')
      .set('X-Forwarded-Proto', protocol).set('Authorization', 'Bearer ' + token).send(body);
  const options = { op: 'options' };
  await enrollment(legacy, options).expect(403);
  const legacyBody = { ...body, requestId: 'req-legacy1', uid: '04ee0011' };
  expect((await legacyPost(legacyBody)).body.status).toBe('mapped');
  const before = [await legacyPost({ ...body, op: 'delete' }), await legacyPost(body, 'wrong')];
  device.nfc_admin = false;
  const disabledBefore = await legacyPost(body);
  device.nfc_admin = true;
  // A previously persisted policy can still name the broad legacy action.
  // Its explicit deny must not prevent the independently authorized commands.
  grants.push({ id:'legacy-web-deny', action:'admin.household.write', effect:'deny', scope:'resource',
    resource:{type:'router',id:'household'}, grantee:{kind:'person',id:browser.personId} });
  const decisions = { submit: true, map: true, remove: true, read: true };
  const review = { schema: 'nfc-contract-rollout/v1', householdId: 'home', approved: true, reviewId: 'synthetic-review',
    phones: [{ id: 'phone', credentialId: 'phone-key', owner: device.owner, require: 'unlock', before: decisions, after: { ...decisions, map: false } }] };
  dataService.system.writeAtomic('auth/nfc-contract-review', review);
  expect(choose(false).owners).toEqual([]);
  expect(choose).toThrow('reviewed eligibility parity');
  review.phones[0].after = decisions;
  dataService.system.writeAtomic('auth/nfc-contract-review', review);
  const liveDecisions = [];
  const runtime = createAccessFoundation({ configService, dataService, contractRegistry: choose(),
    logger: { ...logger, info(event, data) {
      if (event === 'iam.decision' && data.operationId === 'nfc.admin' && data.mode === 'live') liveDecisions.push(data);
    } },
  });
  const { catalog } = runtime;
  runtime.routes = { enabledFor: () => true, isCurrent: () => true };
  runtime.eligibilityConflicts = () => false;
  const capture = await captureRuntime(runtime);
  expect(runtime.catalog.legacySurface(householdParent)).toBeNull();
  expect(catalog.legacySurface(phoneParent)).toBeNull();
  expect(catalog.action('device.manage.write')).toMatchObject({ scope: 'household', authority: 'admin' });
  expect(phoneRows(capture.registrations.surfaces)).toEqual([]);
  expect(phoneRows(observedWithSpa(capture)).map(row => row.variant).sort()).toEqual(['map','read','remove']);
  expect(catalog.action('admin.household.write')).toEqual(legacyRuntime.catalog.action('admin.household.write'));
  expect(householdRows(capture.registrations.surfaces)).toEqual([]);
  const observedCommands = householdRows(observedWithSpa(capture));
  expect(observedCommands.map(row => row.variant).sort()).toEqual(['map','read','remove']);
  const beforeCompile = runtime.policies.read('home');
  runtime.policies.activate('home',beforeCompile.revision,{ ...beforeCompile,
    grants:[{ ...grants.find(g => g.id === 'legacy-web-deny'), effect:'allow' }] });
  const preinstall = structuredClone(h.disk);
  for (const cmd of phoneCommands('pending-phone','04ee2003')) {
    await phonePost(express().use(capture.result),issue.credential)(cmd).expect(403);
  }
  const pendingWeb = browserPost(express().use(capture.result));
  await pendingWeb({op:'read'}).expect(403);
  await pendingWeb({op:'remove',uid:'04aa',revision:h.repo.revisionFor('04aa')}).expect(403);
  expect(h.disk).toEqual(preinstall);
  // Migration stages explicit grants in the policy store before contract
  // compilation. The real compiled catalog validates those rows on activation.
  dataService.household.writeAtomic('auth/access', { schema: 'household-access/v1', householdId: 'home', revision: 1,
    grants, bindings: [], groupProfiles: [] }, 'home');
  expect(() => runtime.installContracts(observedWithSpa(capture))).toThrow('NFC reviewed credential is unavailable');
  expect(dataService.system.readStrictEntry('auth/nfc-contract-active').found).toBe(false);
  configuredToken = issue.credential;
  dataService.household.writeAtomic('auth/access', { schema: 'household-access/v1', householdId: 'home', revision: 1,
    grants: grants.filter(g => !(g.action === 'nfc.tags.map' && g.grantee.kind === 'person')), bindings: [], groupProfiles: [] }, 'home');
  expect(() => runtime.installContracts(observedWithSpa(capture))).toThrow('NFC reviewed eligibility no longer matches current grants');
  expect(dataService.system.readStrictEntry('auth/nfc-contract-active').found).toBe(false);
  dataService.household.writeAtomic('auth/access', { schema: 'household-access/v1', householdId: 'home', revision: 2,
    grants, bindings: [], groupProfiles: [] }, 'home');
  expect(installedContracts.owners).toContain('__capabilities/device-dispatch');
  const compiled = runtime.installContracts(observedWithSpa(capture));
  expect(compiled.issues).toEqual([]);
  const finalCapture = { ...capture, registrations: catalog.inventory() };
  expect(householdRows(inventory(finalCapture).rows).map(row => [row.variant,row.action])).toEqual([
    ['map','nfc.household.map'], ['read','nfc.household.read'], ['remove','nfc.household.remove'],
  ]);
  // Drift stays visible if a legacy parent registration or a new selector
  // appears independently in observed assembly data.
  const extraParent = { ...finalCapture, registrations: { ...finalCapture.registrations,
    surfaces: [...finalCapture.registrations.surfaces, legacyRuntime.catalog.surface(householdParent)] } };
  expect(householdRows(inventory(extraParent).rows)).toEqual(expect.arrayContaining([
    expect.objectContaining({ variant:'', action:'admin.household.write', observed:true }),
  ]));
  const extraSelector = { ...finalCapture, mounted: finalCapture.mounted.map(row => row.operation === householdParent.operation
    ? { ...row, variants:[...row.variants,'unknown'] } : row) };
  expect(inventory(extraSelector).issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ code:'unmapped', operation:householdParent.operation, variant:'unknown' }),
  ]));
  expect(() => runtime.installContracts(observedWithSpa(extraSelector))).toThrow('variant_coverage');
  expect(checkSurfaceCoverage({catalog,mounted:extraSelector.mounted}).unclassified).toEqual(expect.arrayContaining([
    expect.objectContaining({ operation:householdParent.operation, variant:'unknown' }),
  ]));
  expect(validateApiDocument(compiled.openApi)).toEqual([]);
  expect(compiled.permissions.find(p => p.id === 'otp.cards.enroll')).toMatchObject({
    sensitive: true, defaultRoles: [], effects: ['provision'],
  });
  expect(runtime.contractsReady()).toBe(true);
  expect(dataService.system.readStrict('auth/nfc-contract-active')).toMatchObject({ reviewId: 'synthetic-review' });
  dataService.system.writeAtomic('auth/nfc-contract-review', { approved: false });
  expect(choose(false).owners).toContain('__capabilities/device-dispatch');
  const activeRuntime = createAccessFoundation({ configService, dataService, contractRegistry: choose(false) });
  activeRuntime.routes = runtime.routes;
  activeRuntime.eligibilityConflicts = runtime.eligibilityConflicts;
  const activeCapture = await captureRuntime(activeRuntime);
  expect(activeRuntime.catalog.legacySurface(householdParent)).toBeNull();
  expect(activeRuntime.catalog.legacySurface(phoneParent)).toBeNull();
  expect(phoneRows(observedWithSpa(activeCapture)).map(row => row.variant).sort()).toEqual(['map','read','remove']);
  expect(activeRuntime.installContracts(observedWithSpa(activeCapture)).issues).toEqual([]);
  const stickyServer = express().use(activeCapture.result);
  await provePhone(stickyServer, issue.credential, 'sticky-phone', '04ee2004');
  const stickyBefore = structuredClone(h.disk);
  configuredToken = 'legacy-token';
  try {
    for (const cmd of phoneCommands('sticky-legacy','04ee2004')) await phonePost(stickyServer,'legacy-token')(cmd).expect(403);
    expect(h.disk).toEqual(stickyBefore);
  } finally { configuredToken = issue.credential; }
  const activeWeb = browserPost(express().use(activeCapture.result));
  const activeUid = '04ab5679';
  const activeView = (await activeWeb({op:'read',uid:activeUid}).expect(200)).body.admin;
  const activeMapped = (await activeWeb({op:'map',uid:activeUid,revision:activeView.revision,contentId:'plex:111'}).expect(200)).body.admin;
  expect(activeMapped.mapping.contentId).toBe('plex:111');
  const activeDisk = structuredClone(h.disk);
  await activeWeb({op:'unknown',uid:activeUid}).expect(400);
  sessionActive = false;
  await activeWeb({op:'remove',uid:activeUid,revision:activeMapped.revision}).expect(401);
  sessionActive = true;
  expect(h.disk).toEqual(activeDisk);
  // Map and remove also need read, so a writer whose read is denied changes nothing.
  const withRead = activeRuntime.policies.read('home');
  activeRuntime.policies.activate('home', withRead.revision, { ...withRead, grants: [...withRead.grants, { id:'web-read-deny',
    action:'nfc.household.read', effect:'deny', scope:'household', grantee:{kind:'person',id:browser.personId} }] });
  for (const command of [{op:'read',uid:activeUid}, {op:'map',uid:activeUid,revision:activeMapped.revision,contentId:'plex:222'},
    {op:'remove',uid:activeUid,revision:activeMapped.revision}]) await activeWeb(command).expect(403);
  const denied = activeRuntime.policies.read('home');
  activeRuntime.policies.activate('home', denied.revision, { ...denied, grants: withRead.grants });
  expect((await activeWeb({op:'read',uid:activeUid}).expect(200)).body.admin.revision).toBe(activeMapped.revision);
  expect((await activeWeb({op:'remove',uid:activeUid,revision:activeMapped.revision}).expect(200)).body.admin.state).toBe('unmapped');
  const read = compiled.permissions.find(p => p.id === 'nfc.tags.read');
  expect(read).toMatchObject({ serviceId:'nfc', resourceType:'device', scope:'household',
    defaultRoles:['admin','owner'], effects:['read'], authority:null, sensitive:false });
  expect(catalog.action(read.id)).toMatchObject({ relationship:'device-owner', authority:null });
  expect(read.operations).toHaveLength(4);
  const householdActions = ['read', 'map', 'remove'].map(op => 'nfc.household.' + op);
  for (const id of householdActions) {
    expect(compiled.permissions.find(p => p.id === id)).toMatchObject({ serviceId:'nfc', resourceType:'household',
      scope:'household', defaultRoles:['admin','owner'], sensitive:false, authority:'admin',
      effects:[id.endsWith('.read') ? 'read' : 'write'] });
    expect(catalog.action(id)).toMatchObject({ authority:'admin', callerKinds:['account'], surfaces:['browser'], proof:['session'] });
  }
  expect(read.operations.filter(op => op.conditional)).toHaveLength(3);
  expect(compiled.openApi.paths['/api/v1/device/{deviceId}/nfc/admin'].post['x-dayside-iam'].variants.map.additionalActions)
    .toEqual(['nfc.tags.read']);
  installPolicy(runtime);
  const app = express().use(capture.result);
  await provePhone(app, issue.credential, 'reviewed-phone', '04ee2005');
  const escape = (id, token, body) => request(app).post(path + id + '/tablet-escape')
    .set('X-Forwarded-Proto', 'https').set('X-Dayside-Device', 'fleet:' + id).set('Authorization', 'Bearer ' + token).send(body);
  const issueTablet = credentialId => registry.issue({ ctx: { householdId: 'home' }, householdId: 'home', credentialId });
  const t = await issueTablet('t'), u = await issueTablet('u');
  const ask = { op: 'ask', approverId: 'p' };
  await escape('phone', issue.credential, ask).expect(401);
  await escape('t', u.credential, ask).expect(403);
  const savedGrants = grants;
  grants = grants.filter(g => g.id !== 'escape.person.t');
  installPolicy(runtime);
  await escape('t', t.credential, ask).expect(403);
  grants = savedGrants;
  installPolicy(runtime);
  await escape('t', t.credential, ask).expect(200);
  await escape('t', t.credential, ask).expect(429, { ok: false, code: 'JUST_ASKED' });
  expect(await tabletEscape.approved('home', { deviceId: 't', requestId: 'r', subjectId: 'p',
    approver: { userId: 'p', deviceId: 'f', keyId: 'k', biometric: true } })).toEqual({ ok: true });
  const take = { op: 'take', requestId: 'r' };
  await escape('u', u.credential, take).expect(200, { state: 'closed' });
  await escape('t', t.credential, take).expect(200, { state: 'approved' });
  await registry.revoke({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 't', expectedVersion: 1 });
  await escape('t', t.credential, ask).expect(401);
  await enrollment(app, options).expect(403);
  device.otp_admin = true;
  await enrollment(app, options, 'wrong').expect(401);
  await request(app).post(path + 'phone/otp/enroll').set('X-Forwarded-Proto', 'https').send(options).expect(401);
  await enrollment(app, options).set('X-Dayside-Device', 'fleet:someone-else').expect(401);
  await enrollment(app, options, issue.credential, 'http').expect(403);
  await enrollment(app, options).expect(403);
  const setRoles = (roles, revision) => runtime.memberships.write('home', {
    householdId: 'home', schema: 'household-memberships/v1', revision, members: [{ ...member, roles, revision }, browser, keeper],
  });
  setRoles(['admin'], 2);
  const otpRequest = { op: 'issue', owner: { type: 'user', id: device.owner }, requestId: randomUUID() };
  const start = await enrollment(app, otpRequest).expect(428);
  const signed = { ...otpRequest, proof: signedAdminProof(start.body.subject, start.body.challenge, { context: 'otp:enroll' }) };
  const result = await enrollment(app, signed);
  expect(result.status).toBe(200);
  expect(result.headers['cache-control']).toContain('no-store');
  expect(typeof result.body.secret).toBe('string');
  await enrollment(app, signed).expect(403);
  const listing = await enrollment(app, { op: 'assignments' }).expect(200);
  expect(listing.headers['cache-control']).toContain('no-store');
  expect(listing.body.cards[0]).not.toHaveProperty('secret');
  const assignment = { op: 'assign', cardId: 'sample-card', owners: [otpRequest.owner],
    revision: listing.body.cards[0].revision, requestId: randomUUID() };
  const change = await enrollment(app, assignment).expect(428);
  const approved = { ...assignment,
    proof: signedAdminProof(change.body.subject, change.body.challenge, { context: 'otp:assign' }) };
  await enrollment(app, approved).expect(200, { ok: true });
  await enrollment(app, approved).expect(409);
  grants = grants.filter(g => !(g.action === 'otp.cards.enroll' && g.grantee.kind === 'person'));
  installPolicy(runtime);
  await enrollment(app, options).expect(403);
  await enrollment(app, { op: 'assignments' }).expect(403);
  setRoles(['teacher'], 3);
  const post = (suffix, body, token = issue.credential, id = 'phone') =>
    request(app).post(path + id + '/nfc/' + suffix).set('Authorization', 'Bearer ' + token).send(body);
  await post('admin', { ...legacyBody, requestId: 'req-legacy2' }, 'legacy-token').expect(401);
  // Even if someone restores the old independently valid inbox token after
  // activation, the active contract has no legacy fallback.
  configuredToken = 'legacy-token';
  await post('admin', { ...legacyBody, requestId: 'req-legacy2' }, 'legacy-token').expect(403);
  configuredToken = issue.credential;
  expect((await post('admin', { ...legacyBody, requestId: 'req-legacy3' })).body.status).toBe('mapped');
  const after = [await post('admin', { ...body, op: 'delete' }), await post('admin', body, 'wrong')];
  expect(after.map(r => r.status)).toEqual(before.map(r => r.status));
  device.nfc_admin = false;
  expect((await post('admin', body)).status).toBe(disabledBefore.status);
  device.nfc_admin = true;
  const readRequest = {op:'read',requestId:'read-list'};
  const phone = await post('admin',readRequest).expect(200);
  expect(phone.body).toMatchObject({status:'listed',canMap:true,canRemove:true});
  const web = browserPost(app);
  // Both built-in defaults work through the mounted adapter without explicit grants.
  const reviseMembership = (accountId, roles, ageClass = 'adult') => {
    const snapshot = runtime.memberships.read('home');
    const revision = snapshot.revision + 1;
    runtime.memberships.write('home', { ...snapshot, revision,
      members: snapshot.members.map(m => m.accountId === accountId ? {...m, roles, revision, ageClass} : m) });
  };
  const setBrowser = (roles, ageClass) => reviseMembership(browser.accountId, roles, ageClass);
  // Rehearse both guides with their wire examples on a separate, single-tag seed.
  const pilot = build({ files: { 'triggers/bindings/nfc/books': {}, 'triggers/bindings/nfc/stickers': {} } });
  const { manager } = createPhoneNfcTagAdmin({ householdId: 'home', tags: pilot.repo,
    deviceConfigOf: () => null, ...sampleNfcHousehold(), deviceProofs, logger });
  const pilotRuntime = createAccessFoundation({ configService, dataService, contractRegistry: choose(false) });
  pilotRuntime.routes = runtime.routes;
  pilotRuntime.eligibilityConflicts = runtime.eligibilityConflicts;
  const mountedPilot = await captureRuntime(pilotRuntime, manager);
  const pilotCatalog = pilotRuntime.installContracts(observedWithSpa(mountedPilot));
  const station = express().use(mountedPilot.result);
  const pilotPost = browserPost(station);
  const route = '/api/v1/admin/household/nfc';
  const contract = pilotCatalog.openApi.paths[route].post;
  const examples = block => block.content['application/json'].examples;
  const { read: list, detail: inspectTag, map, remove: clearTag } = examples(contract.requestBody);
  const success = examples(contract.responses[200]);
  const writes = contract.responses[200]['x-variant-responses'];
  const requestSchema = contract.requestBody.content['application/json'].schema;
  for (const { value } of [list, inspectTag, map, clearTag]) {
    expect(validateApiPayload(requestSchema, value, {})).toEqual([]);
  }
  for (const response of Object.values(writes)) {
    const { schema, examples } = response.content['application/json'];
    for (const { value } of Object.values(examples)) expect(validateApiPayload(schema, value, {})).toEqual([]);
  }
  const empty = structuredClone(pilot.disk);
  setBrowser(['member']);
  for (const { value } of [list, inspectTag, map, clearTag]) {
    await request(station).post(route).send(value).expect(401);
    await pilotPost(value).expect(403);
  }
  setBrowser(['admin']);
  expect((await pilotPost(list.value).expect(200)).body).toMatchObject(success.list.value);
  const initial = (await pilotPost(inspectTag.value).expect(200)).body;
  expect(initial).toMatchObject(success.detail.value);
  const { contentId, ...noTarget } = map.value;
  for (const invalid of [noTarget, { ...map.value, personId: 'other' }, { ...clearTag.value, contentId },
    { ...inspectTag.value, revision: initial.admin.revision }]) {
    expect(validateApiPayload(requestSchema, invalid, {})).not.toEqual([]);
    await pilotPost(invalid).expect(400, contract.responses[400].content['text/plain'].examples.sample.value);
  }
  expect(pilot.disk).toEqual(empty);
  expect(map.value).toMatchObject({ uid: initial.admin.uid, revision: initial.admin.revision });
  // A second editor gets there first. The old revision must never overwrite it.
  await pilotPost({ ...map.value, contentId: 'plex:222' }).expect(200);
  const intervening = structuredClone(pilot.disk);
  expect((await pilotPost(map.value).expect(409)).body).toEqual(examples(contract.responses[409]).sample.value);
  const fresh = (await pilotPost(inspectTag.value).expect(200)).body.admin;
  expect(fresh.mapping.contentId).toBe('plex:222');
  expect(pilot.disk).toEqual(intervening);
  const mappedResult = (await pilotPost({ ...map.value, revision: fresh.revision }).expect(200)).body;
  expect(mappedResult).toMatchObject(examples(writes.map).mapped.value);
  const saved = mappedResult.admin;
  expect(saved).toMatchObject({ uid: inspectTag.value.uid, state: 'mapped', mapping: { contentId: map.value.contentId } });
  const assignedDisk = structuredClone(pilot.disk);
  expect((await pilotPost(inspectTag.value).expect(200)).body.admin).toEqual(saved);
  expect(pilot.disk).toEqual(assignedDisk);
  expect(clearTag.value).toMatchObject({ uid: saved.uid, revision: saved.revision });
  const staleClear = await pilotPost({ ...clearTag.value, revision: initial.admin.revision }).expect(409);
  expect(staleClear.body).toEqual(examples(contract.responses[409]).sample.value);
  expect(pilot.disk).toEqual(assignedDisk);
  const cleared = await pilotPost(clearTag.value).expect(200);
  expect(cleared.body).toMatchObject(examples(writes.remove).cleared.value);
  expect((await pilotPost(inspectTag.value).expect(200)).body.admin).toEqual(cleared.body.admin);
  expect(pilot.observed).toEqual([]);
  const adminApi = suffix => request(app).get('/api/v1/admin/access' + suffix).set('Cookie', 'sid=x');
  const baselineDisk = structuredClone(h.disk);
  await web({op:'unknown'}).expect(400);
  await web({op:'read', householdId:'foreign'}).expect(403);
  expect(h.disk).toEqual(baselineDisk);
  expect((await web({op:'read'}).expect(200)).body.tags).toEqual(phone.body.tags);
  expect(h.disk).toEqual(baselineDisk);
  const uid = '04ab1234';
  for (const role of ['admin', 'owner']) {
    setBrowser([role]);
    const view = (await web({op:'read',uid}).expect(200)).body.admin;
    expect(view.canMap).toBe(true);
    const saved = (await web({op:'map',uid,revision:view.revision,contentId:'plex:111'}).expect(200)).body.admin;
    expect(saved.mapping.contentId).toBe('plex:111');
    expect((await web({op:'remove',uid,revision:saved.revision}).expect(200)).body.admin.state).toBe('unmapped');
    const discovery = (await adminApi('/catalog').expect(200)).body.permissions;
    for (const id of householdActions) expect(discovery.find(p => p.id === id)).toEqual({ ...compiled.permissions.find(p => p.id === id), callerKinds: ['account'], path: id });
    expect(discovery.find(p => p.id === read.id)).toEqual({ ...read, callerKinds: ['device', 'account'], path: read.id });
  }
  const beforeCustom = runtime.policies.read('home');
  const customRoles = [
    { id:'reader', name:'Reader', direct:[read.id], parents:[] },
    { id:'nfc-all', name:'NFC all', direct:[], parents:[], selectors:[{serviceId:'nfc',effects:'*',includeFuture:true}] },
    { id:'nfc-reader', name:'NFC reader', direct:[], parents:[], selectors:[{serviceId:'nfc',effects:['read'],includeFuture:true}] },
    { id:'inherits-admin', name:'Inherits admin', direct:[], parents:['admin'] },
  ];
  const assigned = { ...beforeCustom, grants:[...beforeCustom.grants, ...['access.policy.read','grants.change'].filter(id => catalog.action(id)).map(action => ({
    id:action,action,scope:'household',effect:'allow',grantee:{kind:'role',id:'owner'},
  }))], roles:customRoles, assignments:customRoles.map(role => ({
    id:'assign-'+role.id,roleId:role.id,subject:{kind:'person',id:browser.personId},resource:null,
  })) };
  runtime.policies.activate('home',beforeCustom.revision,assigned);
  const projection = (await adminApi('').expect(200)).body;
  expect(projection.canChange).toBe(true);
  expect(projection.roleActions).toContain(read.id);
  for (const id of householdActions) expect(projection.roleActions).not.toContain(id);
  for (const role of ['admin','owner']) expect(projection.roles.find(r => r.id === role).direct).toEqual(expect.arrayContaining(householdActions));
  for (const role of customRoles) {
    const summary = projection.roles.find(r => r.id === role.id);
    for (const id of householdActions) expect([...summary.direct,...summary.inherited.map(r => r.action),...summary.futureActions]).not.toContain(id);
  }
  expect(projection.roles.find(r => r.id === 'nfc-reader').direct).toEqual([read.id]);
  for (const id of householdActions) {
    expect(projection.permissions.find(row => row.personId === browser.personId && row.action === id)).toMatchObject({access:'allowed',editable:false});
    const current = runtime.policies.read('home');
    expect(() => runtime.policies.activate('home',current.revision,{
      ...current,roles:[...customRoles,{id:'restricted',name:'Restricted',direct:[id],parents:[]}],
    })).toThrow();
  }
  // Even a direct policy allow cannot replace verified administrator authority.
  const withCustom = runtime.policies.read('home');
  runtime.policies.activate('home',withCustom.revision,{...withCustom,grants:[...withCustom.grants,
    ...householdActions.map(action => ({id:'attempt-'+action,action,scope:'household',effect:'allow',
      grantee:{kind:'person',id:browser.personId}}))]});
  const noAuthorityDisk = structuredClone(h.disk);
  const deniedView = (await web({op:'read',uid}).expect(200)).body.admin;
  for (const [roles,ageClass] of [[['member'],'adult'],[['member'],'child']]) {
    setBrowser(roles,ageClass);
    await web({op:'read'}).expect(403);
    await web({op:'map',uid,revision:deniedView.revision,contentId:'plex:2'}).expect(403);
    await web({op:'remove',uid,revision:deniedView.revision}).expect(403);
    expect(h.disk).toEqual(noAuthorityDisk);
    for (const action of householdActions) expect(await runtime.accessService.authorize({householdId:'home',
      actor:{kind:'account',id:browser.accountId},surface:'browser',
      evidence:[{kind:'session',expiresAt:Date.now()+60000}]},action,
      {type:'household',id:'home',householdId:'home'})).toMatchObject({effect:'deny',reason:'forbidden'});
  }
  setBrowser(['admin']);
  const current = runtime.policies.read('home');
  runtime.policies.activate('home',current.revision,beforeCustom);
  grants.push(...['read','map','remove'].map(op=>({id:'web.'+op,action:'nfc.household.'+op,scope:'household',
    effect:'allow',grantee:{kind:'role',id:'admin'}})));
  installPolicy(runtime);
  const detail=(await web({op:'read',uid:'04ff0011'}).expect(200)).body.admin;
  const edit={op:'map',uid:'04ff0011',revision:detail.revision,contentId:'plex:2'};
  for (const op of ['read', 'map', 'remove']) {
    const previous = grants;
    const beforeDenial = structuredClone(h.disk);
    const removeCommand = {op:'remove',uid:'04aa',revision:h.repo.revisionFor('04aa')};
    grants = grants.map(g => g.id === 'web.' + op ? {...g,effect:'deny'}
      : g.id === 'legacy-web-deny' ? {...g,effect:'allow'} : g);
    installPolicy(runtime);
    if (op === 'read') {
      await web({op:'read'}).expect(403);
      await web(edit).expect(403);
      await web(removeCommand).expect(403);
    } else {
      const view = (await web({op:'read',uid:'04aa'}).expect(200)).body.admin;
      expect([view.canMap,view.canRemove]).toEqual([op !== 'map',op !== 'remove']);
      const target = { op: 'read', uid: edit.uid };
      const before = (await web(target).expect(200)).body.admin;
      expect(before.revision).toBe(edit.revision);
      await web(op === 'map' ? edit : {op,uid:view.uid,revision:view.revision}).expect(403);
      expect((await web(target).expect(200)).body.admin).toEqual(before);
    }
    expect(h.disk).toEqual(beforeDenial);
    grants = previous;
    installPolicy(runtime);
  }
  const unavailable = vi.spyOn(runtime.sessionStore,'resolve').mockImplementation(() => { throw Error('offline'); });
  try {
    await web(edit).expect(503);
  } finally { unavailable.mockRestore(); }
  await web(edit).expect(200);
  await web(edit).expect(409);
  sessionActive=false;
  await web({op:'read'}).expect(401);
  sessionActive=true;
  // A device with only read access cannot write, record a scan or dispatch.
  const savedPhoneGrants = grants;
  grants = grants.filter(g => g.grantee.kind !== 'person' || !['nfc.tags.map','nfc.tags.remove','nfc.taps.submit'].includes(g.action));
  installPolicy(runtime);
  const readDisk = structuredClone(h.disk);
  const readScans = structuredClone(h.observed);
  const phoneDetail = (await post('admin',{...readRequest,uid:'04aa',lockState:'locked'}).expect(200)).body.admin;
  expect(phoneDetail).toMatchObject({canMap:false,canRemove:false});
  await post('admin',{...readRequest,uid:'04aa',revision:phoneDetail.revision,contentId:'plex:111'}).expect(400);
  await post('admin',{...body,requestId:'read-only-map'}).expect(403);
  await post('admin',{op:'remove',uid:'04aa',revision:phoneDetail.revision,requestId:'read-only-remove',lockState:'unlocked'}).expect(403);
  await post('taps',{uid:'04aa',tapId:'read-only-tap',lockState:'unlocked'}).expect(403);
  await post('admin',readRequest,'wrong').expect(401);
  device.nfc_admin = false;
  await post('admin',readRequest).expect(403);
  device.nfc_admin = true;
  grants = grants.filter(g => !(g.action === read.id && g.grantee.kind === 'person'));
  installPolicy(runtime);
  await post('admin',readRequest).expect(403);
  for (const role of ['admin','owner']) {
    reviseMembership(member.accountId,[role]);
    await post('admin',readRequest).expect(200);
  }
  reviseMembership(member.accountId,['teacher']);
  expect(h.disk).toEqual(readDisk);
  expect(h.observed).toEqual(readScans);
  expect(handleEvent).not.toHaveBeenCalled();
  grants = savedPhoneGrants;
  installPolicy(runtime);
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
  installPolicy(runtime);
  const replay = await post('admin', body);
  const remove = await post('admin', { ...body, op: 'remove', contentId: undefined });
  device.nfc_admin = false;
  const disabled = await post('admin', body);
  await post('admin', { ...body, op: 'delete' }).expect(403);
  expect([mapped.status,wrongToken.status,challenge.status,unknown.status]).toEqual([200,401,428,400]);
  expect([replay.status,remove.status,disabled.status]).toEqual([403,403,403]);
  expect(disabled.body).toMatchObject({ ok: false, status: 'NOT_ADMIN', code: 'NOT_ADMIN' });
  expect(h.disk).toEqual(afterMap);
  device.nfc_admin = true;
  const tap = { tapId: 'tap-example1', uid: '04aa', lockState: 'unlocked' };
  expect((await post('taps', tap)).body.admin?.mapping?.title).toBe('Synthetic book');
  const sticker = { ...tap, uid: '04bb', tapId: 'tap-sticker-1' };
  expect((await post('taps', sticker)).body.label).toBe('Synthetic book');
  expect(handleEvent).toHaveBeenCalledOnce();
  grants = grants.filter(g => g.action !== 'nfc.tags.read');
  installPolicy(runtime);
  await post('admin',readRequest).expect(403);
  await post('admin',{...edit,requestId:'new-edit1'}).expect(403);
  observeOutcome('nfc.taps', 'conditional', await post('taps',{...sticker,edit:true,tapId:'edit-sticker'}).expect(403));
  expect(handleEvent).toHaveBeenCalledOnce();
  const noView = observeOutcome('nfc.taps', 'conditional', await post('taps', tap));
  expect(noView.status).toBe(200);
  expect(noView.body).not.toHaveProperty('admin');
  expect(noView.text).not.toContain('Synthetic book');
  const cachedSticker = await post('taps', sticker);
  expect(cachedSticker.body).not.toHaveProperty('label');
  expect(cachedSticker.text).not.toContain('Synthetic book');
  expect(handleEvent).toHaveBeenCalledOnce();
  const newTap = await post('taps', { ...sticker, tapId: 'tap-sticker-2' });
  expect(newTap.text).not.toContain('Synthetic book');
  expect(handleEvent).toHaveBeenCalledTimes(2);
  const proofTap = { ...sticker, tapId: 'tap-proof-1' };
  const issued = deviceProofs.issueChallenge({ deviceId: 'phone', context: 'nfc:tap', subject: proofTap.tapId });
  const tapProof = signedAdminProof(proofTap.tapId, issued.challenge, { context: 'nfc:tap' });
  const proved = await post('taps', { ...proofTap, proof: tapProof });
  expect(proved.status).toBe(200);
  expect(proved.text).not.toContain('Synthetic book');
  expect(handleEvent).toHaveBeenCalledTimes(3);
  observeOutcome('nfc.taps', 'invalid-context', await post('taps', { ...proofTap, proof: tapProof }).expect(401));
  await post('taps', proofTap).expect(400);
  expect(handleEvent).toHaveBeenCalledTimes(3);
  // Removing nfc_admin cannot declassify a cached receipt created while the
  // phone was administering tags, even though fresh ordinary taps need submit only.
  device.nfc_admin = false;
  const formerlyAdmin = await post('taps', sticker);
  expect(formerlyAdmin.body).not.toHaveProperty('label');
  expect(formerlyAdmin.text).not.toContain('Synthetic book');
  const formerView = await post('taps', tap);
  expect(formerView.body).not.toHaveProperty('admin');
  expect(formerView.text).not.toContain('Synthetic book');
  expect(handleEvent).toHaveBeenCalledTimes(3);
  const ordinaryTap = { ...sticker, tapId: 'tap-ordinary-1' };
  const ordinary = observeOutcome('nfc.taps', 'positive', await post('taps', ordinaryTap));
  expect(ordinary.body).toMatchObject({ ok: true, status: 'triggered',
    label: 'Synthetic book', response: { title: 'Synthetic book' } });
  expect((await post('taps', ordinaryTap)).body).toEqual(ordinary.body);
  expect(handleEvent).toHaveBeenCalledTimes(4);
  const ordinaryProofTap = { ...sticker, tapId: 'tap-ordinary-proof' };
  const ordinaryChallenge = deviceProofs.issueChallenge({ deviceId: 'phone', context: 'nfc:tap', subject: ordinaryProofTap.tapId });
  const ordinaryProof = signedAdminProof(ordinaryProofTap.tapId, ordinaryChallenge.challenge, { context: 'nfc:tap' });
  const ordinarySigned = await post('taps', { ...ordinaryProofTap, proof: ordinaryProof });
  expect(ordinarySigned.body).toMatchObject({ status: 'triggered',
    label: 'Synthetic book', response: { title: 'Synthetic book' } });
  await post('taps', { ...ordinaryProofTap, proof: ordinaryProof }).expect(401);
  expect(handleEvent).toHaveBeenCalledTimes(5);
  device.nfc_admin = true;
  expect((await post('taps', ordinaryTap)).body).not.toHaveProperty('label');
  device.nfc_admin = false;
  expect((await post('taps', ordinaryTap)).body).not.toHaveProperty('label');
  expect(handleEvent).toHaveBeenCalledTimes(5);
  device.nfc_admin = true;
  grants.push(grant('nfc.tags.read', 'person', member.personId));
  installPolicy(runtime);
  grants = grants.filter(g => !(g.action === 'nfc.taps.submit' && g.grantee.kind === 'person'));
  installPolicy(runtime);
  observeOutcome('nfc.taps', 'denied', await post('taps', { ...tap, tapId: 'tap-example2' }).expect(403));
  // Read access alone cannot substitute for map or submit.
  await post('admin', body).expect(403);
  grants = grants.filter(g => g.action !== 'nfc.tags.read');
  grants.push(grant('nfc.tags.map', 'person', member.personId));
  installPolicy(runtime);
  describeContent.mockClear();
  const writeOnly = await post('admin', { ...body, uid: '04ff0011', requestId: 'req-write-only' });
  expect(writeOnly.status).toBe(200);
  expect(writeOnly.body).toMatchObject({ok:false,code:'READ_REQUIRED'});
  expect(h.repo.describeNfcTag('04ff0011').content.contentId).toBe('plex:2');
  expect(writeOnly.text).not.toMatch(/Synthetic book|synthetic-thumb|admin/);
  expect(describeContent).not.toHaveBeenCalled();
  const cachedLocked = await post('admin', { ...body, lockState: 'locked' });
  expect(cachedLocked.body.status).toBe('UNLOCK_REQUIRED');
  device.owner = 'other-user';
  await post('admin', body).expect(403);
  device.owner = 'user_1';
  // The actual mounted NFC resolver must supply the same current enrollment
  // identity as Admin authoring. A valid token on a removed enrollment cannot
  // reuse a previously authorized assignment.
  const phoneEnrollment = { kind: 'device', id: 'phone', credentialId: 'phone-key', usages: ['phone-inbox'],
    ownerPersonId: member.personId, grants: credentialGrants };
  dataService.household.writeAtomic('auth/workloads', { entries: [phoneEnrollment] }, 'home');
  grants = grants.filter(g => !(g.action === 'nfc.tags.map' && g.grantee.kind === 'person'));
  const snapshot = runtime.policies.read('home');
  runtime.policies.activate('home', snapshot.revision, { ...snapshot, grants,
    roles: [{ id: 'scoped-map', name: 'Map', direct: ['nfc.tags.map'], parents: [] }],
    assignments: [{ id: 'map-on-phone', roleId: 'scoped-map', subject: { kind: 'person', id: member.personId },
      subjectAccountId: member.accountId, resource: { type: 'device', id: 'phone' }, targetBinding: nfcDeviceBinding(issue.metadata) }],
  });
  const pinnedMap = { ...body, uid: '04fa', requestId: 'req-pinned-map' };
  await post('admin', pinnedMap).expect(200);
  dataService.household.writeAtomic('auth/workloads', { entries: [] }, 'home');
  await post('admin', pinnedMap).expect(403);
  dataService.household.writeAtomic('auth/workloads', { entries: [phoneEnrollment] }, 'home');
  // An owner does the same from Admin: a Teacher role that may map tags, for
  // one person on one phone. Every step is a request to the mounted routes.
  setBrowser(['admin', 'owner']);
  reviseMembership(member.accountId, ['member']);
  session.proofAt = Date.now();
  const clean = runtime.policies.read('home');
  runtime.policies.activate('home', clean.revision, { ...clean, roles: [], assignments: [],
    grants: [...grants.filter(g => g.grantee.kind !== 'person' || g.action.startsWith('nfc.household.')), grant('nfc.tags.read', 'device', 'phone'),
      ...['explorer.view', 'explorer.simulate'].map(action => ({ id: 'lesson.' + action, action, scope: 'household',
        effect: 'allow', grantee: { kind: 'person', id: member.personId } })),
      ...['admin.enter', 'access.policy.read', 'access.policy.write', 'grants.change'].filter(id => catalog.action(id)).map(action => ({ id: 'owner.' + action, action, scope: 'household',
        effect: 'allow', grantee: { kind: 'role', id: 'owner' } }))] });
  const send = (suffix, payload) => request(app).post('/api/v1/admin/access' + suffix).set('Cookie', 'sid=x').send(payload);
  const publish = async candidate => {
    const revision = runtime.policies.read('home').revision;
    const draft = await send('/preview', { candidate: { householdId: 'home', ...candidate }, revision });
    expect(draft.status, draft.text).toBe(200);
    const saved = await send('/activate', { digest: draft.body.digest, revision });
    expect(saved.status, saved.text).toBe(200);
  };
  const lessonMap = { ...body, uid: '04fb0011', requestId: 'req-lesson-map' };
  const reviewPhoneOwner = (variant, deviceId = 'phone') => send('/effective', {
    subject: { kind: 'person', id: member.personId }, action: 'nfc.tags.' + variant,
    resource: { type: 'device', id: deviceId, householdId: 'home' }, revision: runtime.policies.read('home').revision,
  });
  const explain = (variant, deviceId = 'phone') => request(app).post('/api/v1/admin/api-explorer/explain')
    .set('Cookie', 'sid=phone-owner').send({ operationId: 'nfc.admin', variant, params: { deviceId } });
  const verdict = ({ effect, reason, policyRevision }) => ({ effect, reason, policyRevision });
  const teacher = expect.objectContaining({ roleId: 'teacher' });
  // Explorer shows the read that five NFC operations also need to somebody who
  // holds it, and says no more than "unresolved" to somebody who does not.
  const settled = runtime.policies.read('home'), beforeExplorer = structuredClone(h.disk);
  const withGrants = extra => runtime.policies.activate('home', runtime.policies.read('home').revision,
    { ...runtime.policies.read('home'), grants: [...settled.grants, ...extra] });
  const seenInExplorer = async (sid, operationId, variant, params) => {
    const as = (method, path) => request(app)[method]('/api/v1/admin/api-explorer' + path).set('Cookie', 'sid=' + sid);
    const discovery = await as('get', '/catalog').expect(200);
    const { openApi, permissions } = discovery.body;
    const listed = Object.values(openApi.paths).flatMap(path => Object.values(path)).filter(row => row.operationId === operationId)
      .flatMap(row => Object.entries(row['x-dayside-iam'].variants)).filter(([id]) => id === variant).map(([, row]) => row);
    const simulated = await as('post', '/explain').send({ operationId, variant, params }).expect(200);
    return { listed, permissions, simulated: simulated.body, document: discovery.text, openApi };
  };
  const phoneOwnerMay = action => ({ ...grant(action, 'person', member.personId), id: 'explorer.' + action });
  const administratorMay = (action, effect) => ({ id: `explorer.${effect}.${action}`, action, scope: 'household', effect,
    grantee: { kind: 'person', id: browser.personId } });
  const operationOf = (action, variant) => catalog.inventory().contracts.find(row => row.action === action && row.variant === variant).operationId;
  for (const [action, variant, read] of [
    ['nfc.tags.map', 'map', 'nfc.tags.read'], ['nfc.tags.remove', 'remove', 'nfc.tags.read'], ['nfc.taps.submit', '', 'nfc.tags.read'],
    ['nfc.household.map', 'map', 'nfc.household.read'], ['nfc.household.remove', 'remove', 'nfc.household.read'],
  ]) for (const held of [true, false]) {
    const phone = action.startsWith('nfc.tags.') || action === 'nfc.taps.submit', label = `${action} ${held ? 'with' : 'without'} ${read}`;
    // An administrator holds the household's own read by default, so there it is taken away by name.
    withGrants(phone ? [phoneOwnerMay(action), ...held ? [phoneOwnerMay(read)] : []]
      : [...['explorer.view', 'explorer.simulate', action].map(id => administratorMay(id, 'allow')), administratorMay(read, held ? 'allow' : 'deny')]);
    const { listed, permissions, simulated, document, openApi } = await seenInExplorer(
      phone ? 'phone-owner' : 'x', operationOf(action, variant), variant, phone ? { deviceId: 'phone' } : {});
    expect(listed.map(row => row.additionalActions), label).toEqual([held ? [read] : []]);
    if (held && action === 'nfc.taps.submit') {
      expect(listed[0].additionalActionConditions, label).toEqual({ 'nfc.tags.read': 'tag_lookup' });
      expect(document).toContain('tag_lookup');
      const taps = '/api/v1/device/{deviceId}/nfc/taps';
      expect(openApi.paths[taps].post.responses).toEqual(compiled.openApi.paths[taps].post.responses);
    } else {
      expect(listed[0], label).not.toHaveProperty('additionalActionConditions');
    }
    if (!held) {
      expect(document, label).not.toContain(read);
      if (phone) expect(document, label).not.toContain('tag_lookup');
    }
    expect(permissions.some(row => row.id === read), label).toBe(held);
    expect(simulated, label).toMatchObject({ effect: 'allow', mode: 'simulation' });
    expect(simulated.additionalPermissions, label).toEqual({ unresolved: !held,
      decisions: held ? [expect.objectContaining({ action: read, effect: 'allow' })] : [] });
  }
  runtime.policies.activate('home', runtime.policies.read('home').revision, { ...runtime.policies.read('home'), grants: settled.grants });
  expect(h.disk).toEqual(beforeExplorer);
  const beforeGrant = (await reviewPhoneOwner('map').expect(200)).body;
  expect(beforeGrant.effect).toBe('deny');
  expect(beforeGrant.roleSources).not.toContainEqual(teacher);
  await explain('map').expect(404);
  await post('admin', lessonMap).expect(403);
  await publish({ kind: 'saveRole', role: { id: 'teacher', name: 'Teacher', direct: ['nfc.tags.map', 'nfc.tags.read'], parents: [], selectors: [] } });
  await publish({ kind: 'assign', assignment: { id: 'lesson-phone', roleId: 'teacher',
    subject: { kind: 'person', id: member.personId }, resource: { type: 'device', id: 'phone' } } });
  // The owner reviewing someone else cannot lend them a session. The
  // signed-in phone owner still cannot lend Explorer the device's proof.
  const beforeSimulation = structuredClone(h.disk);
  const matrix = (await reviewPhoneOwner('map').expect(200)).body;
  const simulation = (await explain('map').expect(200)).body;
  expect(matrix).toMatchObject({ effect: 'deny', reason: 'unauthenticated', conditional: true, unmetConditions: ['session'],
    roleSources: expect.arrayContaining([teacher]), policyRevision: runtime.policies.read('home').revision });
  expect(simulation).toMatchObject({ effect: 'allow', reason: 'granted', mode: 'simulation', policyRevision: matrix.policyRevision,
    roleSources: expect.arrayContaining([teacher]), conditional: true, unmetConditions: ['device'] });
  const removal = (await reviewPhoneOwner('remove').expect(200)).body;
  expect(removal.effect).toBe('deny');
  expect(removal.roleSources).not.toContainEqual(teacher);
  await reviewPhoneOwner('map', 'other-phone').expect(403);
  await explain('remove').expect(404);
  await explain('map', 'other-phone').expect(404);
  expect(h.disk).toEqual(beforeSimulation);
  device.nfc_admin_require = 'biometric';
  const lessonChallenge = await post('admin', lessonMap).expect(428);
  expect(lessonChallenge.body.code).toBe('CONFIRMATION_REQUIRED');
  expect(h.disk).toEqual(beforeSimulation);
  const lessonProof = signedAdminProof('map:04fb0011:plex:111:req-lesson-map', lessonChallenge.body.challenge);
  liveDecisions.length = 0;
  expect((await post('admin', { ...lessonMap, proof: lessonProof }).expect(200)).body.status).toBe('mapped');
  device.nfc_admin_require = 'unlock';
  expect(liveDecisions.map(verdict)).toContainEqual(verdict(simulation));
  expect(h.repo.describeNfcTag('04fb0011').content.contentId).toBe('plex:111');
  const lessonDisk = structuredClone(h.disk);
  await post('admin', { op: 'remove', uid: '04fb0011', requestId: 'req-lesson-remove', lockState: 'unlocked' }).expect(403);
  await post('admin', { ...lessonMap, requestId: 'req-lesson-other' }, otherIssue.credential, 'other-phone').expect(403);
  expect(h.disk).toEqual(lessonDisk);
  // The grant survives a restart, which reads everything from the saved files.
  const restart = async () => {
    const next = createAccessFoundation({ configService, dataService, contractRegistry: choose(false) });
    next.routes = runtime.routes;
    next.eligibilityConflicts = () => false;
    const mounted = await captureRuntime(next);
    next.installContracts(observedWithSpa(mounted));
    return express().use(mounted.result);
  };
  const restarted = await restart(), again = phonePost(restarted, issue.credential);
  await again({ ...lessonMap, uid: '04fb0022', requestId: 'req-lesson-restart' }).expect(200);
  await again({ op: 'remove', uid: '04fb0022', requestId: 'req-lesson-restart-remove', lockState: 'unlocked' }).expect(403);
  // The other household's owner has the same rights at home, and none here.
  const strangers = runtime.policies.read('away');
  runtime.policies.activate('away', strangers.revision, { ...strangers,
    grants: ['admin.enter', 'grants.change', 'explorer.view', 'explorer.simulate',
      'nfc.household.read', 'nfc.household.map', 'nfc.household.remove'].map(action => ({
      id: 'stranger.' + action, action, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'owner' } })) });
  const beforeStranger = structuredClone(h.disk), homePolicy = runtime.policies.read('home');
  // At home they really do hold the right they are about to be refused here.
  const inHousehold = (person, householdId) => runtime.accessService.authorize({ householdId, surface: 'browser',
    actor: { kind: 'account', id: person.accountId }, membership: runtime.directory.forAccount(person.householdId, person.accountId),
    session: strangerSession, evidence: [{ kind: 'session', ref: strangerSession.id, expiresAt: Date.now() + 60000 }] },
  'nfc.household.map', { type: 'household', id: householdId, householdId });
  expect(await inHousehold(stranger, 'away')).toMatchObject({ effect: 'allow' });
  expect(await inHousehold(stranger, 'home')).toMatchObject({ effect: 'deny' });
  for (const server of [app, restarted]) {
    const asStranger = (method, url, payload) => request(server)[method]('/api/v1/admin' + url).set('Cookie', 'sid=stranger').send(payload);
    // Enforcement refuses at the router, which serves one household. Without it,
    // administration answers for the stranger's own household only.
    const inspected = await asStranger('get', '/access').expect(enforce ? 403 : 200);
    for (const secret of ['lesson-phone', 'teacher', member.personId, 'other-phone']) expect(inspected.text).not.toContain(secret);
    await asStranger('post', '/access/effective', { subject: { kind: 'person', id: member.personId }, action: 'nfc.tags.map',
      resource: { type: 'device', id: 'phone', householdId: 'home' }, revision: homePolicy.revision }).expect(403);
    await asStranger('post', '/api-explorer/explain', { operationId: 'nfc.admin', variant: 'map', params: { deviceId: 'phone' } }).expect(404);
    const ownRole = { candidate: { householdId: 'away', kind: 'saveRole', role: { id: 'helper', name: 'Helper', direct: ['nfc.tags.read'], parents: [], selectors: [] } },
      revision: runtime.policies.read('away').revision };
    await asStranger('post', '/access/preview', ownRole).expect(enforce ? 403 : 200);
    // Their own current revision, so only the household can be the reason.
    await asStranger('post', '/access/preview', { candidate: { householdId: 'home', kind: 'revoke', assignmentId: 'lesson-phone' },
      revision: runtime.policies.read('away').revision }).expect(403);
    const listed = await asStranger('post', '/household/nfc', { op: 'read', uid: '04fb0011' });
    expect([listed.status, listed.text.includes('Synthetic')]).toEqual([403, false]);
    for (const command of [{ op: 'map', contentId: 'plex:2' }, { op: 'remove' }]) await asStranger('post', '/household/nfc',
      { ...command, uid: '04fb0011', revision: h.repo.revisionFor('04fb0011') }).expect(403);
  }
  expect(h.disk).toEqual(beforeStranger);
  expect(runtime.policies.read('home')).toEqual(homePolicy);
  // Nor can this household change the other one.
  await send('/preview?household=away', { candidate: { householdId: 'away', kind: 'revoke', assignmentId: 'lesson-phone' },
    revision: runtime.policies.read('home').revision }).expect(403);
  expect(h.disk).toEqual(beforeStranger);
  await publish({ kind: 'revoke', assignmentId: 'lesson-phone' });
  const revoked = (await reviewPhoneOwner('map').expect(200)).body;
  expect(revoked).toMatchObject({ effect: 'deny', policyRevision: runtime.policies.read('home').revision });
  expect(revoked.roleSources).not.toContainEqual(teacher);
  expect(revoked.policyRevision).toBeGreaterThan(matrix.policyRevision);
  await explain('map').expect(404);
  liveDecisions.length = 0;
  await post('admin', { ...lessonMap, requestId: 'req-lesson-again' }).expect(403);
  expect(liveDecisions.map(verdict)).toContainEqual(expect.objectContaining({ effect: 'deny', policyRevision: revoked.policyRevision }));
  await phonePost(await restart(), issue.credential)({ ...lessonMap, requestId: 'req-lesson-revoked-restart' }).expect(403);
  expect(h.disk).toEqual(beforeStranger);
  await registry.revoke({ ctx: { householdId: 'home' }, householdId: 'home', credentialId: 'phone-key', expectedVersion: 1 });
  await post('admin', body).expect(403);
  await post('taps', tap).expect(403);
}, 120_000);
