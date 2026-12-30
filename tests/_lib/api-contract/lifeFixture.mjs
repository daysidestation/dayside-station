import express from 'express';
import request from 'supertest';
import { expect } from 'vitest';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ActionCatalog, createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { personalAccess } from '#api/middleware/personalAccess.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { errorHandlerMiddleware } from '#system/http/middleware/index.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { validateApiDocument, validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { checkSurfaceCoverage } from '#composition/access/surfaceCatalog.mjs';
import { inventory } from '../../../scripts/access/api-inventory.mjs';
import createLifeRouter from '../../../__app_modules/personal/life/server/api/life.mjs';
import createReviewRouter from '../../../__app_modules/personal/life/server/api/life/reviews.mjs';
import { ReviewService } from '../../../__app_modules/personal/life/server/application/review/ReviewService.mjs';
import { YamlReviewStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlReviewStore.mjs';
import { LifeApiOperations } from '../../../__app_modules/personal/life/server/application/LifeApiOperations.mjs';
import { LifePlanOperations } from '../../../__app_modules/personal/life/server/application/LifePlanOperations.mjs';
import * as presenters from '../../../__app_modules/personal/life/server/application/presenters/lifePlanPresenter.mjs';
import { PlanAuthoringService } from '../../../__app_modules/personal/life/server/application/services/PlanAuthoringService.mjs';
import { FeedbackService } from '../../../__app_modules/personal/life/server/application/services/FeedbackService.mjs';
import { CeremonyService } from '../../../__app_modules/personal/life/server/application/services/CeremonyService.mjs';
import { DriftService } from '../../../__app_modules/personal/life/server/application/services/DriftService.mjs';
import { AlignmentService } from '../../../__app_modules/personal/life/server/application/services/AlignmentService.mjs';
import { RetroService } from '../../../__app_modules/personal/life/server/application/services/RetroService.mjs';
import { CadenceService } from '../../../__app_modules/personal/life/server/domain/services/CadenceService.mjs';
import { GoalStateService } from '../../../__app_modules/personal/life/server/domain/services/GoalStateService.mjs';
import { BeliefEvaluator } from '../../../__app_modules/personal/life/server/domain/services/BeliefEvaluator.mjs';
import { CeremonyDueResolver } from '../../../__app_modules/personal/life/server/domain/services/CeremonyDueResolver.mjs';
import { YamlLifePlanStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlLifePlanStore.mjs';
import { YamlCeremonyRecordStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlCeremonyRecordStore.mjs';
import { YamlLifeplanMetricsStore } from '../../../__app_modules/personal/life/server/adapters/persistence/YamlLifeplanMetricsStore.mjs';
import { createLifelogServices, createSavedWaypointsReader } from '../../../__capabilities/lifelog/server/composition.mjs';
import { createLifelogRouter } from '../../../__capabilities/lifelog/server/api/lifelog.mjs';
import { createLifelogWeightService } from '../../../__app_modules/wellness/health/server/composition/lifelog-weight.mjs';

export const lifeOwner = '__app_modules/personal/life';
export const lifelogOwner = '__capabilities/lifelog';
export const date = '2026-01-01';
const now = new Date(date + 'T12:00:00.000Z');
const logger = { info() {}, debug() {}, warn() {}, error() {} };

export async function lifeFixture(onTestFinished) {
  const root = mkdtempSync(join(tmpdir(), 'life-contract-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const foundation = createFoundationActionCatalog();
  const actions = ['life.history', 'life.write', 'life.reviews.read', 'life.reviews.write'];
  const catalog = new ActionCatalog(actions.map(id => foundation.action(id)));
  const actor = { kind: 'account', id: 'account-a' };
  const member = { householdId: 'home', personId: 'person-a', storageKey: 'reader', accountId: actor.id,
    roles: ['member', 'guardian.child'], ageClass: 'adult', active: true };
  const child = { ...member, personId: 'child', storageKey: 'dependent', accountId: 'account-b', roles: ['member'], ageClass: 'child' };
  const other = { ...member, personId: 'person-c', storageKey: 'other', accountId: 'account-c', roles: ['member'] };
  const members = [member, child, other];
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members }) } });
  const grants = actions.map(action => ({ id: action, action, scope: 'self', effect: 'allow', grantee: actor }));
  const state = { live: true, policyAvailable: true, locationMode: 'ok' };
  const runtime = { catalog, directory, routes: { enabledFor: () => true, isCurrent: () => state.live, now: () => 1 },
    sessionStore: { resolve: () => state.live }, resolveScope: ({ origin, actorId }) => ({ homeId: origin, actorId }),
    personData: { personalStore: scope => directory.member(scope.homeId, scope.actorId) },
    accessService: new AccessService({ catalog, memberships: directory, audit: () => true, clock: () => 1,
      policies: { read: () => {
        if (!state.policyAvailable) throw new InfrastructureError('Access policy unavailable', { code: 'store_unreadable' });
        return { householdId: 'home', revision: 1, grants };
      } } }) };
  const reads = [];
  const plans = new YamlLifePlanStore({ basePath: root });
  const planStore = { load: user => { reads.push(['plan', user]); return plans.load(user); },
    save: (user, plan) => plans.save(user, plan) };
  const ceremonyStore = new YamlCeremonyRecordStore({ basePath: root });
  const metrics = new YamlLifeplanMetricsStore({ basePath: root });
  const authoring = new PlanAuthoringService({ lifePlanStore: planStore });
  authoring.setPurpose('dependent', { statement: 'Dependent fixture purpose' });
  authoring.setPurpose('other', { statement: 'Foreign fixture purpose' });
  const users = { reader: { display_name: 'Reader fixture', timezone: 'UTC' },
    dependent: { display_name: 'Dependent fixture', timezone: 'UTC' }, other: { display_name: 'Foreign fixture', timezone: 'UTC' } };
  const weight = { reader: 150, dependent: 100, other: 200 };
  const saved = { id: 'saved', placeName: 'Saved place', arrivalAt: date + 'T02:00:00.000Z', departureAt: date + 'T03:00:00.000Z',
    latitude: 1, longitude: 2, timezone: 'UTC', sourceKey: 'prior' };
  const data = (username, filename) => {
    reads.push([filename, username]);
    if (filename === 'weight' || filename === 'lifelog/weight') return { [date]: { lbs: weight[username], lbs_average: weight[username] } };
    if (filename === 'calendar') return { [date]: [
      { time: date + 'T09:00:00.000Z', endTime: date + 'T10:00:00.000Z', summary: username + ' calendar', duration: 1, allday: false, location: null, description: null },
      { time: null, endTime: null, summary: username + ' all day', duration: null, allday: true, location: null, description: null },
    ] };
    if (filename === 'checkins') return [{ date, createdAt: date + 'T11:00:00.000Z', venue: { name: username + ' venue', category: null },
      location: { address: null, city: null, state: null }, shout: null, photos: [] }];
    if (filename === 'shopping') return { receipts: [{ date, merchant: username + ' shop', order_id: null, total: 3, items: [{ name: 'Fixture fruit' }] }] };
    if (filename === 'reddit') return [{ date, createdAt: date + 'T12:00:00.000Z', type: 'saved', subreddit: 'fixture', body: null, score: 0, isNsfw: false }];
    if (filename === 'strava') return { [date]: [{ id: 1, title: username + ' walk', type: 'Walk', startTime: '12:00 PM', minutes: 20, device_name: null }] };
    if (filename === 'todoist' || filename === 'clickup') return { [date]: [{ id: 'fixture-task', name: username + ' task', content: username + ' task', date,
      time: '09:00', action: 'completed', projectId: null, occurredAt: Date.parse(date + 'T09:00:00Z'), occurrenceId: 'fixture-task', occurredAtEstimated: false,
      actorId: null, createdAt: null }] };
    if (filename === 'location-waypoints') return username === 'reader' ? [saved] : [];
    return null;
  };
  const { lifelogAggregator: aggregator } = createLifelogServices({ userLoadFile: data, logger });
  const clock = { now: () => now, today: () => date };
  const cadence = new CadenceService();
  const ceremony = new CeremonyService({ lifePlanStore: planStore, ceremonyRecordStore: ceremonyStore, cadenceService: cadence });
  const feedback = new FeedbackService({ lifePlanStore: planStore });
  const drift = new DriftService({ lifePlanStore: planStore, metricsStore: metrics, aggregator, cadenceService: cadence, clock });
  const retrospective = new RetroService({ lifePlanStore: planStore, feedbackService: feedback, driftService: drift });
  const alignment = new AlignmentService({ lifePlanStore: planStore, metricsStore: metrics, cadenceService: cadence,
    ceremonyRecordStore: ceremonyStore, ceremonyDueResolver: new CeremonyDueResolver({ cadenceService: cadence }), clock });
  const lifePlanOperations = new LifePlanOperations({ plans: planStore, goalStates: new GoalStateService(), beliefEvaluator: new BeliefEvaluator(),
    cadence, ceremony, feedback, retrospective, authoring, drift, clock, serviceAvailability: { alignment: true, drift: true } });
  const lifeApi = new LifeApiOperations({ aggregator, userDirectory: { getProfile: user => users[user] }, listHouseholdUsers: () => Object.keys(users),
    defaultUsername: 'other', lifePlanOperations, readSavedWaypoints: createSavedWaypointsReader({ load: data }),
    readLocationHistory: async ({ username, from, to }) => {
      reads.push(['location', username, from, to]);
      if (state.locationMode !== 'ok') return { kind: state.locationMode };
      return { kind: 'ok', sourceKey: 'active',
        waypoints: [{ id: 'active', placeName: username + ' location', arrivalAt: date + 'T00:00:00.000Z',
          departureAt: date + 'T01:00:00.000Z', latitude: 1, longitude: 2 }],
        routes: [[{ at: date + 'T01:00:00.000Z', latitude: 1, longitude: 2 }]] };
    } });
  const weightService = createLifelogWeightService({ dataService: { user: { read: (filename, user) => data(user, filename) } },
    configService: { getHeadOfHousehold: () => 'other' } });
  let reviewIds = 0;
  const reviewClock = { now: () => new Date(state.reviewAt ?? now) };
  const reviewRecords = { read: async ({ ownerKey }) => { reads.push(['review', ownerKey]); return { candidates: [], coverage: [], notes: null }; },
    unavailable: async () => [], notesAccess: () => null };
  const reviewService = new ReviewService({
    storeFor: ownerKey => new YamlReviewStore({ basePath: root, ownerKey, logger }), candidateReader: reviewRecords,
    ranker: { rank: async () => null }, newId: () => String(++reviewIds).padStart(32, '0'), random: () => 0.5, clock: reviewClock, logger });
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }), assemble() {
      const app = express();
      app.use(express.json(), (req, _res, next) => {
        req.householdId = req.get('test-home') ?? 'home';
        if (req.get('Authorization') === 'Bearer fixture') {
          if (!req.get('test-no-user')) req.user = { sub: member.personId, hid: 'home', sid: 's' };
          req.authIdentity = { membership: member, householdId: 'home', actor, session: { id: 's' },
            evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
        }
        next();
      });
      app.use('/api/v1', personalAccess({ scopedAuth: runtime, sessionCurrent: () => state.live, appRoutes: {} }));
      app.use('/api/v1/life', createLifeRouter({ lifeApi, lifePlanOperations, alignmentService: alignment, driftService: drift, ...presenters,
        reviewRouter: createReviewRouter({ reviewService, isReviewOwner: key => Object.hasOwn(users, key), logger }) }));
      app.use('/api/v1/lifelog', createLifelogRouter({ aggregator, weightService }));
      app.use(errorHandlerMiddleware());
      return app;
    } });
  const observations = inventory({ mounted: capture.mounted, registrations: catalog.inventory() });
  expect(observations.issues).toEqual([]);
  expect(observations.rows).toHaveLength(72);
  expect(observations.rows.filter(row => row.sourceOwner === lifeOwner)).toHaveLength(66);
  expect(observations.rows.filter(row => row.sourceOwner === lifelogOwner)).toHaveLength(6);
  expect(observations.rows.every(row => row.observed && row.mountedBinding)).toBe(true);
  const manifests = loadContractManifests([lifeOwner, lifelogOwner]);
  const compiled = compileContracts({ catalog, manifests, rows: observations.rows });
  expect(compiled.issues).toEqual([]);
  expect(compiled.operations).toHaveLength(72);
  expect(compiled.permissions.map(p => p.id).sort()).toEqual([...actions].sort());
  expect(compiled.permissions.every(p => p.scope === 'person' && p.sensitive && !p.defaultRoles.length)).toBe(true);
  expect(validateApiDocument(compiled.openApi)).toEqual([]);
  expect(checkSurfaceCoverage({ catalog, mounted: capture.mounted }).ok).toBe(true);
  const send = (method, path, payload, authorized = true) => {
    const call = request(capture.result)[method.toLowerCase()](path);
    if (authorized) call.set('Authorization', 'Bearer fixture');
    return payload === undefined ? call : call.send(payload);
  };
  const validate = (method, template, response, payload) => {
    const op = compiled.openApi.paths[template][method.toLowerCase()];
    expect(op).toBeDefined();
    if (payload !== undefined) expect(validateApiPayload(op.requestBody.content['application/json'].schema, payload, compiled.openApi)).toEqual([]);
    const declared = op.responses[response.status];
    expect(declared).toBeDefined();
    if (method.toLowerCase() === 'head') {
      expect(response.text).toBeUndefined();
      expect(declared.content).toBeUndefined();
    } else {
      const type = response.headers['content-type'].split(';')[0];
      const schema = declared.content[type].schema;
      expect(validateApiPayload(schema, type === 'application/json' ? response.body : response.text, compiled.openApi)).toEqual([]);
    }
  };
  const invoke = async (method, path, template = path, payload, status = 200) => {
    const response = await send(method, path, payload).expect(status);
    validate(method, template, response, status < 400 ? payload : undefined);
    return response;
  };
  const snapshot = () => Object.fromEntries(readdirSync(root, { recursive: true })
    .filter(name => name.endsWith('.yml')).sort().map(name => [name, readFileSync(join(root, name), 'utf8')]));
  const allowGuardianHistory = (action = 'life.history') => grants.push({ id: 'guardian-' + action, action, scope: 'household',
    grantee: { kind: 'person', id: member.personId }, resource: { type: 'person', id: child.personId }, effect: 'allow' });
  return { ...capture, compiled, catalog, state, reads, grants, members, member, child, plans, ceremonyStore, metrics,
    lifePlanOperations, send, invoke, validate, snapshot, allowGuardianHistory, lifeApi };
}
