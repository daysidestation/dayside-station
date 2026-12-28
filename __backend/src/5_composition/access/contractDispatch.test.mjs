import { expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { createVerifiedDispatch } from './verifiedDispatch.mjs';
import { createRuntimeStartup } from './runtimeStartup.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { registerHttpSelectors } from '#system/http/inspectableRouterMount.mjs';
import { captureExpressAssembly } from './httpSurfaceCapture.mjs';
import { inventory } from './operationInventory.mjs';
import { createJobDispatch } from './workloadSurfaceInventory.mjs';
import { checkCliDispatch } from './workloadPolicies.mjs';
import { checkSurfaceCoverage } from './surfaceCatalog.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { contractParentKey, dispatchContract } from './contractDispatch.mjs';
import { compileContracts } from './contractCatalog.mjs';

function credentialRegistry() {
  const records = new Map();
  return new ServiceCredentialRegistry({
    repository: {
      read: (home, id) => records.get(`${home}/${id}`) ?? null,
      write: (record, _expectedVersion, { beforeCommit }) => beforeCommit(() => records.set(`${record.householdId}/${record.credentialId}`, record)),
    },
    secrets: new NodeServiceCredentialSecrets(), now: Date.now,
    runManagementAuthorized: (_request, effect) => effect(),
  });
}

it.each([
  ['a job', { surfaceId: 'delegated-job', channel: 'job', operation: 'nobody-declared-this' }],
  ['a broker topic', { surfaceId: 'household-mqtt', channel: 'mqtt', operation: 'subscribe nobody/declared/this' }],
  ['a command', { surfaceId: 'local-operator-cli', channel: 'cli', operation: 'dscli nobody declared' }],
  ['a socket topic', { surfaceId: 'websocket', channel: 'ws', operation: 'nobody-declared-this' }],
  ['a page', { surfaceId: 'admin', channel: 'spa', operation: '/admin/nobody-declared-this' }],
])('never runs %s that no contract declares, whatever the policy would answer', async (_name, key) => {
  const catalog = new ActionCatalog(), invoke = vi.fn(), runAuthorized = vi.fn(async (_input, effect) => effect({}));
  await expect(dispatchContract({ key: { ...key, variant: '' }, input: { resource: { type: 'fixture', id: 'one', householdId: 'home' } }, invoke, catalog,
    ctx: { actor: { kind: 'service', id: 'fixture' }, householdId: 'home', surface: 'service' }, accessService: { runAuthorized, explain: runAuthorized } }))
    .rejects.toMatchObject({ accessDecision: { effect: 'deny', reason: 'unknown_operation' } });
  expect(runAuthorized).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalled();
});

it('rejects unknown operations even without CI', async () => {
  const catalog = new ActionCatalog();
  const keys = {
    job: { surfaceId: 'delegated-job', channel: 'job', operation: 'fixture', variant: '' },
    mqtt: { surfaceId: 'household-mqtt', channel: 'mqtt', operation: 'subscribe fixture', variant: '' },
    cli: { surfaceId: 'local-operator-cli', channel: 'cli', operation: 'dscli fixture run', variant: '' },
    health: { surfaceId: 'http.platform', channel: 'http', operation: 'GET /health', variant: '' },
    map: { surfaceId: 'http.fixture', channel: 'http', operation: 'POST /fixture', variant: 'map' },
  };
  const resolver = (_ctx, input) => input?.resource ?? null;
  const permissions = ['job', 'mqtt', 'cli', 'map'].map(name => ({
    id: `fixture.${name}`, label: 'Fixture permission', serviceId: 'fixture', resourceType: 'fixture', scope: 'household',
    defaultRoles: [], sensitive: false, effects: ['execute'], resolver: 'fixture',
    callerKinds: ['service'], surfaces: ['service'], proof: ['service'],
  }));
  const operations = permissions.map(p => {
    const name = p.id.split('.')[1];
    return { ...keys[name], action: p.id, access: 'protected', operationId: p.id,
      ...(name === 'map' ? { selector: { in: 'body', name: 'op', value: 'map' }, http: {
        security: [{ service: [] }], responses: { 200: { description: 'OK' } },
        requestBody: { required: true, content: { 'application/json': { schema: {
          type: 'object', required: ['op'], properties: { op: { type: 'string', enum: ['map'] } },
        } } } },
      } } : {}),
    };
  });
  operations.push({ ...keys.health, access: 'public', action: null, reason: 'Health check', operationId: 'fixture.health',
    http: { security: [], responses: { 200: { description: 'OK' } } } });
  const compiled = compileContracts({ catalog, manifests: [{ version: 1, owner: '__capabilities/device-dispatch', permissions, operations }],
    rows: operations.map(row => ({ ...row, observed: true })), resolvers: { fixture: resolver } });
  expect(compiled.issues).toEqual([]);
  const ctx = { actor: { kind: 'service', id: 'fixture' }, householdId: 'home', surface: 'service' };
  const resource = { type: 'fixture', id: 'test', householdId: 'home' };
  const allowedEffects = [];
  const blockedEffects = [];
  const accessService = { runAuthorized: vi.fn(async ({ action }, invoke) => {
    if (action !== 'fixture.cli') throw Object.assign(new Error('denied'), { accessDecision: { effect: 'deny' } });
    return invoke();
  }) };
  const run = (key, input, allowed = false) => dispatchContract({ key, ctx, input, catalog, accessService,
    invoke: () => (allowed ? allowedEffects : blockedEffects).push(key === keys.health ? 'health' : key.channel) });
  const refused = (key, input) => run(key, input).catch(error => error.accessDecision);
  expect(await refused({ ...keys.cli, operation: 'missing' }, { resource })).toMatchObject({ effect: 'deny' });
  const unknownVariant = await refused({ ...keys.map, variant: 'unknown' }, { resource });
  expect(unknownVariant.effect).not.toBe('allow');
  expect(await refused(keys.cli, { resource: { ...resource, householdId: 'foreign' } })).toMatchObject({ effect: 'deny' });
  expect(await refused(keys.job, {})).toMatchObject({ effect: 'deny' });
  expect(await refused(keys.mqtt, { resource })).toMatchObject({ effect: 'deny' });
  await run(keys.cli, { resource }, true);
  await run(keys.health, {}, true);
  expect(blockedEffects).toHaveLength(0);
  expect(allowedEffects).toEqual(['cli','health']);
  expect(accessService.runAuthorized).toHaveBeenCalledTimes(2);
});


it('does not run a generated stub before somebody has decided its access', async () => {
  const catalog = new ActionCatalog();
  const stub = { surfaceId: 'http.fixture', channel: 'http', operation: 'POST /fixture', variant: '', action: null,
    access: 'unresolved', reason: 'pending review', operationId: 'fixture.stub', http: { responses: { 200: { description: 'OK' } } } };
  const compiled = compileContracts({ catalog, manifests: [{ version: 1, owner: '__capabilities/device-dispatch', permissions: [], operations: [stub] }],
    rows: [{ ...stub, observed: true }], resolvers: {} });
  expect(compiled.issues.length).toBeGreaterThan(0);
  const invoke = vi.fn(), accessService = { runAuthorized: vi.fn(async (_request, effect) => effect()) };
  const ctx = { actor: { kind: 'service', id: 'fixture' }, householdId: 'home', surface: 'service' };
  // As the catalog knows it, and with the stub itself handed to the dispatcher.
  const { surfaceId, channel, operation, variant } = stub;
  for (const key of [{ surfaceId, channel, operation, variant }, stub]) {
    const refusal = await dispatchContract({ key, ctx, input: {}, catalog, accessService, invoke }).then(() => null, error => error);
    expect(refusal?.accessDecision).toMatchObject({ effect: 'deny' });
  }
  expect(invoke).not.toHaveBeenCalled();
  expect(accessService.runAuthorized).not.toHaveBeenCalled();
});

it('dispatches actual mounted variants once against the compiled action and refuses an unknown selector', async () => {
  const catalog = new ActionCatalog();
  const actor = { kind: 'service', id: 'fixture' };
  const grants = ['map'].map(variant => ({ id: variant, action: 'fixture.' + variant, effect: 'allow', scope: 'resource',
    grantee: actor, resource: { type: 'fixture', id: 'target' } }));
  const accessService = new AccessService({ catalog, memberships: {}, clock: Date.now,
    policies: { read: () => ({ householdId: 'home', revision: 1, grants }) } });
  const execute = vi.fn((req, res) => res.json({ op: req.body.op }));
  const parent = { surfaceId: 'unattributed-http', channel: 'http', operation: 'POST /api/v1/fixture' };
  const ctx = { actor, householdId: 'home', surface: 'service', credentialGrants: grants,
    evidence: [{ kind: 'service', expiresAt: Date.now() + 60000 }] };
  const adapter = vi.fn(({ req, res, dispatch }) => req.get('authorization') === 'Bearer verified'
    ? dispatch({ ctx, input: { target: 'target' }, revalidate: () => true }) : res.sendStatus(401));
  const runtime = { catalog, accessService, contractHttpAdapters: { [contractParentKey(parent)]: adapter } };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, enforce: false }), assemble: () => {
      const app = express();
      app.use(express.json());
      app.post('/api/v1/fixture', execute);
      registerHttpSelectors(app.router, '/api/v1/fixture', 'POST', { map: execute, remove: execute });
      return app;
    } });
  const permissions = ['map', 'remove'].map(variant => ({ id: 'fixture.' + variant, label: 'Fixture permission', serviceId: 'fixture',
    resourceType: 'fixture', scope: 'household', defaultRoles: [], sensitive: false, effects: ['write'], resolver: 'fixture',
    callerKinds: ['service'], surfaces: ['service'], proof: ['service'] }));
  const http = { security: [{ service: [] }], responses: { 200: { description: 'OK' } },
    requestBody: { required: true, content: { 'application/json': { schema: {
      type: 'object', required: ['op'], properties: { op: { type: 'string', enum: ['map', 'remove'] } },
    } } } } };
  const operations = permissions.map(p => ({ ...parent, variant: p.id.split('.')[1], action: p.id,
    selector: { in: 'body', name: 'op', value: p.id.split('.')[1] }, operationId: 'fixture.command', access: 'protected', http }));
  const manifest = { version: 1, owner: '__capabilities/device-dispatch', permissions, operations };
  const resolvers = { fixture: (_ctx, input) => ({ type: 'fixture', id: input.target, householdId: 'home' }) };
  const compile = observations => compileContracts({ catalog, manifests: [manifest], rows: inventory(observations).rows, resolvers });
  const duplicate = { ...capture, mounted: [...capture.mounted, ...capture.mounted] };
  expect(compile(duplicate).issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'duplicate' })]));
  expect(compile(capture).issues).toEqual([]);
  const send = (op, auth = 'Bearer verified') => request(capture.result).post('/api/v1/fixture').set('Authorization', auth).send({ op });
  await send('map', 'invalid').expect(401);
  await send('map').expect(200, { op: 'map' });
  await send('remove').expect(403);
  await send('unknown').expect(403);
  expect(execute).toHaveBeenCalledTimes(1);
  const resolved = inventory({ ...capture, registrations: catalog.inventory() });
  expect(resolved.rows.filter(row => row.observed).map(row => [row.variant, row.action])).toEqual([
    ['map', 'fixture.map'], ['remove', 'fixture.remove'],
  ]);
  expect(checkSurfaceCoverage({ catalog, mounted: capture.mounted }).unclassified).toEqual([]);
});


it('runs a compiled CLI binding only after the pinned workload and person have been verified', async () => {
  const catalog = new ActionCatalog();
  const key = { surfaceId: 'local-operator-cli', channel: 'cli', operation: 'dscli memory get', variant: '' };
  const actor = { kind: 'service', id: 'runner' };
  const grants = [{ id: 'read', action: 'fixture.cli', effect: 'allow', scope: 'resource',
    grantee: actor, resource: { type: 'fixture', id: 'sam' } }];
  const operation = { ...key, operationId: 'fixture.cli', action: 'fixture.cli', access: 'protected' };
  const permission = { id: 'fixture.cli', label: 'Fixture permission', serviceId: 'fixture', scope: 'system', resourceType: 'fixture', defaultRoles: [],
    sensitive: false, effects: ['read'], resolver: 'fixture', callerKinds: ['service'], surfaces: ['service'], proof: ['service'] };
  const compiled = compileContracts({ catalog, manifests: [{ version: 1, owner: '__capabilities/device-dispatch',
    permissions: [permission], operations: [operation] }], rows: [{ ...key, observed: true }],
    resolvers: { fixture: (_ctx, { receipt }) => ({ type: 'fixture', id: receipt.personId, householdId: null }) } });
  expect(compiled.issues).toEqual([]);
  const accessService = new AccessService({ catalog, memberships: {}, clock: Date.now,
    policies: { read: () => ({ householdId: null, revision: 1, grants: grants.map(grant => ({ ...grant, scope: 'system' })) }) } });
  const registry = credentialRegistry();
  const jobGrants = ['cli.memory.get', 'unknown-job'].map((id, index) => ({ id: 'job-' + index, action: 'job.run',
    scope: 'resource', grantee: actor, resource: { type: 'job.sam', id } }));
  const issue = async (credentialId, credentialGrants) => (await registry.issue({ ctx: { householdId: 'home' },
    householdId: 'home', credentialId, kind: actor.kind, id: actor.id, usages: ['job.run'], grants: credentialGrants })).credential;
  const credential = await issue('both', [...jobGrants, ...grants]);
  const transportOnly = await issue('transport-only', jobGrants);
  const permissionOnly = await issue('permission-only', grants);
  const startup = createRuntimeStartup();
  let ready = false;
  const createDispatch = credential => createJobDispatch({ registry, householdId: 'home',
    bindings: ['cli.memory.get', 'unknown-job'].map(operation => ({ principalId: 'runner', operation,
      revision: 1, ownerId: 'home', personId: 'sam', credential })),
    runtime: { catalog, accessService, contractsReady: () => ready },
    resolveScope: async () => ({ ownerId: 'home', personId: 'sam' }) });
  const dispatch = createDispatch(credential);
  const cli = { householdId: 'home', dataRoot: '/fixture', ready: () => true };
  const input = { operation: key.operation, householdId: 'home', dataRoot: '/fixture', personId: null };
  const check = dispatch => checkCliDispatch({ ...cli, dispatch }, input);
  await expect(check(dispatch)).rejects.toMatchObject({ accessDecision: { effect: 'deny' } });
  let executed;
  startup.register(async () => { executed = await check(dispatch); });
  await expect(startup.start(() => { throw new Error('compile failed'); })).rejects.toThrow('compile failed');
  expect(executed).toBeUndefined();
  await startup.start(() => { ready = true; });
  expect(executed).toBe(true);
  await expect(check(createDispatch(transportOnly))).rejects.toMatchObject({ accessDecision: { effect: 'deny' } });
  await expect(check(createDispatch(permissionOnly))).rejects.toThrow('Job grant unavailable');
  const effect = vi.fn();
  await expect(dispatch('unknown-job', effect)).rejects.toMatchObject({ accessDecision: { effect: 'deny' } });
  await expect(dispatch('unbound-job', effect)).rejects.toThrow('Job binding unavailable');
  expect(effect).not.toHaveBeenCalled();
});


it('keeps distinct permissions when a single route is mounted at two aliases', async () => {
  const catalog = new ActionCatalog();
  const effects = vi.fn((_req, res) => res.sendStatus(204));
  const runtime = { catalog, contractHttpAdapters: {}, accessService: { async runAuthorized({ action }, invoke) {
    if (action !== 'fixture.left') throw Object.assign(new Error(), { code: 'forbidden' });
    return invoke();
  } } };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, policyRuntime: () => ({ runtime, enforce: false }), assemble: () => {
    const child = express.Router().post('/command', effects);
    return express().use('/left', child).use('/right', child);
  } });
  const operations = ['left', 'right'].map(side => {
    const row = { surfaceId: 'unattributed-http', channel: 'http', operation: `POST /${side}/command`, variant: '',
      action: 'fixture.' + side, operationId: 'fixture.' + side, access: 'protected',
      http: { security: [{ service: [] }], responses: { 204: { description: 'OK' } } } };
    runtime.contractHttpAdapters[contractParentKey(row)] = ({ dispatch }) => dispatch({ ctx: { householdId: 'home' }, input: {} });
    return row;
  });
  const permissions = operations.map(row => ({ id: row.action, scope: 'household', label: 'Fixture permission', serviceId: 'fixture', resourceType: 'fixture',
    defaultRoles: [], sensitive: false, effects: ['write'], resolver: 'fixture', callerKinds: ['service'], surfaces: ['service'], proof: ['service'] }));
  expect(compileContracts({ catalog, manifests: [{ version: 1, owner: '__capabilities/device-dispatch', operations, permissions }],
    rows: inventory(capture).rows, resolvers: { fixture: () => ({ type: 'fixture', id: 'target', householdId: 'home' }) } }).issues).toEqual([]);
  await request(capture.result).post('/left/command').expect(204);
  await request(capture.result).post('/right/command').expect(403);
  expect(effects).toHaveBeenCalledTimes(1);
});


it('rejects unobserved mount and route aliases and reports the mounted contract key', async () => {
  const catalog = new ActionCatalog([{ id: 'fixture.legacy', scope: 'household', callerKinds: ['service'], surfaces: ['service'], proof: ['service'] }]);
  catalog.registerSurface({ surfaceId: 'fixture', channel: 'http', operation: 'POST /command', owner: 'fixture',
    action: 'fixture.legacy', kind: 'command', effectTarget: 'fixture.legacy' });
  const effects = vi.fn((_req, res) => res.sendStatus(204));
  const runtime = { catalog, contractHttpAdapters: {}, accessService: { runAuthorized: async (_input, invoke) => invoke() } };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, policyRuntime: () => ({ runtime, enforce: false }), assemble: () => {
    const child = express.Router().post(['/command', /^\/hidden$/], effects);
    return express().use('/api/v1', child).use(/^\/shadow/, child);
  } });
  const operation = { channel: 'http', surfaceId: 'fixture', operation: 'POST /api/v1/command', variant: '', action: 'fixture.compiled',
    operationId: 'fixture.compiled', access: 'protected', http: { security: [{ service: [] }], responses: { 204: { description: 'OK' } } } };
  runtime.contractHttpAdapters[contractParentKey(operation)] = ({ dispatch }) => dispatch({ ctx: { householdId: 'home' } });
  const permission = { id: operation.action, scope: 'household', label: 'Fixture permission', serviceId: 'fixture', resourceType: 'fixture', defaultRoles: [],
    sensitive: false, effects: ['write'], resolver: 'fixture', callerKinds: ['service'], surfaces: ['service'], proof: ['service'] };
  expect(compileContracts({ catalog, manifests: [{ version: 1, owner: '__capabilities/device-dispatch', permissions: [permission],
    operations: [operation] }], rows: inventory(capture).rows,
    resolvers: { fixture: () => ({ type: 'fixture', id: 'target', householdId: 'home' }) } }).issues).toEqual([]);
  expect(capture.mounted[0]).toMatchObject({ operation: 'POST /command', mountedOperation: 'POST /api/v1/command' });
  expect(checkSurfaceCoverage({ catalog, mounted: capture.mounted }).unclassified).toEqual([]);
  await request(capture.result).post('/api/v1/command').expect(204);
  await request(capture.result).post('/api/v1/hidden').expect(403);
  await request(capture.result).post('/shadow/command').expect(403);
  expect(effects).toHaveBeenCalledTimes(1);
});

it('verifies the compiled credential grant before a verified-event replay', async () => {
  const catalog = new ActionCatalog();
  const actor = { kind: 'service', id: 'bridge' };
  const target = { householdId: 'home', type: 'reader', id: 'desk' };
  const grant = action => ({ id: action, action, effect: 'allow', scope: 'resource', grantee: actor, resource: target });
  const permission = { id: 'fixture.fire', label: 'Fixture permission', serviceId: 'fixture', resourceType: 'reader', scope: 'household', defaultRoles: [],
    sensitive: false, effects: ['execute'], resolver: 'fixture', callerKinds: ['service'], surfaces: ['service'], proof: ['service'] };
  const key = { surfaceId: 'fixture', channel: 'http', operation: 'POST /fire', variant: '' };
  const operation = { ...key, action: permission.id, operationId: permission.id, access: 'protected',
    http: { security: [{ service: [] }], responses: { 200: { description: 'OK' } } } };
  expect(compileContracts({ catalog, manifests: [{ version: 1, owner: '__capabilities/device-dispatch', permissions: [permission],
    operations: [operation] }], rows: [{ ...key, observed: true }], resolvers: { fixture: (_ctx, input) => input.target } }).issues).toEqual([]);
  const accessService = new AccessService({ catalog, memberships: {}, clock: Date.now,
    policies: { read: () => ({ householdId: 'home', revision: 1, grants: [grant(permission.id)] }) } });
  const registry = credentialRegistry();
  const issue = (credentialId, grants) => registry.issue({ ctx: { householdId: 'home' }, householdId: 'home', credentialId,
    id: actor.id, kind: actor.kind, usages: ['trigger.fire'], grants });
  const both = await issue('both', [grant('trigger.fire'), grant(permission.id)]);
  const legacy = await issue('legacy', [grant('trigger.fire')]);
  const dispatch = createVerifiedDispatch({ householdId: 'home', catalog, accessService, runAuthorized: () => { throw new Error('legacy bypass'); } });
  const effect = vi.fn(async () => ({ ok: true }));
  const send = credential => dispatch({ target, eventId: 'one', operation: 'trigger.fire', sender: {
    verifyWorkload: (operation, target) => registry.verifyWorkload({ credential, operation, target }),
    contractDispatch: input => dispatchContract({ ...input, key, catalog, accessService }),
  } }, effect);
  expect(await send(both.credential)).toEqual({ ok: true });
  expect(await send(legacy.credential)).toMatchObject({ ok: false, code: 'AUTHORIZE_DENIED' });
  expect(effect).toHaveBeenCalledTimes(1);
});

it.each([
  {
    name: 'case-sensitive route', options: { caseSensitive: true }, alias: /^\/COMMAND$/,
    allowed: '/api/leaf/command', forbidden: '/api/leaf/COMMAND',
  },
  {
    name: 'strict route', options: { strict: true }, alias: /^\/command\/$/,
    allowed: '/api/leaf/command', forbidden: '/api/leaf/command/',
  },
  {
    name: 'case-sensitive mount below a case-insensitive prefix', options: {}, mountAlias: /^\/LEAF/,
    allowed: '/API/leaf/COMMAND/', forbidden: '/API/LEAF/COMMAND/',
  },
])('refuses the hidden regex alias of a $name', async ({ options, alias, mountAlias, allowed, forbidden }) => {
  const catalog = new ActionCatalog();
  const effect = vi.fn((_req, res) => res.sendStatus(204));
  const runtime = { catalog, contractHttpAdapters: {}, accessService: { runAuthorized: async (_input, invoke) => invoke() } };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, enforce: false }), assemble: () => {
      const leaf = express.Router(options).post(alias ? ['/command', alias] : '/command', effect);
      const parent = express.Router({ caseSensitive: true }).use(mountAlias ? ['/leaf', mountAlias] : '/leaf', leaf);
      // Prime both relative path and mount matchers with the same strings
      // under a differently configured router before reaching the contract.
      const decoy = express.Router().use('/leaf', express.Router().post('/command', (_req, res) => res.sendStatus(204)));
      return express().use('/decoy', decoy).use('/api', parent);
    } });
  const operation = { channel: 'http', surfaceId: 'unattributed-http', operation: 'POST /api/leaf/command', variant: '',
    action: 'fixture.compiled', operationId: 'fixture.compiled', access: 'protected',
    http: { security: [{ service: [] }], responses: { 204: { description: 'OK' } } } };
  runtime.contractHttpAdapters[contractParentKey(operation)] = ({ dispatch }) => dispatch({ ctx: { householdId: 'home' } });
  const permission = { id: operation.action, scope: 'household', label: 'Fixture permission', serviceId: 'fixture', resourceType: 'fixture', defaultRoles: [],
    sensitive: false, effects: ['write'], resolver: 'fixture', callerKinds: ['service'], surfaces: ['service'], proof: ['service'] };
  expect(compileContracts({ catalog, manifests: [{ version: 1, owner: '__capabilities/device-dispatch', permissions: [permission],
    operations: [operation] }], rows: inventory(capture).rows,
    resolvers: { fixture: () => ({ type: 'fixture', id: 'target', householdId: 'home' }) } }).issues).toEqual([]);
  await request(capture.result).post(allowed).expect(204);
  await request(capture.result).post(forbidden).expect(403);
  expect(effect).toHaveBeenCalledTimes(1);
});

it('keeps the actual guard, projection and command target for reviewed mounted dispatch', async () => {
  const { createAccessGuard } = await import('#api/middleware/accessGuard.mjs');
  const { createAuthorization } = await import('../../../../__capabilities/authorization/server/public.mjs');
  const policy = { scope: 'household', callerKinds: ['service'], surfaces: ['service'], proof: ['service'] };
  const catalog = new ActionCatalog(['read', 'write'].map(name => ({ id: `fixture.${name}`, ...policy })));
  catalog.registerProjection({ id: 'fixture.response', action: 'fixture.read', audience: 'actor',
    permits: ({ resource }) => resource.id === 'allowed' });
  const keys = ['read', 'write'].map(name => ({ surfaceId: 'fixture', channel: 'http', operation: `POST /fixture/${name}`, variant: '' }));
  const original = keys.map((key, index) => catalog.registerSurface({ ...key, owner: 'fixture', action: `fixture.${index ? 'write' : 'read'}`,
    ...(index ? { kind: 'command', effectTarget: 'fixture.command' } : { kind: 'data', projectionId: 'fixture.response' }) }));
  const actor = { kind: 'service', id: 'fixture' };
  const grants = ['read', 'write'].map(name => ({ id: name, action: `fixture.${name}`, effect: 'allow', scope: 'household', grantee: actor }));
  const accessService = new AccessService({ catalog, memberships: {}, clock: Date.now,
    policies: { read: () => ({ householdId: 'home', revision: 1, grants }) } });
  const ctx = { actor, householdId: 'home', surface: 'service', credentialGrants: grants,
    evidence: [{ kind: 'service', expiresAt: Date.now() + 60000 }] };
  const executed = vi.fn((req, res) => res.json({ projection: req.accessData?.projectionId ?? null }));
  let mode = 'enforce';
  const guard = createAccessGuard({ catalog, accessService, modeFor: () => mode,
    authorization: ports => createAuthorization({ catalog, accessService, ...ports }),
    resolveContext: req => req.get('Authorization') === 'Bearer verified' ? ctx : null });
  const resource = req => ({ type: 'fixture', id: req.query.target ?? 'allowed', householdId: 'home' });
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime: { catalog, accessService }, enforce: false }), assemble: () => express()
      .post('/fixture/read', guard.forSurface(keys[0], resource), executed)
      .post(['/fixture/write', '/alias/write'], guard.forSurface(keys[1], resource, executed)) });
  const rows = inventory(capture).rows;
  const manifest = { version: 1, owner: '__backend',
    permissions: ['read', 'write'].map(name => ({ id: `fixture.${name}`, ...policy, resourceType: 'fixture', label: 'Fixture permission', serviceId: 'fixture',
      resolver: 'registered.dispatch', effects: [name], defaultRoles: [], sensitive: false })),
    operations: keys.map((key, index) => ({ ...key, action: original[index].action, access: 'protected', operationId: original[index].action,
      registeredDispatch: { owner: 'fixture', ...(index ? { kind: 'command', effectTarget: 'fixture.command' } : { kind: 'data', projectionId: 'fixture.response' }) },
      http: { security: [{ service: [] }], responses: { 200: { description: 'OK' } } } })) };
  const bare = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime: { catalog, accessService }, enforce: false }), assemble: () => express()
      .post('/fixture/read', executed, guard.forSurface(keys[0], resource)).post('/fixture/write', executed) });
  const bareRows = inventory(bare).rows;
  expect(compileContracts({ catalog, manifests: [manifest], rows: bareRows }).issues)
    .toEqual(expect.arrayContaining(keys.map(key => expect.objectContaining({ code: 'invalid_registered_dispatch', operation: key.operation }))));
  const wrongOwner = { ...manifest, owner: 'fixture' };
  expect(compileContracts({ catalog, manifests: [wrongOwner], rows }).issues)
    .toEqual(expect.arrayContaining([expect.objectContaining({ code: 'invalid_registered_dispatch', operation: keys[1].operation })]));
  // A service-only operation cannot become a default of a household role.
  const defaulted = structuredClone(manifest);
  defaulted.permissions[1].defaultRoles = ['admin'];
  expect(compileContracts({ catalog, manifests: [defaulted], rows }).issues)
    .toEqual(expect.arrayContaining([expect.objectContaining({ code: 'invalid_registered_dispatch', operation: keys[1].operation })]));
  expect(compileContracts({ catalog, manifests: [manifest], rows }).issues).toEqual([]);
  for (const [index, key] of keys.entries()) expect(catalog.surface(key)).toBe(original[index]);
  expect(catalog.contractResolver('registered.dispatch')(ctx, {})).toBeNull();
  await request(capture.result).post('/fixture/read').set('Authorization', 'Bearer verified').expect(200, { projection: 'fixture.response' });
  await request(capture.result).post('/fixture/write').set('Authorization', 'Bearer verified').expect(200, { projection: null });
  await request(capture.result).post('/fixture/read?target=foreign').set('Authorization', 'Bearer verified').expect(403);
  await request(capture.result).post('/fixture/write').expect(401);
  await request(capture.result).post('/alias/write').set('Authorization', 'Bearer verified').expect(403);
  mode = 'observe';
  await request(capture.result).post('/fixture/read').set('Authorization', 'Bearer verified').expect(503);
  mode = 'enforce';
  await expect(dispatchContract({ key: keys[1], ctx, catalog, accessService, input: {}, invoke: executed })).rejects.toMatchObject({ accessDecision: { effect: 'deny' } });
  expect(executed).toHaveBeenCalledTimes(2);
  const serialized = JSON.parse(JSON.stringify({ ...capture, result: undefined, registrations: catalog.inventory() }));
  const normalized = inventory(serialized);
  expect(normalized.issues).toEqual([expect.objectContaining({ code: 'unmapped', operation: 'POST /alias/write' })]);
  expect(normalized.rows).toHaveLength(3);
  expect(normalized.rows.filter(row => row.action).every(row => row.owner === '__backend' && row.registeredBinding.owner === 'fixture')).toBe(true);
  const retired = structuredClone(manifest);
  retired.operations.pop(); retired.permissions.pop();
  expect(compileContracts({ catalog, manifests: [retired], rows: rows.filter(row => row.operation === keys[0].operation) }).issues).toEqual([]);
  expect(catalog.surface(keys[1])).toBeNull();
  await request(capture.result).post('/fixture/write').set('Authorization', 'Bearer verified').expect(403);
  expect(executed).toHaveBeenCalledTimes(2);
});

it('attests an installed inherited dispatcher and retains its request-local checks', async () => {
  const catalog = new ActionCatalog();
  const member = { householdId: 'home', personId: 'p', accountId: 'a', roles: ['member'], active: true };
  const grants = [{ id: 'art.write', action: 'art.write', scope: 'household', effect: 'allow', grantee: { kind: 'account', id: 'a' } }];
  let live = true;
  const runtime = { catalog, routes: { enabledFor: () => true, isCurrent: () => true }, sessionStore: { resolve: () => live },
    accessService: new AccessService({ catalog, memberships: { forAccount: () => member }, clock: () => 1,
      policies: { read: () => ({ householdId: 'home', revision: 1, grants }) } }) };
  const effect = vi.fn((_req, res) => res.sendStatus(204));
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }), assemble: () => express()
      .use((req, _res, next) => {
        req.householdId = 'home';
        if (req.get('Authorization') === 'Bearer verified') req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: 'a' },
          session: { id: 's' }, evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
        next();
      }).post('/api/v1/art/:householdId/images', effect) });
  const row = inventory(capture).rows[0];
  expect(row.mountedBinding).toEqual(row.registeredBinding);
  const { surfaceId, channel, operation, variant, action } = row;
  const { scope, callerKinds, surfaces, proof } = catalog.action(action);
  const manifest = { version: 1, owner: '__backend', permissions: [{ id: action, scope, callerKinds, surfaces, proof,
    resolver: 'registered.dispatch', resourceType: 'router', label: 'Fixture permission', serviceId: 'art', effects: ['write'], defaultRoles: [], sensitive: false }],
  operations: [{ surfaceId, channel, operation, variant, action, access: 'protected', operationId: 'fixture.art',
    registeredDispatch: { owner: 'art', kind: 'command', effectTarget: action },
    http: { security: [{ session: [] }], responses: { 204: { description: 'OK' } } } }] };
  expect(compileContracts({ catalog, manifests: [manifest], rows: [row] }).issues).toEqual([]);
  const send = id => request(capture.result).post(`/api/v1/art/${id}/images`);
  await send('home').expect(401);
  await send('other').set('Authorization', 'Bearer verified').expect(403);
  await send('home').set('Authorization', 'Bearer verified').expect(204);
  live = false;
  await send('home').set('Authorization', 'Bearer verified').expect(403);
  expect(effect).toHaveBeenCalledTimes(1);
});

it('shares existing content permissions across independently mounted agenda and content contracts', async () => {
  const { createAdminAgendasRouter } = await import('../../../../__app_modules/household/agenda/server/api/adminAgendas.mjs');
  const { createAdminContentRouter } = await import('../../../../__capabilities/content-catalog/server/api/admin/content.mjs');
  const { checkApiContracts } = await import('../../../../scripts/access/check-api-contracts.mjs');
  const content = '__capabilities/content-catalog';
  const agenda = '__app_modules/household/agenda';
  const catalog = new ActionCatalog();
  const member = { householdId: 'home', personId: 'p', accountId: 'a', roles: ['admin'], ageClass: 'adult', active: true };
  const grants = ['read', 'write'].map(effect => ({ id: effect, action: 'admin.content.' + effect,
    scope: 'household', effect: 'allow', grantee: { kind: 'account', id: 'a' } }));
  let live = true;
  const runtime = { catalog, routes: { enabledFor: () => true, isCurrent: () => true },
    sessionStore: { resolve: () => live },
    accessService: new AccessService({ audit: () => true, catalog, memberships: { forAccount: () => member }, clock: () => 1,
      policies: { read: () => ({ householdId: 'home', revision: 1, grants }) } }) };
  const stored = { lists: [], series: [] };
  const listManagementService = {
    getOverview: () => ({ lists: stored.lists }),
    createList: (_type, name) => { stored.lists.push(name); return { name }; },
  };
  const planning = {
    listSeries: () => stored.series,
    createSeries: ({ title }) => { stored.series.push(title); return { etag: '"1"', document: { title } }; },
  };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }), assemble: () => express()
      .use(express.json()).use((req, _res, next) => {
        req.householdId = 'home';
        if (req.get('Authorization') === 'Bearer verified') {
          req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: 'a' },
            session: { id: 's' }, evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
          req.user = { sub: 'a', hid: 'home', roles: ['sysadmin'] };
        }
        next();
      }).use('/api/v1/admin/content', createAdminContentRouter({ householdContext: { resolve: () => 'home' }, listManagementService }))
      .use('/api/v1/admin/content/agendas', createAdminAgendasRouter({ householdId: 'home', planning })) });
  const { rows } = inventory(capture);
  const selected = rows.filter(row => ['GET /api/v1/admin/content/lists', 'POST /api/v1/admin/content/lists/:type',
    'GET /api/v1/admin/content/agendas', 'POST /api/v1/admin/content/agendas'].includes(row.operation));
  expect(selected).toHaveLength(4);
  const operations = owner => selected.filter(row => row.sourceOwner === owner).map(row => {
    const { surfaceId, channel, operation, variant, action, mountedBinding } = row;
    expect(mountedBinding).toEqual(row.registeredBinding);
    const { owner: registeredOwner, kind, projectionId, effectTarget } = mountedBinding;
    return { surfaceId, channel, operation, variant, action, operationId: owner.split('/').at(-1) + '.' + action,
      access: 'protected', registeredDispatch: { owner: registeredOwner, kind,
        ...(projectionId ? { projectionId } : { effectTarget }) },
      ...(owner === agenda ? { permissionRef: { owner: content, action } } : {}),
      http: { security: [{ session: [] }], responses: { 200: { description: 'Read' }, 201: { description: 'Created' } } } };
  });
  const permissions = ['read', 'write'].map(effect => {
    const { id, scope, callerKinds, surfaces, proof, authority } = catalog.action('admin.content.' + effect);
    return { id, scope, callerKinds, surfaces, proof, authority, resourceType: 'router', label: 'Fixture permission', serviceId: 'content',
      resolver: 'registered.dispatch', effects: [effect], defaultRoles: [], sensitive: false, sharedWith: [agenda] };
  });
  const manifests = [
    { version: 1, owner: agenda, permissions: [], operations: operations(agenda) },
    { version: 1, owner: content, permissions, operations: operations(content) },
  ];
  const compile = (input = manifests, options = {}) => compileContracts({ catalog, manifests: input, rows, ...options });
  const result = compile();
  expect(result.issues).toEqual([]);
  expect(result.permissions).toHaveLength(2);
  for (const permission of result.permissions) {
    expect(permission.owner).toBe(content);
    expect(permission.operations.map(operation => operation.owner).sort()).toEqual([agenda, content].sort());
  }
  expect(compile([...manifests].reverse()).permissions).toEqual(result.permissions);
  const grouped = structuredClone(manifests);
  const { operation, operationId: _operationId, ...defaults } = grouped[0].operations.shift();
  const [method, path] = operation.split(' ');
  grouped[0].operationGroups = [{ defaults, methods: [method], paths: [{ path, id: 'agenda.grouped' }] }];
  expect(compile(grouped).issues).toEqual([]);
  expect(catalog.contractOperation({ ...defaults, operation }).permissionRef).toEqual(defaults.permissionRef);
  expect(compile().issues).toEqual([]);
  const committed = catalog.permissions();
  const cases = [
    m => { delete m[0].operations[0].permissionRef; },
    m => { m[0].operations[0].permissionRef.owner = agenda; },
    m => { m[0].operations[0].permissionRef.action = 'admin.content.write'; },
    m => { delete m[1].permissions[0].sharedWith; },
    m => { m[1].permissions[0].sharedWith.push(agenda); },
    m => { m[1].permissions[0].sharedWith.push('__capabilities/learning'); },
    m => { m[0].permissions.push(structuredClone(m[1].permissions[0])); },
    m => { delete m[0].operations[0].registeredDispatch; },
    m => { m[1].permissions[0].resolver = 'native'; },
    m => { m[1].operations[0].permissionRef = { owner: content, action: m[1].operations[0].action }; },
    m => { m[0].operations[0].registeredDispatch.projectionId = 'wrong.response'; },
    m => { m[0].operations[0].additionalActions = ['admin.content.write']; },
    m => { m[0].operations[0].permissionRef.scope = 'household'; },
    m => { m[1].permissions[0].defaultRoles = ['admin']; },
    m => { m[1].permissions[0].authority = null; },
    m => { m[1].permissions[0].effects = ['write']; },
    m => { m[0].operations.shift(); },
    m => { m[1].operations.shift(); },
    m => { m[0].operations.push(structuredClone(m[0].operations[0])); },
  ];
  for (const modify of cases) {
    const invalid = structuredClone(manifests);
    modify(invalid);
    expect(compile(invalid).issues.length).toBeGreaterThan(0);
    expect(catalog.permissions()).toBe(committed);
  }
  const imported = manifests[0].operations[0];
  for (const change of [
    row => { delete row.mountedBinding; },
    row => { row.sourceOwner = content; },
    row => { row.source = content + '/router.mjs'; },
    row => { row.ambiguous = true; },
  ]) {
    const tampered = structuredClone(rows);
    change(tampered.find(row => row.operation === imported.operation));
    expect(compile(manifests, { rows: tampered }).issues).toContainEqual(expect.objectContaining({ code: 'invalid_registered_dispatch' }));
    expect(catalog.permissions()).toBe(committed);
  }
  expect(compile(manifests, { httpAdapters: { [contractParentKey(imported)]: vi.fn() } }).issues)
    .toContainEqual(expect.objectContaining({ code: 'invalid_registered_dispatch' }));
  expect(catalog.permissions()).toBe(committed);
  const snapshot = JSON.parse(JSON.stringify({ ...capture, result: undefined, registrations: catalog.inventory() }));
  const serialized = inventory(snapshot);
  const check = (compiled, bindings = snapshot.registrations.contracts) => checkApiContracts({
    inventory: { ...serialized, bindings, registeredSurfaces: snapshot.registrations.surfaces },
    compiled, mode: 'ci', baseline: { permissions: compiled.permissions } });
  const reviewed = check(result);
  expect(reviewed.issues.filter(issue => issue.code !== 'missing-declaration')).toEqual([]);
  for (const owner of [agenda, content]) {
    expect(reviewed.services[owner]).toMatchObject({ mounted: 2, contracts: 2, serviceIds: ['content'] });
  }
  const forged = structuredClone(result);
  delete forged.operations.find(row => row.owner === agenda).permissionRef;
  expect(check(forged).issues.some(issue => issue.code === 'invalid_permission_reference')).toBe(true);
  const wrongBinding = structuredClone(snapshot.registrations.contracts);
  delete wrongBinding.find(row => row.owner === agenda).permissionRef;
  expect(check(result, wrongBinding).issues.some(issue => issue.code === 'missing-binding')).toBe(true);
  const wrongOwner = structuredClone(result);
  wrongOwner.permissions[0].operations.find(row => row.owner === agenda).owner = content;
  expect(check(wrongOwner).issues.some(issue => issue.code === 'invalid_permission_reference')).toBe(true);
  const send = (method, path) => request(capture.result)[method]('/api/v1/admin/content/' + path);
  await send('get', 'lists').set('Authorization', 'Bearer verified').expect(200, { lists: [] });
  await send('get', 'agendas').set('Authorization', 'Bearer verified').expect(200, { series: [] });
  await send('post', 'lists/menus').set('Authorization', 'Bearer verified').send({ name: 'fixture' }).expect(201);
  await send('post', 'agendas').set('Authorization', 'Bearer verified').send({ title: 'fixture', meeting_day: 'monday' }).expect(201);
  expect(stored).toEqual({ lists: ['fixture'], series: ['fixture'] });
  await send('post', 'agendas').send({ title: 'refused' }).expect(401);
  member.roles = ['member'];
  await send('post', 'agendas').set('Authorization', 'Bearer verified').send({ title: 'refused' }).expect(403);
  member.roles = ['admin'];
  live = false;
  await send('post', 'lists/menus').set('Authorization', 'Bearer verified').send({ name: 'refused' }).expect(403);
  expect(stored).toEqual({ lists: ['fixture'], series: ['fixture'] });
});
