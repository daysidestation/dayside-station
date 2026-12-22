import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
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
  const healthOperations = new HealthOperations({
    healthData: {
      loadDayClosedData: user => closures[user],
      markDayStatus: (user, date, status) => { closures[user][date] = status; },
      clearDayStatus: (user, date) => { delete closures[user][date]; },
    },
    nutritionItems: {}, nutritionInput: {},
    today: () => '2026-01-02', newId: () => 'food-1',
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
        savedMealsService: {}, templateService: {}, catalogAuditService: {}, observationPairing: {}, logger: {} });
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
  const compiled = verifyRegisteredOwnerContract({ catalog, capture, owner, count: 151,
    owned: row => row.sourceOwner === owner && row.observed });
  expect(compiled.permissions).toHaveLength(6);
  expect(compiled.permissions.every(permission => permission.scope === 'person' && permission.sensitive && !permission.defaultRoles.length)).toBe(true);
  const app = request(capture.result);
  const auth = call => call.set('Authorization', 'Bearer verified');
  const validate = (method, path, body, response) => {
    const op = compiled.openApi.paths[path][method];
    if (body) expect(validateApiPayload(op.requestBody.content['application/json'].schema, body, compiled.openApi)).toEqual([]);
    expect(validateApiPayload(op.responses['200'].content['application/json'].schema, response, compiled.openApi)).toEqual([]);
  };
  const status = await auth(app.get(prefix + '/status')).expect(200);
  validate('get', prefix + '/status', null, status.body);
  const medical = { metric: 'custom', value: 7, unit: 'units', date: '2026-01-01' };
  const added = await auth(app.post(prefix + '/medical')).send(medical).expect(200);
  validate('post', prefix + '/medical', medical, added.body);
  expect(records.reader.readings).toEqual([added.body.reading]);
  const fetched = await auth(app.get(prefix + '/medical')).expect(200);
  validate('get', prefix + '/medical', null, fetched.body);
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
  validate('post', prefix + '/nutrition/day-status', day, closed.body);
  expect(closures.reader[day.date]).toBe('done');
  const beforeClosure = structuredClone(closures);
  await auth(app.post(prefix + '/nutrition/day-status')).send({ ...day, userId: 'other' }).expect(403);
  expect(closures).toEqual(beforeClosure);
  const goalBody = { sex: 'female', heightIn: 60, birthYear: 1990, macroGoals: { proteinG: null } };
  const goalSaved = await auth(app.put(prefix + '/goals')).send(goalBody).expect(200);
  validate('put', prefix + '/goals', goalBody, goalSaved.body);
  expect(goals.reader).toEqual(goalBody);
  const goalRead = await auth(app.get(prefix + '/goals')).expect(200);
  validate('get', prefix + '/goals', null, goalRead.body);
  expect(goalRead.body.goals).toEqual(goalBody);
  const beforeGoals = structuredClone(goals);
  await auth(app.put(prefix + '/goals')).send({ ...goalBody, userId: 'other' }).expect(403);
  await auth(app.put(prefix + '/goals')).send({ ...goalBody, sex: 'unknown' }).expect(400);
  expect(goals).toEqual(beforeGoals);
  const daily = await auth(app.get(prefix + '/daily?days=1')).expect(200);
  validate('get', prefix + '/daily', null, daily.body);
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
  const config = { parsed: { example: true } };
  const coach = '/api/v1/admin/health-coach/members/reader/config/goals';
  await auth(app.put(coach)).send(config).expect(403);
  expect(coachDocs).toEqual({ reader: {}, other: {} });
  member.roles = ['admin'];
  const saved = await auth(app.put(coach)).send(config).expect(200);
  validate('put', '/api/v1/admin/health-coach/members/{username}/config/{document}', config, saved.body);
  expect(coachDocs.reader.goals).toEqual(config.parsed);
  const coachRead = await auth(app.get(coach)).expect(200);
  validate('get', '/api/v1/admin/health-coach/members/{username}/config/{document}', null, coachRead.body);
  expect(coachRead.body.parsed).toEqual(config.parsed);
  const beforeCoach = structuredClone(coachDocs);
  await auth(app.put(coach.replace('/reader/', '/other/'))).send(config).expect(403);
  member.roles = ['member'];
  await auth(app.put(coach)).send({ parsed: {} }).expect(403);
  expect(coachDocs).toEqual(beforeCoach);
}, 60_000);
