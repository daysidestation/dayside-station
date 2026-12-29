// @vitest-environment node
import { expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { ActivitySeats, HouseholdDelegation, PeopleDirectory } from '../../../../__capabilities/household-identity/server/public.mjs';
import { ActivityReceipts } from '../../../../__capabilities/household-identity/server/adapters/index.mjs';
import { ScreensQueryService } from '../../../../__capabilities/screen-host/server/application/ScreensQueryService.mjs';
import { GateExceptions } from '../../../../__capabilities/state-gates/server/application/GateExceptions.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { createPianoRouter } from '../../../../__app_modules/learning/piano/server/api/piano.mjs';
import { createSchoolRouter } from '../../../../__app_modules/learning/school/server/api/school.mjs';
import { createFitnessRouter } from '../../../../__app_modules/wellness/fitness/server/api/fitness.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

it('Keep shared activities and personal credit separate', async () => {
  const state = { revision: 1, homes: [{ householdId: 'host', personIds: [] },
    { householdId: 'home', personIds: ['visitor'] }], shares: [{
      personId: 'visitor', homeId: 'home', hostId: 'host', memberRevision: 1,
      action: 'use', resource: 'fitness', expiresAt: 20,
    }] };
  const delegation = new HouseholdDelegation({ store: { read: () => state },
    directory: { member: () => ({ householdId: 'home', ageClass: 'child', active: true, revision: 1 }) } });
  const db = new DatabaseSync(':memory:');
  const receipts = new ActivityReceipts(db);
  let closed = [];
  const gate = new GateExceptions({ now: () => 10, logger: {}, authorizeIssuer: () => null })
    .evaluator(({ participantId, hostId, homeId }) => ({
      dependentId: participantId ?? 'guest', hostId,
      closedGates: [homeId, hostId].filter(id => closed.includes(id))
        .map(gateHouseholdId => ({ gateHouseholdId, gateId: 'hours' })),
    }));
  const activitySeats = new ActivitySeats({ people: new PeopleDirectory({ delegation }),
    receipts, gate, clock: () => 10, screens: new ScreensQueryService({ screensRepository: {} }) });
  const station = { kind: 'device', id: 'den', householdId: 'host', grants: [] };
  const app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json(), (req, res, next) => { req.householdId = 'host'; next(); });
  const origin = 'https://station.example';
  app.use(roomAccess({ sharedScreen: sharedScreenPolicy, registry: { verifyStation: () => station },     installationHousehold: 'host', scopedAuth: { routes: { enabledFor: () => true } }, activitySeats }));
  app.use('/fitness', createFitnessRouter({}));
  app.use('/school', createSchoolRouter({}));
  app.use('/piano', createPianoRouter({ pianoContainer: {}, producerRecords: {}, idFactory: vi.fn() }));
  const grant = id => station.grants = ['room.view','activity.record'].map(action =>
    ({ action, scope: 'resource', resource: { type: 'app', id } }));
  const issue = (activityId, participantId, proof = 'card') => activitySeats.issue({
    hostId: 'host', stationId: 'den', activityId, participantId, proof, heartRate: 110, rewardEligible: true, expiresAt: 18,
  });
  const post = (id, seatId, eventId = 'one', extra = {}) => request(app).post('/' + id + '/activity')
    .set({ Host: 'station.example', Origin: origin, 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=test' })
    .send({ seatId, eventId, ...extra });
  const seat = issue('fitness', 'visitor');
  await post('fitness', seat).expect(403);
  grant('fitness');
  station.grants.pop();
  await post('fitness', seat).expect(403);
  grant('school');
  await post('school', seat).expect(403);
  grant('fitness');
  await post('fitness', seat).unset('Origin').expect(403);
  await post('fitness', seat, 'one', { participantId: 'other' }).expect(403);
  for (const id of ['home', 'host']) {
    closed = [id];
    await post('fitness', seat).expect(403);
  }
  closed = [];
  const rows = table => db.prepare('SELECT * FROM ' + table).all();
  expect(rows('activity_group')).toHaveLength(0);
  // SD05.6: a failure between the linked receipts leaves neither behind.
  const prepare = db.prepare.bind(db);
  const interrupted = vi.spyOn(db, 'prepare').mockImplementation((sql) => {
    if (sql.includes('INTO activity_personal')) throw Error('interrupted');
    return prepare(sql);
  });
  await post('fitness', seat).expect(503);
  interrupted.mockRestore();
  expect(rows('activity_group')).toHaveLength(0);
  expect(rows('activity_personal')).toHaveLength(0);
  const result = await post('fitness', seat).expect(200);
  await post('fitness', seat).expect(200, result.body);
  expect(result.body.heartRate).toBe(110);
  expect(result.body.personalReceipt).toBeUndefined();
  expect(rows('activity_personal')).toMatchObject([{ personId: 'visitor', reward: 0, link: result.body.groupReceipt }]);
  expect(JSON.stringify(rows('activity_group'))).not.toContain('visitor');
  await post('fitness', seat, 'another').expect(403);
  const verified = issue('fitness', 'visitor', 'verified');
  await post('fitness', verified, 'two').expect(200);
  expect(rows('activity_personal')[1].reward).toBe(1);
  const unused = issue('fitness', 'visitor');
  const shares = state.shares;
  state.shares = [];
  state.revision++;
  await post('fitness', seat).expect(403);
  state.shares = shares;
  state.revision++;
  await post('fitness', unused, 'three').expect(403);
  for (const id of ['fitness', 'school', 'piano']) {
    grant(id);
    await post(id, issue(id, null), 'guest').expect(200);
  }
  expect([state.homes[0].personIds.length, rows('activity_group').length, rows('activity_personal').length]).toEqual([0,5,2]);
  db.close();
});

it('issues guest and signed reader seats through installed room composition', async ({ onTestFinished }) => {
  const { createRoomActivities } = await import('#composition/access/roomActivities.mjs');
  const { generateKeyPairSync, sign } = await import('node:crypto');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const state = { revision: 1, homes: [{ householdId: 'host', personIds: [] },
    { householdId: 'home', personIds: ['visitor'] }], shares: [{
      personId: 'visitor', homeId: 'home', hostId: 'host', memberRevision: 1,
      action: 'use', resource: 'fitness', expiresAt: 20000,
    }] };
  const delegation = new HouseholdDelegation({ store: { read: () => state },
    directory: { member: () => ({ householdId: 'home', active: true, revision: 1 }) } });
  const db = new DatabaseSync(':memory:');
  const gates = vi.fn(async () => ({ effect: 'allow' }));
  const activitySeats = createRoomActivities({ db, clock: () => 100,
    runtime: { delegation, accessService: { domains: { 'state-gates': { check: gates } } } },
    dataService: { household: { readStrictEntry: (name, id) => ({ value: {
      fitness: { gates: [{ gateId: 'hours', subjectKind: 'person' }], rewards: id === 'home' },
      piano: { gates: [] }, school: { gates: [] },
      readerKey: id === 'home' ? publicKey.export({ format: 'pem', type: 'spki' }) : null,
    } }) } },
  });
  const root = mkdtempSync(join(tmpdir(), 'room-seat-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  let now = 100;
  const householdId = 'host';
  const registry = new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({ householdIds: () => [householdId],
      dataService: { household: { resolvePath: key => join(root, key) } } }),
    secrets: new NodeServiceCredentialSecrets(),
    runManagementAuthorized: (_, effect) => effect(), now: () => now,
  });
  const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const stationCookie = async (stationId, apps) => {
    const { credential: claim } = await registry.issue({
      ctx: { householdId }, householdId, credentialId: stationId, id: stationId, kind: 'device', usages: ['station'],
      grants: apps.map(([action, id]) => ({ id: action + '.' + id, action, scope: 'resource',
        grantee: { kind: 'device', id: stationId }, resource: { type: 'app', id } })),
    });
    await registry.redeemStation({ householdId, claim,
      publicKey: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') });
    const { challenge } = await registry.stationChallenge({ householdId, credentialId: stationId });
    const { credential } = await registry.stationSession({ householdId, challenge,
      signature: sign('sha256', Buffer.from(challenge), keys.privateKey).toString('base64') });
    return '__Host-dayside_station=' + credential;
  };
  const good = await stationCookie('den', ['fitness', 'school', 'piano'].flatMap(id =>
    ['room.view', 'activity.record'].map(action => [action, id])));
  const partial = await stationCookie('partial', [['room.view', 'fitness'], ['activity.record', 'piano']]);
  const origin = 'https://station.example';
  const catalog = new ActionCatalog();
  const issue = vi.spyOn(activitySeats, 'issueRoomSeat');
  const { result: app, mounted } = await captureExpressAssembly({ Router: express.Router, catalog, assemble() {
    const app = express().set('trust proxy', 'loopback');
    app.use(express.json(), (req, res, next) => {
      req.householdId = req.get('test-household') ?? householdId;
      if (req.get('test-account')) req.authIdentity = { actor: { kind: 'account', id: 'adult' } };
      next();
    });
    app.use('/api/v1', roomAccess({ sharedScreen: sharedScreenPolicy, registry,       installationHousehold: householdId, scopedAuth: { catalog, routes: { enabledFor: req => !req.get('test-disabled') } },
      activitySeats }));
    app.use('/api/v1/fitness', createFitnessRouter({}));
    app.use('/api/v1/school', createSchoolRouter({}));
    app.use('/api/v1/piano', createPianoRouter({ pianoContainer: {}, producerRecords: {}, idFactory: vi.fn() }));
    return app;
  } });
  expect(mounted.filter(row => row.operation.endsWith('/activity/seat'))).toEqual(['piano', 'fitness', 'school'].map(id =>
    expect.objectContaining({ surfaceId: 'http.household-identity', operation: 'POST /api/v1/' + id + '/activity/seat' })));
  const post = (path, body) => request(app).post('/api/v1/' + path)
    .set({ Host: 'station.example', Origin: origin, 'X-Forwarded-Proto': 'https', Cookie: good }).send(body);
  for (const id of ['fitness', 'piano']) await post(id + '/activity/seat', {}).set('Cookie', partial).expect(403);
  // Only a paired screen with nobody signed in is served a seat. For anyone else there is no such page.
  await post('fitness/activity/seat', {}).unset('Cookie').expect(404);
  await post('fitness/activity/seat', {}).set('test-household', 'home').expect(401);
  await post('fitness/activity/seat', {}).set('test-account', 'yes').expect(404);
  await post('fitness/activity/seat', {}).set('test-disabled', 'yes').expect(404);
  expect(issue).not.toHaveBeenCalled();
  for (const id of ['school', 'piano']) {
    const { body } = await post(id + '/activity/seat', {}).expect(200);
    await post(id + '/activity', { seatId: body.seatId, eventId: 'guest' }).expect(200);
  }
  await post('fitness/activity/seat', { participantId: 'visitor', rewardEligible: true }).expect(403);
  for (const proof of ['verified', 'card']) {
    const payload = JSON.stringify({ purpose: 'dayside.activity', revision: 1, hostId: 'host', stationId: 'den',
      activityId: 'fitness', participantId: 'visitor', proof, eventId: proof, heartRate: 120, expiresAt: 1000 });
    const signature = sign(null, Buffer.from(payload), privateKey).toString('base64url');
    await post('fitness/activity/seat', { payload: payload.replace('120','121'), signature }).expect(403);
    const { body } = await post('fitness/activity/seat', { payload, signature }).expect(200);
    await post('fitness/activity', { seatId: body.seatId, eventId: 'other' }).expect(403);
    await post('fitness/activity', { seatId: body.seatId, eventId: proof }).expect(200);
  }
  expect(gates.mock.calls[0][0].ctx.gateContext.requirements.map(row => row.gateHouseholdId)).toEqual(['host','home']);
  expect(db.prepare('SELECT reward, bpm FROM activity_personal').all()).toEqual([{ reward: 1, bpm: 120 }, { reward: 0, bpm: 120 }]);
  const calls = issue.mock.calls.length;
  await registry.revoke({ ctx: { householdId }, householdId, credentialId: 'den', expectedVersion: 2 });
  await post('fitness/activity/seat', {}).expect(401);
  now += 300_000;
  await post('fitness/activity/seat', {}).set('Cookie', partial).expect(401);
  expect(issue).toHaveBeenCalledTimes(calls);
  db.close();
});
