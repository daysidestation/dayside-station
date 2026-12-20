// @vitest-environment node
import { expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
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
  const ids = ['explorer.view', 'explorer.simulate', 'school.read', 'school.hidden'];
  const catalog = new ActionCatalog(ids.map(id => ({ id, ...descriptor })));
  const target = { type: 'app', id: 'admin', householdId };
  const resolveTarget = vi.fn(async (_ctx, rule, params) => ({ ...target,
    householdId: params.id === 'foreign' ? 'other' : householdId,
    id: rule.action.startsWith('explorer.') ? 'admin' : 'school' }));
  const grant = action => ({ id: action, action, scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'admin' } });
  let policy = { householdId, revision: 1, grants: [grant('explorer.view'), grant('school.read')],
    roles: [{ id: 'teacher', name: 'Teacher', direct: ['school.read'], parents: [] }], assignments: [], groups: [] };
  const activate = vi.fn(), effect = vi.fn();
  const policies = { readForDecision: () => policy, activate };
  const logger = { info: vi.fn() };
  const accessService = new AccessService({ catalog, policies, memberships: { forAccount: () => member, member: () => member },
    clock: Date.now, logger });
  const permissions = ids.map(id => ({ id, serviceId: 'school', resourceType: 'app', scope: 'household', defaultRoles: [],
    sensitive: false, resolver: 'target', effects: ['read'], ...descriptor }));
  const operations = ids.map(id => ({ surfaceId: 'http.fixture', channel: 'http', operation: 'GET /' + id, variant: '',
    operationId: id, action: id, access: 'protected', http: { security: [{ session: [] }],
      responses: { 200: { description: 'OK', content: { 'application/json': { schema: { $ref: '#/components/schemas/' + id }, example: { $ref: '#/components/schemas/school.hidden' } } } } } } }));
  const mixedHttp = { security: [{ session: [] }], summary: 'Private hidden description',
    requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['op'], properties: {
      op: { type: 'string', enum: ['read', 'hidden'] },
    } }, examples: { hidden: { value: { op: 'hidden', data: 'hidden-canary' } }, read: { value: { op: 'read' } } } } } },
    responses: { 200: { description: 'OK' } } };
  for (const variant of ['read', 'hidden']) operations.push({
    surfaceId: 'http.fixture', channel: 'http', operation: 'POST /mixed', operationId: 'school.mixed',
    variant, action: 'school.' + variant, access: 'protected', selector: { in: 'body', name: 'op', value: variant }, http: mixedHttp,
  });
  const compiled = compileContracts({ catalog, manifests: [{ version: 1, owner: '__capabilities/iam', permissions, operations,
    components: { schemas: Object.fromEntries(ids.map(id => [id, { type: 'object', properties: { token: { type: 'string', example: 'secret-canary' } } }])) } }],
    rows: operations.map(row => ({ ...row, observed: true })), resolvers: { target: (_ctx, input) => ({ ...target, id: input.id ?? 'school' }) } });
  expect(compiled.issues).toEqual([]);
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
  expect(discovery.body.openApi.paths['/school.hidden']).toBeUndefined();
  expect(discovery.body.openApi.components.schemas['school.hidden']).toBeUndefined();
  expect(discovery.text).not.toContain('secret-canary');
  const mixed = discovery.body.openApi.paths['/mixed'].post;
  expect(Object.keys(mixed['x-dayside-iam'].variants)).toEqual(['read']);
  expect(JSON.stringify(mixed)).not.toMatch(/hidden|hidden-canary/);
  expect(discovery.body.permissions.map(row => row.id)).not.toContain('school.hidden');
  const denied = await explain('school.read');
  expect(denied.status).toBe(403);
  policy = { ...policy, revision: 2, grants: [...policy.grants, grant('explorer.simulate')] };
  const hidden = await explain('school.hidden');
  expect(hidden.status).toBe(404);
  const preview = await explain('school.read').expect(200);
  expect(preview.body.mode).toBe('simulation');
  expect(preview.body.effect).toBe('allow');
  expect(preview.body.roleSources).toContainEqual(expect.objectContaining({ roleId: 'teacher' }));
  expect(preview.headers['x-request-id']).toBeTruthy();
  expect(logger.info).toHaveBeenCalledWith('iam.decision', expect.objectContaining({
    requestId: preview.headers['x-request-id'], operationId: 'school.read', mode: 'simulation',
  }));
  await explain('school.mixed', { variant: 'hidden' }).expect(404);
  await explain('school.mixed', { variant: 'read' }).expect(200);
  await explain('school.read', { params: { id: 'foreign' } }).expect(404);
  const memberPreview = await explain('school.read', { roleId: 'member' }).expect(200);
  expect(memberPreview.body).toMatchObject({ effect: 'deny', reason: 'forbidden' });
  policy = { ...policy, revision: 3, installationLimits: [{ ...grant('school.read'), id: 'member-limit',
    grantee: { kind: 'role', id: 'member' }, effect: 'deny', mandatory: true }] };
  expect((await explain('school.read', { roleId: 'member' })).body).toMatchObject({
    effect: 'deny', reason: 'explicit_denial', mandatoryLimits: [{ id: 'member-limit', effect: 'deny' }],
  });
  expect((await explain('school.read')).body.effect).toBe('allow');
  expect(await explain('school.read', { policy: {} }).then(res => res.status)).toBe(403);
  expect(await explain('school.read', { roleId: 'oculusDei' }).then(res => res.status)).toBe(403);
  expect(effect).not.toHaveBeenCalled();
  expect(activate).not.toHaveBeenCalled();
});
