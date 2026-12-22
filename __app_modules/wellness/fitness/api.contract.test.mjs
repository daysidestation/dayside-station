import express from 'express';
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
import { createFitnessRouter } from './server/api/fitness.mjs';
import { createFitnessPlaybackBudgetsRouter } from './server/api/fitnessPlaybackBudgets.mjs';
import { createFitnessRemoteButtonsRouter } from './server/api/fitnessRemoteButtons.mjs';
import { createFitnessRewardEpisodesRouter } from './server/api/fitnessRewardEpisodes.mjs';
import { SkylineGliderRunService } from './server/application/services/SkylineGliderRunService.mjs';
import { SessionLockService } from './server/application/services/SessionLockService.mjs';
import { PrintFitnessReceipt } from './server/application/usecases/PrintFitnessReceipt.mjs';
import { FitnessWebhookService } from './server/application/services/FitnessWebhookService.mjs';
import { StravaWebhookAdapter } from './server/adapters/strava/StravaWebhookAdapter.mjs';

const owner = '__app_modules/wellness/fitness';
const prefix = '/api/v1/fitness';
const logger = { info() {}, warn() {}, error() {} };

it('reconciles every installed Fitness HTTP selector and preserves participant, administrator and provider boundaries', async () => {
  const catalog = new ActionCatalog([{ id: 'fitness.webhook', scope: 'household', surfaces: ['service'], callerKinds: ['device', 'service'], proof: ['device', 'service'] }]);
  const member = { householdId: 'home', personId: 'p', storageKey: 'player', accountId: 'a', ageClass: 'adult', roles: ['member'], active: true };
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members: [member] }) } });
  const grants = ['fitness.participant.read', 'fitness.participant.write', 'fitness.receipt.print.write',
    'fitness.shared.lock.write', 'fitness.shared.lock.read', 'fitness.shared.unlock.write',
    'fitness.shared.budgets.read', 'fitness.shared.observe.write', 'fitness.write', 'fitness.read'].map(action => ({
    id: action, action, effect: 'allow', scope: action.startsWith('fitness.shared.') || ['fitness.write','fitness.read'].includes(action) ? 'household' : 'self',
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
  const records = new Map();
  const skylineGliderRuns = new SkylineGliderRunService({ datastore: {
    findById: id => records.get(id),
    create: record => { records.set(record.run.id, structuredClone(record)); return 'fixture.yml'; },
  }, logger });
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
  const hardwareCalls = [];
  const garageHumanActivity = new GarageHumanActivityService({ logger, now: () => 1,
    gateway: { callService: (...args) => { hardwareCalls.push(args); return { ok: true }; } },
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
      app.use('/api/v1', roomAccess({ registry: { verifyStation: token => token === 'station-fixture' ? station : null },
        stationOrigin: origin, scopedAuth: runtime, installationHousehold: 'home', activitySeats: seats }));
      const router = createFitnessRouter({ defaultHouseholdId: 'home', logger, skylineGliderRuns, printFitnessReceipt,
        sessionLockService, fitnessWebhookService, garageHumanActivity, sessionService: { getSession: id => ({ participants: { [id]: {} } }) } });
      router.use('/playback-budgets', createFitnessPlaybackBudgetsRouter({ service: playbackBudgets, householdId: 'home' }));
      router.use('/remote-buttons', createFitnessRemoteButtonsRouter({ service: remoteButtons, householdId: 'home' }));
      router.use('/reward-episodes', createFitnessRewardEpisodesRouter({ service: {}, householdId: 'home', logger }));
      app.use(prefix, router);
      return app;
    } });
  const compiled = verifyRegisteredOwnerContract({ catalog, capture, owner, count: 158,
    owned: row => row.sourceOwner === owner && row.surfaceId === 'http.fitness' });
  expect(compiled.permissions).toHaveLength(40);
  expect(compiled.openApi.paths[prefix + '/provider/webhook'].get.parameters.find(p => p.name === 'hub.verify_token').example).toBe('[redacted]');
  expect(compiled.permissions.every(p => p.defaultRoles.length === 0)).toBe(true);
  const app = request(capture.result);
  const account = req => req.set('Authorization', 'Bearer account-fixture');
  const run = { schema: 'skyline-glider-run/v1', run: { id: 'run-1', course_id: 'test-course', status: 'completed',
    duration_s: 1, started_at: '2026-01-01T00:00:00Z', ended_at: '2026-01-01T00:00:01Z' }, rider: { user_id: 'player' }, collectibles: [] };
  const url = prefix + '/skyline-glider/runs';
  const created = await account(app.post(url)).send({ record: run }).expect(201);
  const read = await account(app.get(url + '/run-1')).expect(200);
  expect(read.body.record).toEqual(run);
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
  expect(validateApiPayload(compiled.openApi, printPath.get.responses['200'].content['application/json'].schema, printed.body)).toEqual([]);
  await account(app.head(print + '/fixture')).expect(200);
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
  expect(validateApiPayload(compiled.openApi, lockOp.requestBody.content['application/json'].schema, body)).toEqual([]);
  expect(validateApiPayload(compiled.openApi, lockOp.responses['200'].content['application/json'].schema, acquired.body)).toEqual([]);
  await account(app.delete(lock)).send({ ...body, clientId: 'foreign' }).expect(200, { released: false });
  await app.delete(lock).send(body).expect(401);
  expect(sessionLockService.check('player').leader).toBe('client');
  await account(app.delete(lock)).send(body).expect(200, { released: true });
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
  expect(validateApiPayload(compiled.openApi, budgetOp.requestBody.content['application/json'].schema, observation)).toEqual([]);
  expect(validateApiPayload(compiled.openApi, budgetOp.responses['200'].content['application/json'].schema, budget.body)).toEqual([]);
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
  expect(validateApiPayload(compiled.openApi, remoteOp.requestBody.content['application/json'].schema, mapping)).toEqual([]);
  expect(validateApiPayload(compiled.openApi, remoteOp.responses['200'].content['application/json'].schema, mapped.body)).toEqual([]);
  const hardware = prefix + '/garage-human-activity';
  const report = { deviceId: 'garage-tv', emulationOpen: true, hrSessionActive: false };
  await app.post(hardware).send(report).expect(401);
  expect(hardwareCalls).toEqual([]);
  await account(app.post(hardware)).send(report).expect(200, { ok: true, active: true });
  await account(app.post(hardware)).send({ ...report, emulationOpen: false, householdId: 'other' }).expect(403);
  expect(hardwareCalls).toHaveLength(1);
  const seatId = seats.issue({ hostId: 'home', stationId: 'den', activityId: 'fitness', eventId: 'event', expiresAt: 100 });
  const record = () => app.post(prefix + '/activity').set({ Host: 'station.example', Origin: origin,
    'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=station-fixture' }).send({ seatId, eventId: 'event' });
  const actionGrant = station.grants.pop();
  await record().expect(403);
  expect(db.prepare('SELECT * FROM activity_group').all()).toHaveLength(0);
  station.grants.push(actionGrant);
  await record().unset('Origin').expect(403);
  expect(db.prepare('SELECT * FROM activity_group').all()).toHaveLength(0);
  const receipt = await record().expect(200);
  await record().expect(200, receipt.body);
  expect(db.prepare('SELECT * FROM activity_group').all()).toHaveLength(1);
  station.grants.pop();
  await record().expect(403);
  expect(db.prepare('SELECT * FROM activity_group').all()).toHaveLength(1);
  expect(validateApiPayload(compiled.openApi, compiled.openApi.paths[prefix + '/activity'].post.responses['200'].content['application/json'].schema, receipt.body)).toEqual([]);
  const webhook = prefix + '/provider/webhook';
  const challenge = { 'hub.mode': 'subscribe', 'hub.challenge': 'echo' };
  await app.get(webhook).query(challenge).expect(403);
  await app.get(webhook).query({ ...challenge, 'hub.verify_token': 'fixture-challenge' }).expect(200, { 'hub.challenge': 'echo' });
  await app.head(webhook).query({ ...challenge, 'hub.verify_token': 'fixture-challenge' }).expect(200);
  const event = { object_type: 'activity', object_id: 1, aspect_type: 'create', owner_id: 7, subscription_id: 8, event_time: 1 };
  await app.post(webhook).send(event).expect(403);
  await app.post(webhook).set('Authorization', 'Bearer provider-fixture').send({ ...event, owner_id: 9 }).expect(403);
  expect(providerEvents).toEqual([]);
  await app.post(webhook).set('Authorization', 'Bearer provider-fixture').send(event).expect(200, { ok: true });
  await app.post(webhook).set('Authorization', 'Bearer provider-fixture').send(event).expect(200, { ok: true });
  enrolled.enabled = false;
  await app.post(webhook).set('Authorization', 'Bearer provider-fixture').send(event).expect(403);
  expect(providerEvents).toHaveLength(1);
  for (const [path, method, payload] of [
    ['/save_session', 'post', { sessionData: { sessionId: '20260101000000', participants: { player: {} }, startTime: 1, endTime: 2 } }],
    ['/save_screenshot', 'post', { sessionId: '20260101000000', imageBase64: 'aGVsbG8=' }],
    ['/sessions/merge', 'post', { sourceSessionId: '20260101000000', targetSessionId: '20260101001000' }],
    ['/session_lock', 'delete', body],
  ]) {
    const schema = compiled.openApi.paths[prefix + path][method].requestBody.content['application/json'].schema;
    expect(validateApiPayload(compiled.openApi, schema, payload)).toEqual([]);
  }
  for (const [path, response] of [
    ['/sessions/{sessionId}', { session: { sessionId: '20260101000000', version: 3, participants: { player: {} } } }],
    ['/save_session', { message: 'Session data saved successfully', filename: 'fixture.yml',
      sessionData: { sessionId: '20260101000000', version: 3, participants: { player: {} } } }],
  ]) {
    const schema = compiled.openApi.paths[prefix + path][path === '/save_session' ? 'post' : 'get'].responses['200'].content['application/json'].schema;
    expect(validateApiPayload(compiled.openApi, schema, response)).toEqual([]);
  }
  const operation = compiled.openApi.paths[url].post;
  expect(validateApiPayload(compiled.openApi, operation.requestBody.content['application/json'].schema, { record: run })).toEqual([]);
  expect(validateApiPayload(compiled.openApi, operation.responses['201'].content['application/json'].schema, created.body)).toEqual([]);
});
