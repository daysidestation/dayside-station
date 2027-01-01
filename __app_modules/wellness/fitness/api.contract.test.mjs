import express from 'express';
import { observeAccountRefusals, ungranted } from '../../../tests/_lib/api-contract/observeAccountRefusals.mjs';
import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import request from 'supertest';
import { expect, it, onTestFinished } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { ActivitySeats, HouseholdDelegation, PeopleDirectory } from '../../../__capabilities/household-identity/server/public.mjs';
import { ActivityReceipts } from '../../../__capabilities/household-identity/server/adapters/index.mjs';
import { ScreensQueryService } from '../../../__capabilities/screen-host/server/application/ScreensQueryService.mjs';
import { PlaybackBudgetService } from './server/application/PlaybackBudgetService.mjs';
import { RemoteButtonService } from './server/application/RemoteButtonService.mjs';
import { GarageHumanActivityService } from './server/application/services/GarageHumanActivityService.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { createVerifiedDispatch } from '#composition/access/verifiedDispatch.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { verifyRegisteredOwnerContract } from '../../../tests/_lib/api-contract/verifyOwnerContract.mjs';
import { FitnessVoiceMemoService } from './server/application/services/FitnessVoiceMemoService.mjs';
import { createFitnessRouter } from './server/api/fitness.mjs';
import { createFitnessPlaybackBudgetsRouter } from './server/api/fitnessPlaybackBudgets.mjs';
import { createFitnessRemoteButtonsRouter } from './server/api/fitnessRemoteButtons.mjs';
import { createFitnessRewardEpisodesRouter } from './server/api/fitnessRewardEpisodes.mjs';
import { SkylineGliderProgressService } from './server/application/services/SkylineGliderProgressService.mjs';
import { SkylineInvadersProgressService } from './server/application/services/SkylineInvadersProgressService.mjs';
import { RewardEpisodeService } from './server/application/RewardEpisodeService.mjs';
import { SkylineGliderRunService } from './server/application/services/SkylineGliderRunService.mjs';
import { SessionLockService } from './server/application/services/SessionLockService.mjs';
import { BrowseExerciseLibrary } from './server/application/usecases/BrowseExerciseLibrary.mjs';
import { PrintFitnessReceipt } from './server/application/usecases/PrintFitnessReceipt.mjs';
import { FitnessSchoolCourseService } from './server/application/FitnessSchoolCourseService.mjs';
import { expandContractManifest } from '#composition/access/contractManifest.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { FitnessWebhookService } from './server/application/services/FitnessWebhookService.mjs';
import { StravaWebhookAdapter } from './server/adapters/strava/StravaWebhookAdapter.mjs';
import * as contentScope from './portable/contentScope.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

const owner = '__app_modules/wellness/fitness';
const prefix = '/api/v1/fitness';
const logger = { info() {}, warn() {}, error() {} };

it('reconciles every installed Fitness HTTP selector and preserves participant, administrator and provider boundaries', async () => {
  const catalog = new ActionCatalog([{ id: 'fitness.webhook', scope: 'household', surfaces: ['service'], callerKinds: ['service'], proof: ['service'] }]);
  const member = { householdId: 'home', personId: 'p', storageKey: 'player', accountId: 'a', ageClass: 'adult', roles: ['member'], active: true };
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members: [member, ungranted] }) } });
  const grants = ['fitness.participant.read', 'fitness.participant.write', 'fitness.receipt.print.write',
    'fitness.shared.lock.write', 'fitness.shared.lock.read', 'fitness.shared.unlock.write',
    'fitness.shared.memo-review.write', 'fitness.shared.budgets.read', 'fitness.shared.observe.write', 'fitness.unlock.skyline-glider.write',
    'fitness.unlock.skyline-invaders.write', 'fitness.write', 'fitness.read'].map(action => ({
    id: action, action, effect: 'allow', scope: action.startsWith('fitness.shared.') || action.startsWith('fitness.unlock.') || ['fitness.write','fitness.read'].includes(action) ? 'household' : 'self',
    grantee: { kind: 'account', id: 'a' },
  }));
  const integrationGrant = { id: 'provider-fixture', action: 'fitness.webhook', effect: 'allow', scope: 'resource',
    grantee: { kind: 'service', id: 'provider' }, resource: { type: 'integration', id: 'strava' } };
  grants.push(integrationGrant);
  const runtime = { catalog, directory, routes: { enabledFor: () => true, isCurrent: () => true },
    sessionStore: { resolve: () => true }, accessService: new AccessService({
      catalog, memberships: directory, clock: () => 1, audit: () => true,
      policies: { read: () => ({ householdId: 'home', revision: 1, grants }) },
    }) };
  const attempts = new Map();
  const schoolPublications = [];
  let schoolTime = Date.parse('2026-01-01T12:00:00Z');
  const school = new FitnessSchoolCourseService({
    attemptStore: { get: id => structuredClone(attempts.get(id) ?? null),
      put: attempt => attempts.set(attempt.workSessionId, structuredClone(attempt)) },
    clock: () => new Date(schoolTime), logger,
    publications: { accepted: value => schoolPublications.push(value), assessed: value => schoolPublications.push(value) },
  });
  const activity = {
    courseRevision: 'course-1', policyRevision: 'policy-1',
    source: { adapter: 'plex', showId: '44' },
    segments: [{ id: 'main', role: 'main', kind: 'plex-video', sourceId: '101', durationSeconds: 100, required: true }],
    successPolicy: { metric: 'media.completion_ratio', op: 'gte', value: 0.5 },
  };
  await school.prepare({ workSessionId: 'work-1', learnerId: 'player', unitId: 'bike.101', activity, householdId: 'home' });
  await school.prepare({ workSessionId: 'work-2', learnerId: 'other', unitId: 'bike.101', activity, householdId: 'home' });
  const records = new Map();
  const skylineGliderRuns = new SkylineGliderRunService({ datastore: {
    findById: id => records.get(id),
    create: record => { records.set(record.run.id, structuredClone(record)); return 'fixture.yml'; },
  }, logger });
  const progressStorage = () => {
    const records = new Map();
    return { records, find: id => structuredClone(records.get(id) ?? null),
      save: (id, value) => records.set(id, structuredClone(value)) };
  };
  const gliderStore = progressStorage();
  const invadersStore = progressStorage();
  const skylineGliderProgress = new SkylineGliderProgressService({ progressStore: gliderStore,
    runStore: { findAll: () => [] }, logger });
  const skylineInvadersProgress = new SkylineInvadersProgressService({ progressStore: invadersStore,
    runStore: { findAll: () => [] }, logger });
  const skylineGliderCourses = { list: () => [{ id: 'mountain-pass' }] };
  const skylineInvadersLevels = { list: () => [{ id: 'invaders-1-1' }] };
  let rewardDay = null;
  let rewardProgress = { children: {} };
  const rewardTime = Date.parse('2026-01-01T12:00:00Z');
  const verifiedIntents = new Set(['claim-player', 'resume-player']);
  const rewards = new RewardEpisodeService({
    store: {
      recentDays: () => rewardDay ? [structuredClone(rewardDay)] : [],
      loadDay: ({ schoolDay }) => structuredClone(rewardDay ?? { schoolDay, claims: {} }),
      saveDay: ({ value }) => { rewardDay = structuredClone(value); },
      loadProgress: () => structuredClone(rewardProgress),
      saveProgress: ({ value }) => { rewardProgress = structuredClone(value); },
    },
    intents: { consume: ({ intentId, childId }) => childId === 'player' && verifiedIntents.delete(intentId) },
    rewardConfig: () => ({ sets: [{ id: 'movement-reward', label: 'Movement Reward', pick: 'in_order',
      sources: [{ episodes: ['plex:101'] }] }] }),
    gate: () => ({ granted: true, basisState: 'known', schoolDay: '2026-01-01', periodEndsAt: rewardTime + 3600000 }),
    catalog: { getEpisode: () => ({ id: 'plex:101', title: 'After School', thumbnail: null, duration: 1200, seasonIndex: 1, episodeIndex: 1 }) },
    clock: { now: () => rewardTime }, logger,
  });
  const prints = [];
  const printFitnessReceipt = new PrintFitnessReceipt({
    printerRegistry: { resolve: location => location ?? 'default' },
    createReceiptCanvas: async () => ({ canvas: { toBuffer: () => Buffer.from('fixture') }, width: 1, height: 1 }),
    imagePrintGateway: { print: (printer, input) => { prints.push([printer, input.sessionId]); return true; } },
  });
  const sessionLockService = new SessionLockService();
  const providerEvents = [];
  const fitnessWebhookService = new FitnessWebhookService({ householdId: 'home', logger,
    providerWebhookAdapters: { strava: new StravaWebhookAdapter({ verifyToken: 'fixture-challenge', logger }) },
    enrichmentService: { handleEvent: event => providerEvents.push(event) },
  });
  const enrolled = { enabled: true, provider: 'strava', ownerId: 7, subscriptionId: 8 };
  const dispatchVerified = createVerifiedDispatch({ householdId: 'home', catalog, accessService: runtime.accessService,
    runAuthorized: runtime.accessService.runAuthorized.bind(runtime.accessService), enrollment: () => enrolled, now: () => 1 });
  const budgetRecords = new Map();
  const playbackBudgets = new PlaybackBudgetService({
    store: { load: key => structuredClone(budgetRecords.get(JSON.stringify(key)) ?? null),
      save: ({ value, ...key }) => budgetRecords.set(JSON.stringify(key), structuredClone(value)) },
    policyConfig: () => ({ governance: { superusers: [], playback_budgets: [
      { id: 'movement', match: 'governed', when: 'unattended', limit_minutes: 15 },
    ] }, governedLabels: ['Movement'] }),
    contentCatalog: { getItem: () => ({ metadata: { labels: ['Movement'] } }) },
    deviceDirectory: () => ({ tv: {} }), clock: { now: () => 1 },
    calendar: () => ({ localDate: '1970-01-01', nextResetAt: 86400000 }), logger,
  });
  let remoteState = null;
  const remoteButtons = new RemoteButtonService({ repository: { load: () => structuredClone(remoteState),
    save: (_home, value) => { remoteState = structuredClone(value); } }, clock: { now: () => 1 }, logger });
  const exerciseLibrary = { meta: { available: false, builtAt: null, counts: { exercises: 0, muscles: 0, muscleGroups: 0, equipment: 0 } }, getExercise: () => null };
  const browseExerciseLibrary = new BrowseExerciseLibrary({ exerciseLibrary, logger });
  const hardwareCalls = [];
  const garageHumanActivity = new GarageHumanActivityService({ logger, now: () => 1,
    gateway: { callService: (...args) => { hardwareCalls.push(args); return { ok: true }; } },
  });
  let menuLibraries = new Set();
  const fitnessConfigService = { getMenuLibraries: () => menuLibraries, showScopeDenial: () => null, mayWriteSession: () => true };
  const fitnessContentService = { listMenu: async () => ({ kind: 'found', items: [] }) };
  const memoArtifacts = new Map([['vm_mine', { ref: 'vm_mine', householdId: 'home', sessionId: '20260101000000' }],
    ['vm_other', { ref: 'vm_other', householdId: 'other', sessionId: '20260101000000' }]]);
  const memoDecisions = {};
  const voiceMemoOperations = new FitnessVoiceMemoService({ logger, clock: { now: () => 1 },
    artifacts: { get: (_home, ref) => memoArtifacts.get(ref) ?? null, purgeAudio: () => {},
      update: (_home, ref, fields) => memoArtifacts.set(ref, { ...memoArtifacts.get(ref), ...fields }) },
    sessions: { memoDecision: (_session, _home, ref) => memoDecisions[ref] ?? null,
      reviewVoiceMemo: async (_session, _home, { ref }) => { memoDecisions[ref] = { deleted: true }; return { ok: true, activeRef: null }; } },
  });
  const db = new DatabaseSync(':memory:');
  onTestFinished(() => db.close());
  const seats = new ActivitySeats({
    people: new PeopleDirectory({ delegation: new HouseholdDelegation({
      store: { read: () => ({ revision: 1, homes: [{ householdId: 'home', personIds: [] }], shares: [] }) },
    }) }),
    receipts: new ActivityReceipts(db), screens: new ScreensQueryService({ screensRepository: {} }),
    gate: { check: () => ({ effect: 'allow' }) }, clock: () => 1,
  });
  seats.issueRoomSeat = () => null;
  const station = { kind: 'device', id: 'den', householdId: 'home', credentialId: 'station', version: 1,
    grants: ['room.view', 'activity.record'].map(action => ({ action, scope: 'resource', resource: { type: 'app', id: 'fitness' } })) };
  const origin = 'https://station.example';
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express().set('trust proxy', 'loopback');
      app.use(express.json(), (req, _res, next) => {
        req.householdId = 'home';
        if (req.get('Authorization') === 'Bearer account-fixture') {
          req.user = { sub: 'p', hid: 'home' };
          req.authIdentity = { membership: member, householdId: 'home', actor: { kind: 'account', id: 'a' },
            session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }] };
        }
        req.verifyWorkload = async () => req.get('Authorization') === 'Bearer provider-fixture'
          ? { kind: 'service', id: 'provider', householdId: 'home', credentialId: 'provider-key', version: 1,
            grants: [integrationGrant] } : null;
        req.dispatchVerified = dispatchVerified;
        next();
      });
      app.use('/api/v1', roomAccess({ sharedScreen: sharedScreenPolicy, registry: { verifyStation: token => token === 'station-fixture' ? station : null },
        scopedAuth: runtime, installationHousehold: 'home', activitySeats: seats }));
      const router = createFitnessRouter({ defaultHouseholdId: 'home', logger, contentScope, fitnessConfigService, fitnessContentService, voiceMemoOperations, skylineGliderRuns, printFitnessReceipt, skylineGliderProgress,
        skylineGliderCourses, skylineInvadersProgress, skylineInvadersLevels, browseExerciseLibrary,
        sessionLockService, fitnessWebhookService, garageHumanActivity, fitnessSchoolCourseService: school, sessionService: { getSession: id => ({ participants: { [id]: {} } }) } });
      router.use('/playback-budgets', createFitnessPlaybackBudgetsRouter({ service: playbackBudgets, householdId: 'home' }));
      router.use('/remote-buttons', createFitnessRemoteButtonsRouter({ service: remoteButtons, householdId: 'home' }));
      router.use('/reward-episodes', createFitnessRewardEpisodesRouter({ service: rewards, householdId: 'home', logger }));
      app.use(prefix, router);
      return app;
    } });
  const manifest = loadContractManifests([owner])[0];
  // Field examples must stay local to the schema that owns them.
  const document = JSON.stringify(manifest);
  expect(document.match(/Session data saved successfully/g)).toHaveLength(1);
  expect(document).not.toContain('"fixture"');
  const compiled = verifyRegisteredOwnerContract({ catalog, capture, owner, count: 161,
    owned: row => row.sourceOwner === owner && row.surfaceId === 'http.fitness' });
  expect(compiled.permissions).toHaveLength(41);
  expect(compiled.openApi.paths[prefix + '/provider/webhook'].get.parameters.find(p => p.name === 'hub.verify_token').example).toBe('[redacted]');
  expect(compiled.permissions.every(p => p.defaultRoles.length === 0)).toBe(true);
  const app = request(capture.result);
  // Send real subject selectors so missing targets cannot stand in for a
  // policy refusal. Station and provider requests use different proofs below.
  await observeAccountRefusals({ app: capture.result, runtime,
    operations: compiled.operations.filter(row => !['fitness.station-activity.write', 'fitness.provider.read', 'fitness.webhook'].includes(row.action)),
    prepare(call, { action }) {
      const id = ungranted.storageKey;
      if (action === 'fitness.participant.read') call.query({ userId: id });
      if (action === 'fitness.participant.write') call.send({ record: { rider: { user_id: id } }, learnerId: id, riderId: id });
      if (action === 'fitness.shared.race.write') call.send({ record: { race: { id: 'race' }, participants: { [id]: {} } } });
      if (action === 'fitness.shared.save.write') call.send({ sessionData: { sessionId: 'session', participants: { [id]: {} } } });
      if (action === 'fitness.shared.observe.write') call.send({ participantIds: [id] });
    },
  });
  const account = req => req.set('Authorization', 'Bearer account-fixture');
  const exercisePath = prefix + '/exercises/back-squat';
  const missingIndex = await account(app.get(exercisePath)).expect(404, {
    error: 'not found', slug: 'back-squat',
    library: { available: false, builtAt: null, counts: { exercises: 0, muscles: 0, muscleGroups: 0, equipment: 0 }, hint: 'Exercise index not built. Run `npm run exercise:index`.' },
  });
  const exercise404 = compiled.openApi.paths[prefix + '/exercises/{slug}'].get.responses['404'].content?.['application/json'];
  expect(exercise404).toBeDefined();
  expect(exercise404.examples.unbuilt.value).toEqual(missingIndex.body);
  expect(validateApiPayload(exercise404.schema, missingIndex.body, compiled.openApi)).toEqual([]);
  exerciseLibrary.meta = { available: true, builtAt: '2026-01-01T12:00:00.000Z',
    counts: { exercises: 1, muscles: 1, muscleGroups: 1, equipment: 1 } };
  const missingExercise = await account(app.get(exercisePath)).expect(404, {
    error: 'not found', slug: 'back-squat', library: exerciseLibrary.meta,
  });
  expect(exercise404.examples.built.value).toEqual(missingExercise.body);
  expect(validateApiPayload(exercise404.schema, missingExercise.body, compiled.openApi)).toEqual([]);
  expect(validateApiPayload(exercise404.schema, { error: 'not found', slug: 'back-squat' }, compiled.openApi)).not.toEqual([]);
  expect(validateApiPayload(exercise404.schema, { ...missingIndex.body, library: { available: false, builtAt: null, counts: { exercises: 0, muscles: 0, muscleGroups: 0, equipment: 0 } } }, compiled.openApi)).not.toEqual([]);
  await account(app.head(exercisePath)).expect(404);
  expect(compiled.openApi.paths[prefix + '/exercises/{slug}'].head.responses['404'].content).toBeUndefined();
  const menuResponse = status => compiled.openApi.paths[prefix + '/menu/{id}'].get.responses[status].content['application/json'].schema;
  await app.get(prefix + '/menu/77').expect(401);
  const noMenu = await account(app.get(prefix + '/menu/77')).expect(403);
  expect(noMenu.body.code).toBe('menus_disabled');
  expect(validateApiPayload(menuResponse('403'), noMenu.body, compiled.openApi)).toEqual([]);
  menuLibraries = new Set(['14']);
  const listed = await account(app.get(prefix + '/menu/77')).expect(200, { id: '77', items: [] });
  expect(validateApiPayload(menuResponse('200'), listed.body, compiled.openApi)).toEqual([]);
  observeOutcome('fitness.menu.id.get', 'positive', listed);
  const menuHead = await account(app.head(prefix + '/menu/77')).expect(200);
  expect(menuHead.text).toBeUndefined();
  observeOutcome('fitness.menu.id.head', 'positive', menuHead);
  // A review can delete a recording: it needs its own grant and stays inside the household.
  const memoReview = prefix + '/voice_memo/review';
  const memoOperation = compiled.openApi.paths[memoReview].post;
  const discard = { sessionId: '20260101000000', ref: 'vm_mine', action: 'delete' };
  const reviewGrant = grants.findIndex(grant => grant.action === 'fitness.shared.memo-review.write');
  const [savedReviewGrant] = grants.splice(reviewGrant, 1);
  await account(app.post(memoReview)).send(discard).expect(403);
  expect(memoDecisions).toEqual({});
  grants.push(savedReviewGrant);
  // The grant alone is not enough: this is an administrator operation.
  await account(app.post(memoReview)).send(discard).expect(403);
  member.roles = ['admin'];
  await app.post(memoReview).send(discard).expect(401);
  await account(app.post(memoReview)).send({ ...discard, ref: '../vm_mine' }).expect(403);
  await account(app.post(memoReview)).send({ ...discard, ref: 'vm_other' }).expect(404);
  await account(app.post(memoReview)).send({ ...discard, action: 'erase' }).expect(400);
  expect(memoDecisions).toEqual({});
  const reviewed = await account(app.post(memoReview)).send(discard).expect(200, { ok: true, activeRef: null });
  member.roles = ['member'];
  expect(memoArtifacts.get('vm_mine')).toMatchObject({ discarded: true, transcript: null });
  expect(validateApiPayload(memoOperation.requestBody.content['application/json'].schema, discard, compiled.openApi)).toEqual([]);
  expect(validateApiPayload(memoOperation.responses['200'].content['application/json'].schema, reviewed.body, compiled.openApi)).toEqual([]);
  observeOutcome(memoOperation.operationId, 'positive', reviewed);
  const schoolPath = prefix + '/school-attempts/{workSessionId}';
  const schoolUrl = prefix + '/school-attempts/work-1';
  const schoolResponse = (operation, method = 'post') => compiled.openApi.paths[schoolPath + '/' + operation][method].responses['200'].content['application/json'];
  const assertSchool = (operation, response) => {
    const expected = response.body;
    const method = operation === 'plan' ? 'get' : 'post';
    const { schema } = schoolResponse(operation, method);
    const source = expandContractManifest(manifest).declaration.operations.find(row => row.operation === method.toUpperCase() + ' ' + prefix + '/school-attempts/:workSessionId/' + operation);
    const { examples } = source.http.responses['200'].content['application/json'];
    expect(validateApiPayload(schema, expected, compiled.openApi)).toEqual([]);
    expect(examples.sample.value).toEqual(expected);
    observeOutcome(source.operationId, 'positive', response);
  };
  const initial = await account(app.get(schoolUrl + '/plan')).expect(200);
  assertSchool('plan', initial);
  const beforeSchool = structuredClone(attempts);
  await account(app.get(prefix + '/school-attempts/work-2/plan')).expect(404);
  await account(app.post(schoolUrl + '/accept')).send({ learnerId: 'other' }).expect(403);
  expect(attempts).toEqual(beforeSchool);
  expect(schoolPublications).toEqual([]);
  schoolTime += 1000;
  const declined = await account(app.post(schoolUrl + '/decline')).send({ learnerId: 'player' }).expect(200);
  assertSchool('decline', declined);
  schoolTime += 1000;
  const accepted = await account(app.post(schoolUrl + '/accept')).send({ learnerId: 'player' }).expect(200);
  assertSchool('accept', accepted);
  const impossible = { ...accepted.body, status: 'prepared', acceptedAt: null, declinedAt: null };
  expect(validateApiPayload(schoolResponse('accept').schema, impossible, compiled.openApi)).not.toEqual([]);
  schoolTime += 1000;
  const assessed = await account(app.post(schoolUrl + '/assess')).send({
    learnerId: 'player', observations: { media: { completion_ratio: 0.9, elapsed_seconds: 90 } },
  }).expect(200);
  assertSchool('assess', assessed);
  for (const operation of ['accept', 'decline', 'assess']) {
    await account(app.post(schoolUrl + '/' + operation)).send({ learnerId: 'player' }).expect(200, assessed.body);
    expect(validateApiPayload(schoolResponse(operation).schema, assessed.body, compiled.openApi)).toEqual([]);
  }
  expect(schoolPublications).toHaveLength(3);
  const run = { schema: 'skyline-glider-run/v1', run: { id: 'run-1', course_id: 'test-course', status: 'completed',
    duration_s: 1, started_at: '2026-01-01T00:00:00Z', ended_at: '2026-01-01T00:00:01Z' }, rider: { user_id: 'player' }, collectibles: [] };
  const url = prefix + '/skyline-glider/runs';
  const created = await account(app.post(url)).send({ record: run }).expect(201);
  const read = await account(app.get(url + '/run-1')).expect(200);
  expect(read.body.record).toEqual(run);
  observeOutcome('fitness.skyline-glider.runs.runId.get', 'positive', read);
  await account(app.post(url)).send({ record: run }).expect(200);
  await account(app.post(url)).send({ record: { ...run, run: { ...run.run, id: 'foreign' }, rider: { user_id: 'other' } } }).expect(403);
  await app.post(url).send({ record: run }).expect(401);
  expect([...records.values()]).toEqual([run]);
  const print = prefix + '/receipt/player/print';
  const printed = await account(app.get(print)).expect(200);
  const printPath = compiled.openApi.paths[prefix + '/receipt/{sessionId}/print'];
  const locatedPrintPath = compiled.openApi.paths[prefix + '/receipt/{sessionId}/print/{location}'];
  expect(printPath.get.operationId).not.toBe(locatedPrintPath.get.operationId);
  expect(printPath.get['x-dayside-iam'].registeredOperationId).toBe(locatedPrintPath.get.operationId);
  expect(validateApiPayload(printPath.get.responses['200'].content['application/json'].schema, printed.body, compiled.openApi)).toEqual([]);
  observeOutcome(locatedPrintPath.get.operationId, 'positive', printed);
  observeOutcome(locatedPrintPath.head.operationId, 'positive', await account(app.head(print + '/fixture')).expect(200));
  await account(app.get(prefix + '/receipt/other/print')).expect(404);
  await app.head(print).expect(401);
  expect(prints).toEqual([['default', 'player'], ['fixture', 'player']]);
  const lock = prefix + '/session_lock';
  const body = { sessionId: 'player', clientId: 'client' };
  await account(app.post(lock)).send(body).expect(403);
  expect(sessionLockService.check('player')).toBeNull();
  member.roles = ['admin'];
  const acquired = await account(app.post(lock)).send(body).expect(200, { granted: true, leader: 'client' });
  const lockOp = compiled.openApi.paths[lock].post;
  expect(validateApiPayload(lockOp.requestBody.content['application/json'].schema, body, compiled.openApi)).toEqual([]);
  expect(validateApiPayload(lockOp.responses['200'].content['application/json'].schema, acquired.body, compiled.openApi)).toEqual([]);
  observeOutcome(lockOp.operationId, 'positive', acquired);
  await account(app.delete(lock)).send({ ...body, clientId: 'foreign' }).expect(200, { released: false });
  await app.delete(lock).send(body).expect(401);
  expect(sessionLockService.check('player').leader).toBe('client');
  observeOutcome('fitness.session_lock.delete', 'positive', await account(app.delete(lock)).send(body).expect(200, { released: true }));
  for (const [game, store, selector, target] of [
    ['skyline-glider', gliderStore, 'actId', 'mountain-pass'],
    ['skyline-invaders', invadersStore, 'levelId', 'invaders-1-1'],
  ]) {
    const path = prefix + '/' + game + '/progress/player/unlock';
    member.roles = ['member'];
    await account(app.post(path)).send({ [selector]: target }).expect(403);
    expect(store.records.size).toBe(0);
    member.roles = ['admin'];
    const unlocked = await account(app.post(path)).send({ [selector]: target, unlockedBy: 'player' }).expect(200);
    const schema = compiled.openApi.paths[prefix + '/' + game + '/progress/{riderId}/unlock'].post.responses['200'].content['application/json'].schema;
    expect(unlocked.body.progress.unlocked).toEqual([target]);
    observeOutcome('fitness.' + game + '.progress.riderId.unlock.post', 'positive', unlocked);
    expect(validateApiPayload(schema, unlocked.body, compiled.openApi)).toEqual([]);
    expect(validateApiPayload(schema, { progress: { ...unlocked.body.progress, unlocked: [] } }, compiled.openApi)).not.toEqual([]);
    const stored = structuredClone(store.records);
    await account(app.post(path)).send({ [selector]: 'missing' }).expect(404);
    expect(store.records).toEqual(stored);
  }
  const controlsPath = prefix + '/skyline-invaders/progress/player/controls';
  const controls = await account(app.post(controlsPath)).send({ gesture: 'twist' }).expect(200);
  const controlSchema = compiled.openApi.paths[prefix + '/skyline-invaders/progress/{riderId}/controls'].post.responses['200'].content['application/json'].schema;
  expect(validateApiPayload(controlSchema, controls.body, compiled.openApi)).toEqual([]);
  observeOutcome('fitness.skyline-invaders.progress.riderId.controls.post', 'positive', controls);
  expect(validateApiPayload(controlSchema, { controls: { gesture: 'fixture' } }, compiled.openApi)).not.toEqual([]);
  const controlsAfter = structuredClone(invadersStore.records);
  await account(app.post(controlsPath)).send({ gesture: 'unknown' }).expect(400);
  expect(invadersStore.records).toEqual(controlsAfter);
  const rewardUrl = prefix + '/reward-episodes/player';
  const claimRequest = { intentId: 'claim-player', setId: 'movement-reward', episodeId: 'plex:101' };
  await app.post(rewardUrl + '/claim').send(claimRequest).expect(401);
  expect(rewardDay).toBeNull();
  const claimed = await account(app.post(rewardUrl + '/claim')).send(claimRequest).expect(200);
  const claimSchema = compiled.openApi.paths[prefix + '/reward-episodes/{childId}/claim'].post.responses['200'].content['application/json'];
  expect(claimed.body).toEqual(claimSchema.examples.sample.value);
  expect(validateApiPayload(claimSchema.schema, claimed.body, compiled.openApi)).toEqual([]);
  expect(validateApiPayload(claimSchema.schema, { claim: { ...claimed.body.claim, completedAt: rewardTime } }, compiled.openApi)).not.toEqual([]);
  const resumed = await account(app.post(rewardUrl + '/resume')).send({ intentId: 'resume-player' }).expect(200);
  expect(resumed.body).toEqual(claimed.body);
  observeOutcome('fitness.reward-episodes.childId.claim.post', 'positive', claimed);
  observeOutcome('fitness.reward-episodes.childId.resume.post', 'positive', resumed);
  const rewardSnapshot = structuredClone(rewardDay);
  await account(app.post(rewardUrl + '/claim')).send(claimRequest).expect(403);
  expect(rewardDay).toEqual(rewardSnapshot);
  const budgetUrl = prefix + '/playback-budgets';
  const observation = { deviceId: 'tv', streamId: 'fixture', sequence: 1, participantIds: ['player'], contentId: 'video', requestGrant: true };
  member.roles = ['member'];
  await account(app.post(budgetUrl + '/observe')).send(observation).expect(403);
  expect(budgetRecords.size).toBe(0);
  member.roles = ['admin'];
  await account(app.post(budgetUrl + '/observe')).send({ ...observation, participantIds: ['other'] }).expect(403);
  expect(budgetRecords.size).toBe(0);
  const budget = await account(app.post(budgetUrl + '/observe')).send(observation).expect(200);
  expect(budget.body.policies[0].grant.ms).toBe(5000);
  const saved = structuredClone(budgetRecords);
  await account(app.post(budgetUrl + '/observe')).send(observation).expect(200, budget.body);
  await account(app.post(budgetUrl + '/observe')).send({ ...observation, sequence: 2, householdId: 'other' }).expect(403);
  expect(budgetRecords).toEqual(saved);
  const status = await account(app.get(budgetUrl).query({ deviceId: 'tv' })).expect(200);
  expect(status.body.policies[0].spentMs).toBe(5000);
  const budgetOp = compiled.openApi.paths[budgetUrl + '/observe'].post;
  expect(validateApiPayload(budgetOp.requestBody.content['application/json'].schema, observation, compiled.openApi)).toEqual([]);
  expect(validateApiPayload(budgetOp.responses['200'].content['application/json'].schema, budget.body, compiled.openApi)).toEqual([]);
  observeOutcome(budgetOp.operationId, 'positive', budget);
  observeOutcome('fitness.playback-budgets.get', 'positive', status);
  const remote = prefix + '/remote-buttons/AA:BB:CC:00:00:01';
  const mapping = { buttons: { MediaPlayPause: 'up' }, label: 'Example remote' };
  await app.put(remote).send(mapping).expect(401);
  expect(remoteState).toBeNull();
  const mapped = await account(app.put(remote)).send(mapping).expect(200);
  const oldRemote = structuredClone(remoteState);
  await account(app.put(remote)).send({ positions: { diagonal: 'up' } }).expect(400);
  await account(app.put(remote)).send({ ...mapping, household: 'other' }).expect(403);
  expect(remoteState).toEqual(oldRemote);
  const remoteOp = compiled.openApi.paths[prefix + '/remote-buttons/{address}'].put;
  expect(validateApiPayload(remoteOp.requestBody.content['application/json'].schema, mapping, compiled.openApi)).toEqual([]);
  expect(validateApiPayload(remoteOp.responses['200'].content['application/json'].schema, mapped.body, compiled.openApi)).toEqual([]);
  observeOutcome(remoteOp.operationId, 'positive', mapped);
  const hardware = prefix + '/garage-human-activity';
  const report = { deviceId: 'garage-tv', emulationOpen: true, hrSessionActive: false };
  await app.post(hardware).send(report).expect(401);
  expect(hardwareCalls).toEqual([]);
  observeOutcome('fitness.garage-human-activity.post', 'positive',
    await account(app.post(hardware)).send(report).expect(200, { ok: true, active: true }));
  await account(app.post(hardware)).send({ ...report, emulationOpen: false, householdId: 'other' }).expect(403);
  expect(hardwareCalls).toHaveLength(1);
  const seatId = seats.issue({ hostId: 'home', stationId: 'den', activityId: 'fitness', eventId: 'event', expiresAt: 100 });
  const record = () => app.post(prefix + '/activity').set({ Host: 'station.example', Origin: origin,
    'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=station-fixture' }).send({ seatId, eventId: 'event' });
  const actionGrant = station.grants.pop();
  observeOutcome('fitness.activity.post', 'denied', await record().expect(403));
  expect(db.prepare('SELECT * FROM activity_group').all()).toHaveLength(0);
  station.grants.push(actionGrant);
  observeOutcome('fitness.activity.post', 'invalid-context', await record().unset('Origin').expect(403));
  expect(db.prepare('SELECT * FROM activity_group').all()).toHaveLength(0);
  const receipt = await record().expect(200);
  await record().expect(200, receipt.body);
  expect(db.prepare('SELECT * FROM activity_group').all()).toHaveLength(1);
  station.grants.pop();
  await record().expect(403);
  expect(db.prepare('SELECT * FROM activity_group').all()).toHaveLength(1);
  expect(validateApiPayload(compiled.openApi.paths[prefix + '/activity'].post.responses['200'].content['application/json'].schema, receipt.body, compiled.openApi)).toEqual([]);
  observeOutcome('fitness.activity.post', 'positive', receipt);
  const webhook = prefix + '/provider/webhook';
  const challenge = { 'hub.mode': 'subscribe', 'hub.challenge': 'echo' };
  for (const method of ['get', 'head']) {
    const id = 'fitness.provider.webhook.' + method;
    observeOutcome(id, 'invalid-context', await app[method](webhook).query(challenge).expect(403));
    const response = await app[method](webhook).query({ ...challenge, 'hub.verify_token': 'fixture-challenge' }).expect(200);
    if (method === 'get') expect(response.body).toEqual({ 'hub.challenge': 'echo' });
    else expect(response.text).toBeUndefined();
    observeOutcome(id, 'positive', response);
  }
  const event = { object_type: 'activity', object_id: 1, aspect_type: 'create', owner_id: 7, subscription_id: 8, event_time: 1 };
  observeOutcome('fitness.provider.webhook.post', 'invalid-context', await app.post(webhook).send(event).expect(403));
  await app.post(webhook).set('Authorization', 'Bearer provider-fixture').send({ ...event, owner_id: 9 }).expect(403);
  expect(providerEvents).toEqual([]);
  observeOutcome('fitness.provider.webhook.post', 'positive',
    await app.post(webhook).set('Authorization', 'Bearer provider-fixture').send(event).expect(200, { ok: true }));
  await app.post(webhook).set('Authorization', 'Bearer provider-fixture').send(event).expect(200, { ok: true });
  enrolled.enabled = false;
  observeOutcome('fitness.provider.webhook.post', 'denied',
    await app.post(webhook).set('Authorization', 'Bearer provider-fixture').send(event).expect(403));
  expect(providerEvents).toHaveLength(1);
  for (const [path, method, payload] of [
    ['/save_session', 'post', { sessionData: { sessionId: '20260101000000', participants: { player: {} }, startTime: 1, endTime: 2 } }],
    ['/save_screenshot', 'post', { sessionId: '20260101000000', imageBase64: 'aGVsbG8=' }],
    ['/sessions/merge', 'post', { sourceSessionId: '20260101000000', targetSessionId: '20260101001000' }],
    ['/session_lock', 'delete', body],
  ]) {
    const schema = compiled.openApi.paths[prefix + path][method].requestBody.content['application/json'].schema;
    expect(validateApiPayload(schema, payload, compiled.openApi)).toEqual([]);
  }
  for (const [path, response] of [
    ['/sessions/{sessionId}', { session: { sessionId: '20260101000000', version: 3, participants: { player: {} } } }],
    ['/save_session', { message: 'Session data saved successfully', sessionId: '20260101000000',
      warnings: ['ended_event_not_delivered'],
      sessionData: { sessionId: '20260101000000', version: 3, participants: { player: {} } } }],
  ]) {
    const schema = compiled.openApi.paths[prefix + path][path === '/save_session' ? 'post' : 'get'].responses['200'].content['application/json'].schema;
    expect(validateApiPayload(schema, response, compiled.openApi)).toEqual([]);
  }
  const operation = compiled.openApi.paths[url].post;
  expect(validateApiPayload(operation.requestBody.content['application/json'].schema, { record: run }, compiled.openApi)).toEqual([]);
  expect(validateApiPayload(operation.responses['201'].content['application/json'].schema, created.body, compiled.openApi)).toEqual([]);
  observeOutcome(operation.operationId, 'positive', created);
}, 60_000);

it('shows a request example, valid against its own schema, for every Fitness body', () => {
  const [manifest] = loadContractManifests([owner]);
  const missing = [];
  for (const { operation, http } of expandContractManifest(manifest).declaration.operations) {
    for (const [type, body] of Object.entries(http?.requestBody?.content ?? {})) {
      const values = [...('example' in body ? [body.example] : []), ...Object.values(body.examples ?? {}).map(({ value }) => value)];
      if (type === 'application/json' && values.length === 0) missing.push(operation);
      for (const value of values) if (type === 'application/json') expect(validateApiPayload(body.schema, value, {}), operation).toEqual([]);
    }
  }
  expect(missing).toEqual([]);
});
