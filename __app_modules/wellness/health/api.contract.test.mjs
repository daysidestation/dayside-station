import { runWithRequestContext } from '#system/runtime/requestContext.mjs';
import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import express from 'express';
import request from 'supertest';
import { expect, it, onTestFinished } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ActionCatalog, createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { personalAccess } from '#api/middleware/personalAccess.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { verifyRegisteredOwnerContract } from '../../../tests/_lib/api-contract/verifyOwnerContract.mjs';
import { createHealthRouter } from './server/api/routers/health.mjs';
import { createHealthDashboardRouter } from './server/api/routers/health-dashboard.mjs';
import { createHealthMentionsRouter } from './server/api/routers/health-mentions.mjs';
import { createHealthCoachAdminRouter } from './server/api/routers/health-coach-admin.mjs';
import { MedicalReadingsService } from './server/application/health/MedicalReadingsService.mjs';
import { AggregateHealthUseCase } from './server/application/health/AggregateHealthUseCase.mjs';
import { BudgetService } from './server/application/health/BudgetService.mjs';
import { HealthOperations } from './server/application/health/HealthOperations.mjs';

import { FoodLogReview, nutritionLogVersion } from './server/application/nutrition/FoodLogReview.mjs';
import { createNutriLog } from './server/nutrition-records.mjs';
import { YamlFoodLogDatastore } from './server/adapters/persistence/yaml/YamlFoodLogDatastore.mjs';
import { YamlNutriListDatastore } from './server/adapters/persistence/yaml/YamlNutriListDatastore.mjs';
import { YamlObservationStore } from './server/adapters/persistence/yaml/YamlObservationStore.mjs';
import { createObservationPairingService } from './server/application/nutrition/ObservationPairingService.mjs';
import { NutritionReceiptPublisher } from './server/application/nutrition/NutritionReceiptPublisher.mjs';
import { NutritionReceiptRenderer } from './server/rendering/NutritionReceiptRenderer.mjs';

const owner = '__app_modules/wellness/health';
const prefix = '/api/v1/health';
it('reconciles Health mounts and enforces personal and administrator access before health effects', async () => {
  const foundation = createFoundationActionCatalog();
  const catalog = new ActionCatalog(['health.history', 'health.write', 'nutrition.history', 'nutrition.write'].map(id => foundation.action(id)));
  const member = { householdId: 'home', personId: 'p', storageKey: 'reader', accountId: 'a', roles: ['member'], ageClass: 'adult', active: true };
  const foreign = { ...member, personId: 'q', storageKey: 'other', accountId: 'b' };
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members: [member, foreign] }) } });
  const actions = ['health.history', 'health.write', 'nutrition.history', 'nutrition.write', 'health-coach.read', 'health-coach.write'];
  const grants = actions.map(action => ({ id: action, action, scope: 'self', effect: 'allow', grantee: { kind: 'account', id: 'a' } }));
  const runtime = {
    catalog, directory, routes: { enabledFor: () => true, isCurrent: () => true, now: () => 1 },
    sessionStore: { resolve: () => true },
    resolveScope: ({ origin, actorId }) => ({ homeId: origin, actorId }),
    personData: { personalStore: scope => directory.member(scope.homeId, scope.actorId) },
    accessService: new AccessService({ catalog, memberships: directory, audit: () => true, clock: () => 1,
      policies: { read: () => ({ householdId: 'home', revision: 1, grants }) } }),
  };
  const records = { reader: { readings: [] }, other: { readings: [] } };
  const medicalService = new MedicalReadingsService({ store: {
    load: user => structuredClone(records[user]),
    save: (doc, user) => { records[user] = structuredClone(doc); },
  }, createId: () => 'reading-1', logger: {} });
  const closures = { reader: {}, other: {} };
  const merged = { reader: {}, other: {} };
  const healthStore = {
    loadHealthData: async user => ({ ...merged[user] }),
    saveHealthData: async (user, records) => { merged[user] = records; },
    loadWeightData: async () => ({}),
    loadActivityData: async () => ({}),
    loadObservations: async () => [],
    loadFitnessData: async () => ({}),
    loadNutritionData: async () => ({}),
    loadCoachingData: async () => ({}),
    loadAdjustedNutritionData: async () => ({}),
    getWorkoutsForRange: async () => ({}),
  };
  const healthService = new AggregateHealthUseCase({ healthStore, logger: {} });
  const goals = { reader: null, other: null };
  const budgetService = new BudgetService({ goalsStore: {
    load: user => goals[user],
    save: (doc, user) => { goals[user] = structuredClone(doc); },
  }, healthStore, nutriListStore: {}, clock: { now: () => 1 }, logger: {} });
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-contract-'));
  onTestFinished(() => fs.rmSync(fixtureDir, { recursive: true, force: true }));
  const dataService = { user: { resolveDir: (relative, user) => path.join(fixtureDir, user, relative) } };
  const nutritionItems = new YamlNutriListDatastore({ dataService, logger: {} });
  const foodLogs = new YamlFoodLogDatastore({ configService: { getUserDir: user => path.join(fixtureDir, user) }, logger: {} });
  const reviewService = new FoodLogReview({ foodLogs, items: nutritionItems, logger: {} });
  const log = createNutriLog({
    userId: 'reader', conversationId: 'telegram:reader', meal: { date: '2026-01-01', time: 'morning' },
    metadata: { source: 'text', messageId: '22' }, timezone: 'America/Los_Angeles',
    timestamp: new Date('2026-01-01T18:00:00Z'),
    items: [{ id: 'food000001', label: 'Example food', grams: 100, unit: 'g', amount: 100, calories: 90, protein: 5, carbs: 10, fat: 3, icon: 'default', color: 'green' }],
  });
  await foodLogs.save(log);
  const observations = new YamlObservationStore({ dataService, logger: {} });
  const receiptWrites = [];
  let checkpoint = null;
  const publisher = new NutritionReceiptPublisher({
    destinationFor: user => 'telegram:' + user,
    linkFor: (log, destination) => log.conversationId === destination && log.metadata.messageId ? { messageId: log.metadata.messageId, caption: false } : null,
    foodLogs, items: nutritionItems,
    checkpoints: { load: () => structuredClone(checkpoint), save: (_user, state) => { checkpoint = structuredClone(state); } },
    renderer: new NutritionReceiptRenderer(),
    surface: { updateMessage: (...args) => receiptWrites.push(args) }, logger: { info() {}, warn() {} },
  });
  const dashboards = {};
  let failWrite = false;
  const healthOperations = new HealthOperations({
    healthData: {
      loadDashboard: user => ({ found: user in dashboards, value: dashboards[user] }),
      replaceDashboard(user, revision, doc, resolve) {
        if (failWrite) throw Object.assign(new Error('Unavailable'), { status: 503 });
        if (resolve(this.loadDashboard(user)).revision !== revision) {
          throw Object.assign(new Error('Conflict'), { status: 409 });
        }
        dashboards[user] = doc;
        return resolve(this.loadDashboard(user));
      },
      loadDayClosedData: user => closures[user],
      markDayStatus: (user, date, status) => { closures[user][date] = status; },
      clearDayStatus: (user, date) => { delete closures[user][date]; },
    },
    nutritionItems, nutritionInput: { reviewPending: input => reviewService.execute(input),
      suggestMealGroups: async () => { throw Object.assign(new Error('Unavailable'), { status: 503 }); } },
    today: () => '2026-01-02', newId: () => 'food-1',
  });
  const observationPairing = createObservationPairingService({
    observationStore: observations,
    entries: {
      find: (user, uuid) => healthOperations.findNutritionItem(user, uuid),
      update: (user, uuid, changes) => healthOperations.updateNutritionItem(user, uuid, changes, { ratify: false }),
    }, logger: {},
  });
  const coachDocs = { reader: {}, other: {} };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }), assemble() {
      const app = express();
      app.use(express.json(), (req, _res, next) => {
        req.householdId = 'home';
        if (req.get('Authorization') === 'Bearer verified') {
          req.user = { sub: 'p', hid: 'home' };
          req.authIdentity = { membership: member, householdId: 'home', actor: { kind: 'account', id: 'a' },
            session: { id: 's' }, evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
        }
        next();
      });
      app.use('/api/v1', personalAccess({ scopedAuth: runtime, sessionCurrent: () => true, appRoutes: [] }));
      const router = createHealthRouter({ healthOperations, medicalService, healthService, budgetService, catalogService: { getByUpc() {} },
        savedMealsService: {}, templateService: {}, catalogAuditService: {}, observationPairing, receiptPublisherProvider: () => publisher, logger: {} });
      router.use('/mentions', createHealthMentionsRouter({ mentionSuggestions: {} }));
      app.use(prefix, router);
      app.use('/api/v1/health-dashboard', createHealthDashboardRouter({ dashboardService: {
        getForDate: ({ userId, date }) => ({ userId, date, dashboard: {} }),
        getToday: ({ userId }) => ({ userId, date: '2026-01-02', dashboard: {} }),
        deleteForDate: ({ userId, date }) => ({ userId, date }),
      } }));
      app.use('/api/v1/admin/health-coach', createHealthCoachAdminRouter({
        isKnownUser: user => user in coachDocs,
        workspaceRepository: {
          readAdminConfigDocument: (user, document) => ({ found: true, value: coachDocs[user][document] }),
          saveAdminConfigDocument: (user, document, parsed) => { coachDocs[user][document] = parsed; return true; },
        },
      }));
      return app;
    } });
  const compiled = verifyRegisteredOwnerContract({ catalog, capture, owner, count: 152,
    owned: row => row.sourceOwner === owner && row.observed });
  expect(compiled.permissions).toHaveLength(6);
  expect(compiled.permissions.every(permission => permission.scope === 'person' && permission.sensitive && !permission.defaultRoles.length)).toBe(true);
  // Capture the actual dispatcher selection on each response. A shared
  // personal-data guard can refuse a request before it selects a route.
  const app = request((req, res) => {
    const selected = [];
    runWithRequestContext({
      noteOperation(id) { selected.push(id); res.setHeader('X-Test-Operation', selected.join(',')); },
      notedOperation: () => selected.at(-1),
    }, () => capture.result(req, res));
  });
  const auth = call => call.set('Authorization', 'Bearer verified');
  const validate = (method, path, body, response, status = 200) => {
    const op = compiled.openApi.paths[path][method];
    if (body) expect(validateApiPayload(op.requestBody.content['application/json'].schema, body, compiled.openApi)).toEqual([]);
    expect(validateApiPayload(op.responses[status].content['application/json'].schema, response.body, compiled.openApi)).toEqual([]);
    expect(response.status).toBe(status);
    if (status === 200 || status === 503) {
      expect(response.headers['x-test-operation']).toBe(op.operationId);
      observeOutcome(op.operationId, status === 200 ? 'positive' : 'unavailable', response);
    }
  };
  const contextPath = prefix + '/context';
  const context = await auth(app.get(contextPath)).expect(200);
  expect(context.headers['cache-control']).toBe('private, no-store');
  expect(context.body).toMatchObject({
    userId: 'reader', dashboard: { layout: null, revision: 'absent', status: 'default' },
  });
  validate('get', contextPath, null, context);
  await auth(app.get(contextPath + '?userId=other')).expect(403);
  await app.get(contextPath).expect(401);

  const layoutPath = prefix + '/dashboard-layout';
  const layout = {
    version: 1, home: 'medical',
    tabs: [{ id: 'medical', label: 'Medical', tiles: { readings: { type: 'medicalReadings' } },
      rows: [{ tiles: ['readings'] }] }],
  };
  const body = { expectedRevision: 'absent', layout };
  await app.put(layoutPath).send(body).expect(401);
  await auth(app.put(layoutPath + '?personId=q')).send(body).expect(403);
  await auth(app.put(layoutPath)).send({ ...body, userId: 'other' }).expect(403);
  const writeGrant = grants.splice(grants.findIndex(grant => grant.action === 'health.write'), 1)[0];
  await auth(app.put(layoutPath)).send(body).expect(403);
  grants.push(writeGrant);
  expect(dashboards).toEqual({});
  failWrite = true;
  const unavailable = await auth(app.put(layoutPath)).send(body).expect(503);
  validate('put', layoutPath, body, unavailable, 503);
  failWrite = false;
  const invalid = await auth(app.put(layoutPath)).send({ ...body, layout: { ...layout, home: 'missing' } }).expect(422);
  validate('put', layoutPath, null, invalid, 422);
  const malformed = await auth(app.put(layoutPath)).send({ layout }).expect(400);
  validate('put', layoutPath, null, malformed, 400);
  const layoutSaved = await auth(app.put(layoutPath)).send(body).expect(200);
  validate('put', layoutPath, body, layoutSaved);
  const custom = await auth(app.get(contextPath)).expect(200);
  expect(custom.body.dashboard).toEqual(layoutSaved.body);
  expect(custom.body.dashboard.layout).toEqual(layout);
  validate('get', contextPath, null, custom);
  const layoutStale = await auth(app.put(layoutPath)).send(body).expect(409);
  validate('put', layoutPath, body, layoutStale, 409);
  const reset = { expectedRevision: layoutSaved.body.revision, layout: null };
  const resetResponse = await auth(app.put(layoutPath)).send(reset).expect(200);
  validate('put', layoutPath, reset, resetResponse);
  expect(dashboards).toEqual({ reader: { version: 1, useDefault: true } });

  const status = await auth(app.get(prefix + '/status')).expect(200);
  validate('get', prefix + '/status', null, status);
  const medical = { metric: 'custom', value: 7, unit: 'units', date: '2026-01-01' };
  const added = await auth(app.post(prefix + '/medical')).send(medical).expect(200);
  validate('post', prefix + '/medical', medical, added);
  expect(records.reader.readings).toEqual([added.body.reading]);
  const fetched = await auth(app.get(prefix + '/medical')).expect(200);
  validate('get', prefix + '/medical', null, fetched);
  expect(fetched.body.metrics[0].readings).toEqual(records.reader.readings);
  const before = structuredClone(records);
  await auth(app.post(prefix + '/medical?personId=q')).send(medical).expect(403);
  await app.post(prefix + '/medical').send(medical).expect(401);
  await auth(app.post(prefix + '/medical')).send({ ...medical, value: 'bad' }).expect(400);
  expect(records).toEqual(before);
  await auth(app.get(prefix + '/medical?userId=other')).expect(403);
  await auth(app.get('/api/v1/health-dashboard/other')).expect(403);
  const day = { date: '2026-01-01', status: 'done' };
  const closed = await auth(app.post(prefix + '/nutrition/day-status')).send(day).expect(200);
  validate('post', prefix + '/nutrition/day-status', day, closed);
  expect(closures.reader[day.date]).toBe('done');
  const beforeClosure = structuredClone(closures);
  await auth(app.post(prefix + '/nutrition/day-status')).send({ ...day, userId: 'other' }).expect(403);
  expect(closures).toEqual(beforeClosure);
  const goalBody = { sex: 'female', heightIn: 60, birthYear: 1990, macroGoals: { proteinG: null } };
  const goalSaved = await auth(app.put(prefix + '/goals')).send(goalBody).expect(200);
  validate('put', prefix + '/goals', goalBody, goalSaved);
  expect(goals.reader).toEqual(goalBody);
  const goalRead = await auth(app.get(prefix + '/goals')).expect(200);
  validate('get', prefix + '/goals', null, goalRead);
  expect(goalRead.body.goals).toEqual(goalBody);
  const beforeGoals = structuredClone(goals);
  await auth(app.put(prefix + '/goals')).send({ ...goalBody, userId: 'other' }).expect(403);
  await auth(app.put(prefix + '/goals')).send({ ...goalBody, sex: 'unknown' }).expect(400);
  expect(goals).toEqual(beforeGoals);
  const daily = await auth(app.get(prefix + '/daily?days=1')).expect(200);
  validate('get', prefix + '/daily', null, daily);
  expect(Object.keys(merged.reader)).toHaveLength(1);
  expect(merged.other).toEqual({});
  expect(Object.values(daily.body.data)[0]).toHaveProperty('nutrition');
  const nutritionGrant = grants.findIndex(grant => grant.action === 'nutrition.history');
  const [removedGrant] = grants.splice(nutritionGrant, 1);
  const redacted = await auth(app.get(prefix + '/daily?days=1')).expect(200);
  expect(Object.values(redacted.body.data)[0]).not.toHaveProperty('nutrition');
  await auth(app.get(prefix + '/goals')).expect(403);
  grants.push(removedGrant);
  await auth(app.get(prefix + '/daily?personId=q')).expect(403);
  expect(merged.other).toEqual({});
  const pendingPath = prefix + '/nutrition/pending/{id}/review';
  const pendingUrl = pendingPath.replace('{id}', log.id);
  const pendingContract = compiled.openApi.paths[pendingPath].post;
  const pendingSchema = pendingContract.requestBody.content['application/json'].schema;
  const reviewBody = { ...pendingContract.requestBody.content['application/json'].examples.sample.value,
    expectedVersion: nutritionLogVersion(log), items: [{ id: 'food000001', calories: 100 }], portionFactor: 1 };
  const rejectedAction = { ...reviewBody, action: 'approve' };
  const beforeReview = nutritionLogVersion(await foodLogs.findById('reader', log.id));
  await auth(app.post(pendingUrl)).send(rejectedAction).expect(400);
  expect(nutritionLogVersion(await foodLogs.findById('reader', log.id))).toBe(beforeReview);
  expect(validateApiPayload(pendingSchema, rejectedAction, compiled.openApi)).not.toEqual([]);
  const unsupported = { ...reviewBody, items: [{ id: 'food000001', name: 'Invalid review field' }] };
  await auth(app.post(pendingUrl)).send(unsupported).expect(400);
  expect(validateApiPayload(pendingSchema, unsupported, compiled.openApi)).not.toEqual([]);
  expect(nutritionLogVersion(await foodLogs.findById('reader', log.id))).toBe(beforeReview);
  const reviewed = await auth(app.post(pendingUrl)).send(reviewBody).expect(200);
  validate('post', pendingPath, reviewBody, reviewed);
  expect(reviewed.body).toMatchObject({ success: true, logUuid: log.id, status: 'accepted', version: expect.any(String) });
  const [entry] = await nutritionItems.findByLogId('reader', log.id);
  expect(entry.calories).toBe(100);
  const replay = await auth(app.post(pendingUrl)).send(reviewBody).expect(200);
  validate('post', pendingPath, reviewBody, replay);
  expect(replay.body).toEqual(reviewed.body);
  expect(await nutritionItems.findByLogId('reader', log.id)).toHaveLength(1);
  const capturedAgain = { expectedVersion: reviewed.body.version, operationId: 'capture-again', action: 'capture' };
  const alreadyProcessed = await auth(app.post(pendingUrl)).send(capturedAgain).expect(200);
  validate('post', pendingPath, capturedAgain, alreadyProcessed);
  expect(alreadyProcessed.body).toEqual({ success: true, logUuid: log.id, status: 'accepted', alreadyProcessed: true });
  await auth(app.post(pendingUrl + '?personId=q')).send(reviewBody).expect(403);

  const weight = observations.append('reader', { kind: 'weight', value: 82, unit: 'g', scaleId: 'scale-1', at: '2026-01-01 18:04:12' });
  const otherWeight = observations.append('other', { kind: 'weight', value: 90, unit: 'g', scaleId: 'scale-1', at: '2026-01-01 18:04:12' });
  const pairPath = prefix + '/nutrition/observations/{id}/pair';
  const dismissPath = prefix + '/nutrition/observations/{id}/dismiss';
  for (const route of [pairPath, dismissPath]) {
    const idParam = compiled.openApi.paths[route].post.parameters.find(p => p.name === 'id');
    expect(validateApiPayload(idParam.schema, idParam.example, compiled.openApi)).toEqual([]);
    expect(validateApiPayload(idParam.schema, 'example', compiled.openApi)).not.toEqual([]);
  }
  const pairBody = { entryUuid: entry.uuid };
  const badPair = await auth(app.post(pairPath.replace('{id}', 'example'))).send(pairBody).expect(400);
  validate('post', pairPath, pairBody, badPair, 400);
  await auth(app.post(pairPath.replace('{id}', otherWeight.id))).send(pairBody).expect(404);
  expect(observations.get('other', otherWeight.id)).toEqual(otherWeight);
  const paired = await auth(app.post(pairPath.replace('{id}', weight.id))).send(pairBody).expect(200);
  validate('post', pairPath, pairBody, paired);
  expect((await nutritionItems.findByUuid('reader', entry.uuid)).grams).toBe(82);
  const dismissible = observations.append('reader', { kind: 'container', value: 'mug', scaleId: 'scale-1', at: '2026-01-01 19:00:00' });
  const dismissed = await auth(app.post(dismissPath.replace('{id}', dismissible.id))).expect(200);
  validate('post', dismissPath, null, dismissed);
  expect(observations.get('reader', dismissible.id).status).toBe('dismissed');

  const restorePath = prefix + '/nutrition/restore';
  const oldRows = await nutritionItems.findByDate('reader', '2026-01-01');
  for (const [body, status] of [[{ entryIds: [] }, 400], [{ entryIds: ['missing'] }, 409]]) {
    const refused = await auth(app.post(restorePath)).send(body).expect(status);
    validate('post', restorePath, null, refused, status);
    expect(await nutritionItems.findByDate('reader', '2026-01-01')).toEqual(oldRows);
  }
  await auth(app.delete(prefix + '/nutrilist/' + entry.uuid)).expect(200);
  const restoreBody = { entryIds: [entry.uuid] };
  const restored = await auth(app.post(restorePath)).send(restoreBody).expect(200);
  validate('post', restorePath, restoreBody, restored);
  expect(await nutritionItems.findByUuid('reader', entry.uuid)).toMatchObject({ grams: 82 });

  const receiptPath = prefix + '/nutrition/receipts/reconcile';
  const missingReceipt = { logIds: ['missing'], dryRun: true };
  const absent = await auth(app.post(receiptPath)).send(missingReceipt).expect(404);
  validate('post', receiptPath, missingReceipt, absent, 404);
  const badReceipt = await auth(app.post(receiptPath)).send({ logIds: [] }).expect(400);
  validate('post', receiptPath, null, badReceipt, 400);
  const previewBody = { logIds: [log.id], dryRun: true };
  const preview = await auth(app.post(receiptPath)).send(previewBody).expect(200);
  validate('post', receiptPath, previewBody, preview);
  expect(preview.body.receipts).toHaveLength(1);
  expect(preview.body.receipts[0]).toMatchObject({ logId: log.id, delivery: 'preview' });
  expect(receiptWrites).toEqual([]);
  expect(checkpoint).toBeNull();
  const stale = { logIds: [log.id], dryRun: false, expectedFingerprints: { [log.id]: 'a'.repeat(64) } };
  const refusedReceipt = await auth(app.post(receiptPath)).send(stale).expect(409);
  validate('post', receiptPath, stale, refusedReceipt, 409);
  expect(receiptWrites).toEqual([]);
  expect(checkpoint).toBeNull();
  const applyBody = { ...stale, expectedFingerprints: { [log.id]: preview.body.receipts[0].fingerprint } };
  const applied = await auth(app.post(receiptPath)).send(applyBody).expect(200);
  validate('post', receiptPath, applyBody, applied);
  expect(applied.body.receipts[0].delivery).toBe('updated');
  expect(receiptWrites).toHaveLength(1);
  const config = { parsed: { example: true } };
  const coach = '/api/v1/admin/health-coach/members/reader/config/goals';
  await auth(app.put(coach)).send(config).expect(403);
  expect(coachDocs).toEqual({ reader: {}, other: {} });
  member.roles = ['admin'];
  const saved = await auth(app.put(coach)).send(config).expect(200);
  validate('put', '/api/v1/admin/health-coach/members/{username}/config/{document}', config, saved);
  expect(coachDocs.reader.goals).toEqual(config.parsed);
  const coachRead = await auth(app.get(coach)).expect(200);
  validate('get', '/api/v1/admin/health-coach/members/{username}/config/{document}', null, coachRead);
  expect(coachRead.body.parsed).toEqual(config.parsed);
  const beforeCoach = structuredClone(coachDocs);
  await auth(app.put(coach.replace('/reader/', '/other/'))).send(config).expect(403);
  member.roles = ['member'];
  await auth(app.put(coach)).send({ parsed: {} }).expect(403);
  expect(coachDocs).toEqual(beforeCoach);
  // The suggestions are out: the reason reaches the caller as it is.
  const meal = { date: '2026-01-02', bucket: 'evening', selectedIds: [] };
  observeOutcome('health.nutrition.meal-suggestions.post', 'unavailable',
    await auth(app.post(prefix + '/nutrition/meal-suggestions')).send(meal).expect(503));
}, 60_000);
