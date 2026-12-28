import { expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { ActionCatalog } from './ActionCatalog.mjs';
import { AccessService } from './AccessService.mjs';
import { AccessTelemetry, correlateTriggerLogger, refusalForStatus } from './AccessTelemetry.mjs';
import { compileContracts } from '#backend/src/5_composition/access/contractCatalog.mjs';
import { contractParentKey, dispatchContract } from '#backend/src/5_composition/access/contractDispatch.mjs';
import { captureExpressAssembly } from '#backend/src/5_composition/access/httpSurfaceCapture.mjs';
import { inventory } from '#backend/src/5_composition/access/operationInventory.mjs';
import { withRequestContext } from '#system/http/middleware/requestContext.mjs';
import { currentRequestContext } from '#system/runtime/requestContext.mjs';
import { health } from '../../../../scripts/access/iam-health.mjs';

it('isolates concurrent traces and redacts canaries', async () => {
  const catalog = new ActionCatalog();
  const events = [];
  const logger = { info: (event, data) => events.push({ event, data }) };
  const triggerLogger = correlateTriggerLogger(logger);
  const actor = { kind: 'account', id: 'CANARY-actor' };
  const membership = { accountId: actor.id, personId: 'CANARY-person', householdId: 'home',
    active: true, ageClass: 'adult', roles: ['admin'], revision: 1 };
  const grant = { id: 'fixture', action: 'fixture.write', scope: 'household', effect: 'allow',
    grantee: { kind: 'role', id: 'admin' } };
  let auditFailureWrites = 0;
  const receipts = [];
  let tick = 0;
  const accessService = new AccessService({ catalog, clock: Date.now, monotonicClock: () => ++tick,
    logger, memberships: { forAccount: (_household, accountId) => ({ ...membership, accountId }) },
    policies: { read: () => ({ householdId: 'home', revision: 7, grants: [grant] }) },
    audit: event => {
      if (event.actorId === 'CANARY-failing-actor') throw Error('CANARY-audit');
      receipts.push(event);
      return 'restricted-receipt';
    },
  });
  const parent = { surfaceId: 'unattributed-http', channel: 'http', operation: 'POST /api/v1/fixture' };
  const permission = { id: 'fixture.write', label: 'Fixture permission', serviceId: 'fixture', resourceType: 'fixture', scope: 'household',
    defaultRoles: [], sensitive: true, effects: ['write'], resolver: 'fixture',
    authority: 'admin', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };
  const operation = { ...parent, variant: '', action: permission.id, operationId: 'fixture.write',
    access: 'protected', http: { security: [{ session: [] }], responses: { 200: { description: 'OK' } } } };
  const ctx = id => ({ householdId: 'home', actor: { kind: 'account', id }, surface: 'browser',
    evidence: [{ kind: 'session', ref: 'CANARY-session', expiresAt: Date.now() + 60000 }] });
  const runtime = { catalog, accessService, contractHttpAdapters: {
    [contractParentKey(parent)]: async ({ req, res, dispatch }) => {
      if (req.body.early) return res.sendStatus(403);
      const preview = Boolean(req.body.preview);
      const result = await dispatch({ ctx: ctx(req.body.fail ? 'CANARY-failing-actor' : actor.id), preview,
        input: { rawUid: req.body.rawUid }, operationId: 'CANARY-proof-key',
        invoke: async () => {
          await new Promise(resolve => setImmediate(resolve));
          if (req.body.fail) auditFailureWrites++;
          if (req.body.effectFails) throw Error('CANARY-effect-error');
          if (req.body.proofRefused) return { ok: false, status: 'PROOF_REFUSED', payload: 'CANARY-proof' };
          expect(currentRequestContext().requestId).toBe(res.get('X-Request-Id'));
          triggerLogger.info('trigger.fired', { rawUid: req.body.rawUid, actor: actor.id });
          return { done: true };
        },
      });
      return res.json(result);
    },
  } };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, enforce: false }), assemble: () => {
      const app = express();
      app.use(withRequestContext((_req, _res, next) => next(),
        status => accessService.telemetry.start().finish(refusalForStatus(status))));
      app.use(express.json());
      app.use(withRequestContext((_req, _res, next) => next()));
      app.post('/api/v1/fixture', (_req, res) => res.sendStatus(500));
      return app;
    } });
  const compiled = compileContracts({ catalog, manifests: [{ version: 1, owner: '__capabilities/device-dispatch',
    permissions: [permission], operations: [operation] }], rows: inventory(capture).rows,
    resolvers: { fixture: () => ({ householdId: 'home', type: 'fixture', id: 'CANARY-private-target' }) } });
  expect(compiled.issues).toEqual([]);
  const send = body => request(capture.result).post('/api/v1/fixture').set('X-Request-Id', 'CANARY-forged')
    .set('Authorization', 'Bearer CANARY-token').send({ rawUid: 'CANARY-uid', body: 'CANARY-body', ...body });
  const responses = await Promise.all([send({}), send({ fail: true }), send({ preview: true })]);
  expect(responses.map(response => response.status)).toEqual([200, 503, 200]);
  const completed = events.filter(e => e.event === 'iam.outcome').map(e => e.data);
  expect(new Set(completed.map(e=>e.requestId)).size).toBe(3);
  expect(JSON.stringify(events)).not.toMatch(/CANARY|Bearer |rawUid/);
  expect(auditFailureWrites).toBe(0);
  expect(health(events).alerts).toContain('audit_failed');
  expect(completed.map(e => e.requestId).sort()).toEqual(responses.map(r => r.headers['x-request-id']).sort());
  expect(completed).toContainEqual(expect.objectContaining({ mode: 'simulation', operationId: 'fixture.write', outcome: 'simulated' }));
  expect(completed).toContainEqual(expect.objectContaining({ mode: 'live', operationId: 'fixture.write', policyRevision: 7,
    catalogVersion: expect.stringMatching(/^[0-9a-f]{64}$/), durationMs: expect.any(Number), outcome: 'completed' }));
  expect(receipts).toHaveLength(1);
  expect(receipts[0].requestId).toBe(responses[0].headers['x-request-id']);
  expect(events.find(e => e.event === 'trigger.fired').data).toEqual({ requestId: responses[0].headers['x-request-id'] });
  const early = await send({ early: true }).expect(403);
  const earlyEvents = events.filter(e => e.data.requestId === early.headers['x-request-id']);
  expect(earlyEvents.map(e => e.event)).toEqual(['iam.decision', 'iam.outcome']);
  expect(earlyEvents.at(-1)).toMatchObject({ data: { reason: 'forbidden', outcome: 'refused' } });
  await send({ effectFails: true }).expect(503);
  expect(events.at(-1)).toMatchObject({ event: 'iam.outcome', data: { reason: 'effect_failed', outcome: 'failed' } });
  await send({ proofRefused: true }).expect(200);
  expect(events.at(-1)).toMatchObject({ event: 'iam.outcome', data: { reason: 'unauthenticated', outcome: 'refused' } });
  const audit = accessService.audit;
  accessService.audit = undefined;
  await send({ fail: true }).expect(503);
  expect(events.at(-1)).toMatchObject({ event: 'iam.outcome', data: { reason: 'audit_failed' } });
  expect(auditFailureWrites).toBe(0);
  accessService.audit = audit;
  expect(JSON.stringify(events)).not.toMatch(/CANARY|Bearer |rawUid/);
  logger.info = () => { throw Error('CANARY-logger'); };
  await send({}).expect(200);
});

it('aggregates only enumerated dimensions and alerts on the observation window', () => {
  const logger = { info: vi.fn() };
  const telemetry = new AccessTelemetry({ logger, catalog: new ActionCatalog() });
  telemetry.observeDecision({ requestId: 'CANARY-request', operationId: 'CANARY-op', mode: 'CANARY-mode',
    effect: 'CANARY-effect', reason: 'CANARY-reason', policyRevision: 'CANARY-revision',
    catalogVersion: 'CANARY-version', durationMs: -1, outcome: 'CANARY-outcome' });
  expect(JSON.stringify(logger.info.mock.calls)).not.toContain('CANARY');
  const events = ['unknown_operation', 'drift', 'stale_revision', 'store_unreadable', 'audit_failed'].map(reason => ({
    event: 'iam.outcome', data: { mode: 'live', effect: 'deny', reason, durationMs: 20 },
  }));
  const result = health(events);
  expect(result.alerts.sort()).toEqual(['audit_failed', 'drift', 'unavailable', 'unmapped']);
  expect(result.counts.stale).toBe(1);
  expect(result.counts.unmapped).toBe(1);
  expect(result.latency['<=50']).toBe(5);
});

it('requires audit for open-proof system mutations and preserves unaudited refusals', async () => {
  const catalog = new ActionCatalog([{ id: 'device.enrollment', scope: 'system', callerKinds: ['anonymous'],
    surfaces: ['browser'], proof: ['open'] }]);
  const service = new AccessService({ catalog, clock: Date.now, policies: { read: () => ({ revision: 1, grants: [] }) } });
  const run = ctx => service.runAuthorized({ ctx, action: 'device.enrollment',
    resource: { householdId: null, id: 'device', type: 'enrollment' } }, write);
  const write = vi.fn();
  const ctx = { householdId: null, actor: { kind: 'anonymous', id: 'fixture' }, surface: 'browser' };
  await expect(run(ctx)).rejects.toMatchObject({ accessDecision: { effect: 'unavailable', reason: 'audit_failed' } });
  expect(write).not.toHaveBeenCalled();
  await expect(run({ ...ctx, actor: { kind: 'device', id: 'fixture' } })).rejects.toMatchObject({
    accessDecision: { effect: 'deny', reason: 'invalid_caller' },
  });
  expect(write).not.toHaveBeenCalled();
});

it('times refusals at ingress, including parser errors and challenges', async () => {
  const events = [];
  const telemetry = new AccessTelemetry({ catalog: new ActionCatalog(), logger: {
    info: (event, data) => events.push({ event, data }),
  } });
  let time = 0;
  const app = express();
  app.use(withRequestContext((_req, _res, next) => next(),
    (status, elapsedMs) => telemetry.start({ elapsedMs }).finish(refusalForStatus(status)),
    { monotonicClock: () => time }));
  app.use((_req, _res, next) => { time += 25; next(); });
  app.use(express.json({ limit: '10b' }));
  app.post('/challenge', (_req, res) => res.sendStatus(428));
  app.post('/failure', (_req, res) => res.sendStatus(500));
  app.use((error, _req, res, _next) => res.sendStatus(error.status));
  const badJson = await request(app).post('/challenge').set('Content-Type', 'application/json').send('{').expect(400);
  const tooLarge = await request(app).post('/challenge').send({ text: 'CANARY-private' }).expect(413);
  const challenge = await request(app).post('/challenge').send({}).expect(428);
  const failure = await request(app).post('/failure').send({}).expect(500);
  expect(events.filter(row => row.event === 'iam.outcome').map(row => row.data)).toEqual([
    expect.objectContaining({ requestId: badJson.headers['x-request-id'], effect: 'deny', durationMs: 25 }),
    expect.objectContaining({ requestId: tooLarge.headers['x-request-id'], effect: 'deny', durationMs: 25 }),
    expect.objectContaining({ requestId: challenge.headers['x-request-id'], effect: 'challenge', reason: 'approval_required', durationMs: 25 }),
    expect.objectContaining({ requestId: failure.headers['x-request-id'], effect: 'unavailable', durationMs: 25 }),
  ]);
});

it('preserves simulation effects and revisions from the evaluator', async () => {
  const catalog = new ActionCatalog();
  const key = { surfaceId: 'fixture', channel: 'job', operation: 'fixture', variant: '' };
  const permission = { id: 'fixture.write', label: 'Fixture permission', serviceId: 'fixture', resourceType: 'fixture', scope: 'household',
    defaultRoles: [], sensitive: true, effects: ['write'], resolver: 'fixture',
    callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };
  const operation = { ...key, action: permission.id, operationId: permission.id, access: 'protected' };
  expect(compileContracts({ catalog, manifests: [{ version: 1, owner: '__capabilities/device-dispatch',
    permissions: [permission], operations: [operation] }], rows: [{ ...operation, observed: true }],
    resolvers: { fixture: () => ({ householdId: 'home', type: 'fixture', id: 'target' }) },
  }).issues).toEqual([]);
  const events = [];
  const service = { telemetry: new AccessTelemetry({ catalog, logger: {
    info: (event, data) => events.push({ event, data }),
  } }) };
  const invoke = vi.fn();
  for (const [effect, reason] of [['challenge', 'approval_required'], ['unavailable', 'store_unreadable']]) {
    const decision = { effect, reason, policyRevision: 4 };
    service.explain = async ({ telemetryTrace }) => { telemetryTrace.record(decision); return decision; };
    await expect(dispatchContract({ key, ctx: { householdId: 'home' }, catalog, accessService: service,
      preview: true, invoke })).rejects.toMatchObject({ accessDecision: decision });
    expect(events.at(-1)).toMatchObject({ event: 'iam.outcome', data: { ...decision, mode: 'simulation' } });
  }
  expect(invoke).not.toHaveBeenCalled();
});

it.each([
  ['throws', () => { throw Error('log store gone'); }], ['rejects', async () => { throw Error('log store gone'); }],
])('decides the same when the log %s: a refusal stays one, and a permitted action runs once', async (_how, info) => {
  const householdId = 'home', resource = { householdId, type: 'note', id: 'n1' };
  const catalog = new ActionCatalog([{ id: 'notes.edit', scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] }]);
  const member = personId => ({ householdId, accountId: personId, personId, active: true, ageClass: 'adult', roles: ['member'] });
  const logger = { info: vi.fn(info), warn: vi.fn(info), error: vi.fn(info) };
  const service = new AccessService({ catalog, clock: Date.now, logger,
    memberships: { forAccount: (_home, id) => member(id), member: (_home, id) => member(id) },
    policies: { read: () => ({ householdId, revision: 1, grants: [{ id: 'g1', action: 'notes.edit', scope: 'household', effect: 'allow',
      grantee: { kind: 'account', id: 'pat' } }] }) } });
  const run = (id, effect) => service.runAuthorized({ action: 'notes.edit', resource, ctx: { householdId, surface: 'browser',
    actor: { kind: 'account', id }, membership: member(id), session: { id: 'session' },
    evidence: [{ kind: 'session', expiresAt: Date.now() + 60_000 }] } }, effect);
  const refused = vi.fn(), allowed = vi.fn(() => 'saved');
  await expect(run('ada', refused)).rejects.toMatchObject({ accessDecision: { effect: 'deny' } });
  expect(refused).not.toHaveBeenCalled();
  expect(await run('pat', allowed)).toBe('saved');
  expect(allowed).toHaveBeenCalledTimes(1);
  expect(logger.info).toHaveBeenCalled();
});

it('strips trigger payloads even outside a request and tolerates rejected log promises', async () => {
  const events = [];
  const logger = correlateTriggerLogger({ info: async (event, data, options) => {
    events.push({ event, data, options });
    throw Error('CANARY-logger');
  } });
  logger.info('trigger.fired', { rawUid: 'CANARY-uid' }, { context: { actor: 'CANARY-actor' } });
  await new Promise(resolve => setImmediate(resolve));
  expect(events).toEqual([{ event: 'trigger.fired', data: { requestId: null }, options: undefined }]);
});
