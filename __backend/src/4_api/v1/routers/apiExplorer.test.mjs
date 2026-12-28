// @vitest-environment node
import { expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { withRequestContext } from '#system/http/middleware/requestContext.mjs';
import { describeRoles, rolePermissions } from '../../../../../__capabilities/iam/server/public.mjs';
import { createApiExplorerRouter } from './apiExplorer.mjs';

it('simulation cannot invoke or expose a hidden operation', async () => {
  const householdId = 'home';
  const ctx = { householdId, actor: { kind: 'account', id: 'viewer' }, session: { id: 'session' },
    evidence: [{ kind: 'session', expiresAt: Date.now() + 60000 }] };
  const member = { householdId, accountId: 'viewer', personId: 'viewer', active: true, ageClass: 'adult', roles: ['admin'] };
  ctx.membership = member;
  const descriptor = { scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };
  const ids = ['explorer.view', 'explorer.simulate', 'school.read', 'school.extra', 'school.hidden', 'automotive.read'];
  const catalog = new ActionCatalog(ids.map(id => ({ id, ...descriptor })));
  const target = { type: 'app', id: 'admin', householdId };
  const resolveTarget = vi.fn(async (_ctx, rule, params) => {
    if (rule.action === 'automotive.read' && params.id === 'missing') return null;
    const home = params.id === 'foreign' || (rule.action === 'school.extra' && params.id === 'withheld') ? 'other' : householdId;
    if (rule.action === 'automotive.read') {
      const ids = { private: 'private-record', path: 'private/record', long: 'a'.repeat(123) };
      return { type: 'router', id: ids[params.id] ?? 'automotive', householdId: home,
        ownerId: 'private-owner', binding: 'private-binding' };
    }
    return { ...target, householdId: home, id: rule.action === 'school.read' || rule.action === 'school.hidden' ? 'school' : 'admin' };
  });
  const grant = action => ({ id: action, action, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' } });
  // An administrator holds what the household declares by membership. What is hidden from this one is denied by name.
  const keptBack = action => ({ ...grant(action), id: 'denied.' + action, effect: 'deny', grantee: { kind: 'account', id: 'viewer' } });
  let policy = { householdId, revision: 1, grants: [grant('explorer.view'), grant('school.read'), grant('school.extra'), grant('automotive.read'), keptBack('school.hidden'), keptBack('explorer.simulate')],
    roles: [{ id: 'teacher', name: 'Teacher', direct: ['school.read', 'automotive.read'], parents: [] }], assignments: [], groups: [] };
  const activate = vi.fn(), effect = vi.fn();
  const policies = { readForDecision: () => policy, activate };
  const logger = { info: vi.fn() };
  const accessService = new AccessService({ catalog, policies, memberships: { forAccount: () => member, member: () => member },
    clock: Date.now, logger });
  const permissions = ids.map(id => ({ id, label: 'Fixture permission', serviceId: 'school', resourceType: 'app', scope: 'household', defaultRoles: [],
    sensitive: false, resolver: 'target', effects: ['read'], ...descriptor }));
  const operations = ids.map(id => ({ surfaceId: 'http.fixture', channel: 'http', operation: 'GET /' + id, variant: '',
    operationId: id, action: id, access: 'protected', http: { security: [{ session: [] }],
      responses: { 200: { description: 'OK', content: { 'application/json': { schema: { $ref: '#/components/schemas/' + id }, example: { $ref: '#/components/schemas/school.hidden' } } } } } } }));
  const extra = permissions.find(row => row.id === 'school.extra');
  extra.resolver = 'iam.admin';
  const automotive = permissions.find(row => row.id === 'automotive.read');
  Object.assign(automotive, { resourceType: 'router', serviceId: 'automotive', resolver: 'registered.dispatch' });
  const route = operations.find(row => row.action === automotive.id);
  const registeredDispatch = { owner: 'automotive', kind: 'data', projectionId: 'automotive.services' };
  Object.assign(route, { operation: 'GET /automotive/:id', registeredDispatch,
    http: { ...route.http, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }] } });
  catalog.registerProjection({ id: registeredDispatch.projectionId, action: automotive.id, audience: 'actor' });
  const binding = catalog.registerSurface({ ...route, ...registeredDispatch });
  const { operationIdFor: _operationIdFor, ...observedBinding } = binding;
  const mixedHttp = { security: [{ session: [] }], summary: 'Private hidden description',
    parameters: [{ $ref: '#/components/parameters/MixedId' }],
    requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['op'], properties: {
      op: { type: 'string', enum: ['read', 'hidden'] },
    } }, examples: { hidden: { value: { op: 'hidden', data: 'hidden-canary' } }, read: { value: { op: 'read' } } } } } },
    responses: { 200: { description: 'OK', content: { 'application/json': { schema: { $ref: '#/components/schemas/school.hidden' } } } } } };
  const health = [
    ['/healthz', 'platform.health.root'],
    ['/api/v1/health/live', 'platform.health.live'],
  ];
  for (const [path, operationId] of health) operations.push({
    surfaceId: 'http.fixture', channel: 'http', operation: '* ' + path, operationId, variant: '',
    action: null, access: 'public', reason: 'Public uptime check',
    http: { responses: { 200: { description: 'Up' } } },
  });
  for (const [operation, operationId] of [['* /school.read', 'school.refused'], ['PROPFIND /healthz', 'school.unsupported']]) {
    operations.push({
      surfaceId: 'http.fixture', channel: 'http', operation, operationId, variant: '',
      action: null, access: 'refused', reason: 'Unavailable', http: { responses: { 403: { description: 'Refused' } } },
    });
  }
  for (const variant of ['read', 'hidden']) operations.push({
    surfaceId: 'http.fixture', channel: 'http', operation: 'POST /mixed/:id', operationId: 'school.mixed',
    variant, action: 'school.' + variant, access: 'protected',
    ...(variant === 'read' ? { additionalActions: ['school.extra', 'school.hidden'] } : {}), selector: { in: 'body', name: 'op', value: variant }, http: mixedHttp,
  });
  operations.push({
    surfaceId: 'http.fixture', channel: 'http', operation: 'GET /optional{/*splat}', operationId: 'school.optional',
    variant: '', action: 'school.read', access: 'protected', additionalActions: ['school.extra', 'school.hidden'],
    http: { security: [{ session: [] }], summary: 'Private hidden description',
      responses: { 200: { description: 'OK' } }, optionalPath: {
        operationId: 'school.optional.empty', description: 'Private hidden empty-path description',
        responses: { 400: { description: 'Empty path' } },
      } },
  });
  const compiled = compileContracts({ catalog, manifests: [{ version: 1, owner: '__capabilities/iam', permissions, operations,
    components: { parameters: { MixedId: { name: 'id', in: 'path', required: true, schema: { type: 'string' }, description: 'hidden parameter description' } }, schemas: Object.fromEntries(ids.map(id => [id, { type: 'object', properties: { token: { type: 'string', example: 'secret-canary' } } }])) } }],
    rows: operations.map(row => ({ ...row, observed: true, ...(row === route && {
      sourceOwner: '__capabilities/iam', source: '__capabilities/iam/server/api/fixture.mjs',
      registeredBinding: observedBinding, mountedBinding: observedBinding,
    }) })),
    resolvers: { target: (_ctx, input) => ({ ...target, id: input.id ?? 'school' }), 'iam.admin': () => target } });
  expect(compiled.issues).toEqual([]);
  const rules = catalog.inventory().contracts;
  expect(rules.find(row => row.action === automotive.id).registeredDispatch.owner).toBe('automotive');
  expect(rules.find(row => row.operationId === 'school.mixed' && row.variant === 'read').additionalPermissions[0])
    .toMatchObject({ action: 'school.extra', resourceType: 'app', resolver: 'iam.admin' });
  const app = express().use(express.json(), withRequestContext((req, _res, next) => {
    req.authIdentity = ctx; req.householdId = householdId; next();
  }));
  app.use('/api/v1/admin/api-explorer', createApiExplorerRouter({ catalog, policies, accessService, resolveTarget, current: () => true,
    roleIds: candidate => describeRoles(candidate, rolePermissions(catalog)).map(role => role.id) }));
  app.get('/school.read', effect);
  const base = '/api/v1/admin/api-explorer';
  const explain = (operationId, extra = {}) => request(app).post(base + '/explain').send({ operationId, variant: '', params: {}, roleId: 'teacher', ...extra });
  const discovery = await request(app).get(base + '/catalog').expect(200);
  expect(discovery.headers['cache-control']).toBe('no-store');
  expect(discovery.body.openApi.paths['/school.read']).toBeTruthy();
  const { paths } = discovery.body.openApi;
  for (const [path, operationId] of health) {
    expect(Object.keys(paths[path] ?? {}), operationId).toEqual(['x-dayside-any-method']);
    expect(paths[path]['x-dayside-any-method']).toEqual(compiled.openApi.paths[path]['x-dayside-any-method']);
    expect(paths[path]['x-dayside-any-method']).toMatchObject({ operationId, 'x-dayside-iam': {
      variants: { '': { access: 'public', action: null } },
    } });
    await explain(operationId).expect(403);
  }
  expect(Object.keys(paths['/school.read'])).toEqual(['get']);
  expect(discovery.text).not.toMatch(/school\.refused|school\.unsupported/);
  // Even an otherwise visible operation cannot acquire an any-method alias.
  const extension = 'x-dayside-any-method';
  const forged = vi.spyOn(catalog, 'openApi').mockReturnValue({ ...compiled.openApi, paths: {
    ...compiled.openApi.paths,
    '/alias': { [extension]: compiled.openApi.paths['/healthz'][extension] },
    '/school.read': { ...compiled.openApi.paths['/school.read'], [extension]: compiled.openApi.paths['/school.read'].get },
  } });
  const checked = await request(app).get(base + '/catalog').expect(200);
  forged.mockRestore();
  expect(checked.body.openApi.paths).toEqual(paths);
  expect(discovery.body.openApi.paths['/school.hidden']).toBeUndefined();
  expect(discovery.body.openApi.components.schemas['school.hidden']).toBeUndefined();
  expect(discovery.text).not.toContain('secret-canary');
  const mixed = discovery.body.openApi.paths['/mixed/{id}'].post;
  expect(Object.keys(mixed['x-dayside-iam'].variants)).toEqual(['read']);
  expect(mixed['x-dayside-iam'].variants.read).toMatchObject({
    selector: { in: 'body', name: 'op', value: 'read' }, additionalActions: ['school.extra'],
  });
  expect(mixed.requestBody.content['application/json'].schema.properties.op.enum).toEqual(['read']);
  expect(JSON.stringify(mixed)).not.toMatch(/hidden|hidden-canary/);
  expect(mixed.parameters).toEqual([{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }]);
  expect(discovery.body.permissions.map(row => row.id)).not.toContain('school.hidden');
  const empty = discovery.body.openApi.paths['/optional']?.get;
  const nested = discovery.body.openApi.paths['/optional/{splat}']?.get;
  expect(empty?.operationId).toBe('school.optional.empty');
  expect(nested?.operationId).toBe('school.optional');
  expect(empty['x-dayside-iam']).toEqual({
    registeredOperationId: nested.operationId, variants: nested['x-dayside-iam'].variants,
  });
  expect(empty.parameters).toEqual([]);
  expect(nested.parameters).toEqual([{ name: 'splat', in: 'path', required: true, schema: { type: 'string' } }]);
  expect(JSON.stringify([empty, nested])).not.toMatch(/hidden|Private/);
  expect(discovery.body.permissions.find(row => row.id === 'school.read').operations.map(row => row.operationId))
    .toContain('school.optional');
  expect(discovery.body.permissions.flatMap(row => row.operations).map(row => row.operationId))
    .not.toContain('school.optional.empty');

  const denied = await explain('school.read');
  expect(denied.status).toBe(403);
  policy = { ...policy, revision: 2, grants: [...policy.grants.filter(row => row.id !== 'denied.explorer.simulate'), grant('explorer.simulate')] };
  const hidden = await explain('school.hidden');
  expect(hidden.status).toBe(404);
  await explain('school.refused').expect(404);
  await explain('school.unsupported').expect(404);
  for (const [, operationId] of health) {
    const publicResult = (await explain(operationId).expect(200)).body;
    expect(publicResult).toMatchObject({ effect: 'allow', reason: 'public', mode: 'simulation' });
    expect(publicResult).not.toHaveProperty('resource');
    await explain(operationId, { variant: 'read' }).expect(404);
  }
  const params = { id: 'requested-record' };
  const allowed = (await explain('automotive.read', { params }).expect(200)).body;
  const deniedRole = (await explain('automotive.read', { params, roleId: 'member' }).expect(200)).body;
  expect(allowed).toMatchObject({ effect: 'allow', conditional: true, unmetConditions: ['verified_resource'] });
  expect(deniedRole).toMatchObject({ effect: 'deny', conditional: true, unmetConditions: ['verified_resource'] });
  for (const answer of [allowed, deniedRole]) {
    expect(answer.resource).toEqual({ type: 'router', id: 'automotive' });
  }
  for (const id of ['private', 'path', 'long']) {
    const answer = (await explain('automotive.read', { params: { id } }).expect(200)).body;
    expect(answer.effect).toBe('allow');
    expect(answer).not.toHaveProperty('resource');
  }
  await explain('automotive.read', { params: { id: 'missing' } }).expect(404, { status: 404 });
  await explain('automotive.read', { params: { id: 'foreign' } }).expect(404, { status: 404 });
  const preview = await explain('school.read').expect(200);
  expect(preview.body).not.toHaveProperty('resource');
  expect(preview.body.mode).toBe('simulation');
  expect(preview.body.effect).toBe('allow');
  expect(preview.body.roleSources).toContainEqual(expect.objectContaining({ roleId: 'teacher' }));
  expect(preview.headers['x-request-id']).toBeTruthy();
  expect(logger.info).toHaveBeenCalledWith('iam.decision', expect.objectContaining({
    requestId: preview.headers['x-request-id'], operationId: 'school.read', mode: 'simulation',
  }));
  await explain('school.optional.empty', { roleId: null }).expect(404);
  await explain('school.optional', { roleId: null }).expect(200);
  await explain('school.mixed', { variant: 'hidden' }).expect(404);
  const optional = await explain('school.mixed', { variant: 'read', params: { id: 'school' } }).expect(200);
  expect(optional.body.effect).toBe('allow');
  expect(optional.body.conditional).toBe(false);
  expect(optional.body.additionalPermissions).toEqual({
    decisions: [expect.objectContaining({ action: 'school.extra', effect: 'deny', reason: 'forbidden', conditional: false })],
    unresolved: true,
  });
  expect(optional.text).not.toContain('school.hidden');
  expect(optional.body.additionalPermissions.decisions[0].resource).toEqual({ type: 'app', id: 'admin' });
  const [iam] = loadContractManifests(['__capabilities/iam']);
  const schema = iam.operations.find(row => row.operationId === 'explorer.operation.explain')
    .http.responses[200].content?.['application/json'].schema;
  expect(schema).toBeDefined();
  for (const answer of [allowed, deniedRole, preview.body, optional.body]) {
    expect(validateApiPayload(schema, answer, {})).toEqual([]);
  }
  for (const resource of [{ type: 'router', id: 'automotive', ownerId: 'private' },
    { type: 'router', id: 'private/record' }, { type: 'router', id: 'a'.repeat(123) }, { type: 'router' }]) {
    expect(validateApiPayload(schema, { ...allowed, resource }, {})).not.toEqual([]);
    const secondary = { ...optional.body.additionalPermissions.decisions[0], resource };
    const additionalPermissions = { decisions: [secondary], unresolved: true };
    expect(validateApiPayload(schema, { ...optional.body, additionalPermissions }, {})).not.toEqual([]);
  }
  const withheld = await explain('school.mixed', { variant: 'read', params: { id: 'withheld' } }).expect(200);
  expect(withheld.body).toMatchObject({ effect: 'allow', additionalPermissions: { decisions: [], unresolved: true } });
  expect(withheld.text).not.toMatch(/school.extra|school.hidden/);
  const actualOptional = await explain('school.mixed', { variant: 'read', roleId: null, params: { id: 'school' } }).expect(200);
  expect(actualOptional.body.additionalPermissions.decisions).toEqual([
    expect.objectContaining({ action: 'school.extra', effect: 'allow', conditional: false }),
  ]);
  await explain('school.read', { params: { id: 'foreign' } }).expect(404);
  const memberPreview = await explain('school.read', { roleId: 'member' }).expect(200);
  expect(memberPreview.body).toMatchObject({ effect: 'deny', reason: 'forbidden' });
  policy = { ...policy, revision: 3, installationLimits: [{ ...grant('school.read'), id: 'member-limit',
    grantee: { kind: 'role', id: 'member' }, effect: 'deny', mandatory: true }] };
  expect((await explain('school.read', { roleId: 'member' })).body).toMatchObject({
    effect: 'deny', reason: 'explicit_denial', mandatoryLimits: [{ id: 'member-limit', effect: 'deny' }],
  });
  expect((await explain('school.read')).body.effect).toBe('allow');
  // The viewer can still inspect the operation. Only the simulated role is subject to these limits.
  const limit = action => ({ ...grant(action), id: 'limit.' + action, grantee: { kind: 'role', id: 'teacher' },
    effect: 'deny', mandatory: true });
  policy = { ...policy, installationLimits: [...policy.installationLimits, limit('automotive.read'), limit('school.extra')] };
  const refused = (await explain('automotive.read', { params }).expect(200)).body;
  expect(refused).toMatchObject({
    mode: 'simulation', policyRevision: policy.revision, effect: 'deny', reason: 'explicit_denial',
    mandatoryLimits: [{ id: 'limit.automotive.read', effect: 'deny' }], conditional: true, unmetConditions: ['verified_resource'],
  });
  expect(refused.resource).toEqual({ type: 'router', id: 'automotive' });
  expect(validateApiPayload(schema, refused, {})).toEqual([]);
  const extraRefusal = (await explain('school.mixed', { variant: 'read', params: { id: 'school' } }).expect(200)).body;
  expect(extraRefusal.effect).toBe('allow');
  expect(extraRefusal).not.toHaveProperty('resource');
  expect(extraRefusal.additionalPermissions.decisions).toEqual([expect.objectContaining({
    action: 'school.extra', effect: 'deny', reason: 'explicit_denial', mandatoryLimits: [{ id: 'limit.school.extra', effect: 'deny' }],
    resource: { type: 'app', id: 'admin' },
  })]);
  expect(validateApiPayload(schema, extraRefusal, {})).toEqual([]);

  // Change only the simulated answer at the evaluator boundary. Keep the viewer checks and target resolution real.
  const evaluate = accessService.explain.bind(accessService);
  for (const change of [
    { policyRevision: policy.revision - 1 },
    { reason: 'stale_revision' },
    { effect: 'unavailable', reason: 'store_unreadable' },
  ]) {
    const simulation = vi.spyOn(accessService, 'explain').mockImplementation(async input => {
      const decision = await evaluate(input);
      if (input.roleId !== 'teacher' || input.action !== 'automotive.read') return decision;
      expect(input.ctx.actor).toEqual(ctx.actor);
      expect(input.ctx.householdId).toBe(householdId);
      expect(input.resource).toMatchObject({ type: 'router', id: 'automotive', householdId });
      return { ...decision, ...change };
    });
    const answer = (await explain('automotive.read', { params }).expect(200)).body;
    simulation.mockRestore();
    expect(answer).toMatchObject({ effect: 'deny', reason: 'explicit_denial', policyRevision: policy.revision, ...change });
    expect(answer).not.toHaveProperty('resource');
    expect(validateApiPayload(schema, answer, {})).toEqual([]);
  }
  policy = { ...policy, installationLimits: policy.installationLimits.filter(row => row.id === 'member-limit') };
  expect(await explain('school.read', { policy: {} }).then(res => res.status)).toBe(403);
  expect(await explain('school.read', { roleId: 'oculusDei' }).then(res => res.status)).toBe(403);
  policy = { ...policy, revision: 4, grants: [...policy.grants.filter(row => row.id !== 'denied.school.hidden'), grant('school.hidden')] };
  const fullyVisible = await explain('school.mixed', { variant: 'read', roleId: null, params: { id: 'school' } }).expect(200);
  expect(fullyVisible.body.additionalPermissions).toEqual({
    decisions: [expect.objectContaining({ action: 'school.extra', effect: 'allow' }),
      expect.objectContaining({ action: 'school.hidden', effect: 'allow' })],
    unresolved: false,
  });
  const fullDocs = (await request(app).get(base + '/catalog').expect(200)).body.openApi.paths;
  expect(fullDocs['/optional'].get).toMatchObject({
    operationId: 'school.optional.empty',
    description: 'Private hidden empty-path description',
    'x-dayside-iam': { registeredOperationId: 'school.optional' },
  });
  expect(fullDocs['/optional/{splat}'].get.summary).toBe('Private hidden description');
  expect(fullDocs['/mixed/{id}'].post).toEqual(compiled.openApi.paths['/mixed/{id}'].post);
  policy = { ...policy, revision: 5, grants: [...policy.grants.filter(row => row.action !== 'school.read'), keptBack('school.read')] };
  const withheldDocs = (await request(app).get(base + '/catalog').expect(200)).body.openApi.paths;
  expect(withheldDocs['/optional']).toBeUndefined();
  expect(withheldDocs['/optional/{splat}']).toBeUndefined();
  await explain('school.optional.empty', { roleId: null }).expect(404);
  await explain('school.optional', { roleId: null }).expect(404);
  expect(effect).not.toHaveBeenCalled();
  expect(activate).not.toHaveBeenCalled();
});
