import { createScanPhoneRouter } from '#api/v1/routers/scanPhone.mjs';
import { createSchoolRouter } from '../../../../__app_modules/learning/school/server/api/school.mjs';
import { createEconomyRouter } from '../../../../__app_modules/money/economy/server/api/economy.mjs';
import { createPianoRouter } from '../../../../__app_modules/learning/piano/server/api/piano.mjs';
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { permitsPersonal } from '#composition/access/personalDispatch.mjs';

const piano = '/api/v1/piano/users/player/preferences';
const school = '/api/v1/school/users/player/results';

async function fixture(personId = 'p') {
  const catalog = createFoundationActionCatalog();
  const dispatch = vi.fn();
  const member = { householdId: 'home', personId, storageKey: 'player', accountId: 'a', roles: ['member'], active: true };
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members: [member] }) } });
  const grants = ['piano.personal.read', 'piano.personal.write', 'school.participant.read', 'school.participant.write',
    'scan.history', 'scan.write', 'location.history', 'piano.author.write',
    'economy.history', 'economy.write', 'gratitude.write', 'emulator.history', 'notes.history'].map(action => ({
    id: action, action, scope: 'self', effect: 'allow', grantee: { kind: 'account', id: 'a' },
  }));
  const runtime = {
    catalog, directory, routes: { enabledFor: () => true, isCurrent: () => true },
    sessionStore: { resolve: () => true },
    accessService: new AccessService({
      catalog, memberships: directory, clock: () => 1,
      policies: { read: () => ({ householdId: 'home', revision: 1, grants }) },
    }),
  };
  const { result } = await captureExpressAssembly({
    Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.householdId = req.get('test-home') || 'home';
        req.user = { sub: personId };
        req.authIdentity = { membership: member, householdId: req.householdId, actor: { kind: req.get('test-kind') || 'account', id: 'a' },
          session: { id: 's' }, evidence: [{ kind: req.get('test-proof') || 'session', ref: 's', expiresAt: 100 }] };
        next();
      });
      app.use('/api/v1', permissionGate({ requireAdmission: true,
        appRoutes: Object.fromEntries(['piano', 'school', 'economy', 'gratitude', 'notes', 'emulator', 'location', 'scan'].map(app => [app, [app + '/*']])),
        inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }));
      app.use((req, _res, next) => {
        if (req.get('test-reassign')) member.storageKey = 'changed';
        next();
      });
      const handle = (req, res) => { dispatch(req.params.userId); res.json({ subject: req.accessData?.subjectPersonId }); };
      app.use('/api/v1/piano', createPianoRouter({
        pianoContainer: { studioDatastore: {
          getPreferences(key) { dispatch(key); return { volume: 3 }; },
          savePreferences(key, preferences) { dispatch(key, preferences); },
        } },
        producerRecords: {}, idFactory: () => 'test',
      }));
      app.get('/api/v1/school/users/:userId/results', handle);
      app.get('/api/v1/school/users/:userId/unreviewed', handle);
      app.use('/api/v1/economy', createEconomyRouter({ economyService: {
        getBalance(userId) { dispatch(userId); return { userId }; },
        deposit(userId) { dispatch(userId); return { userId }; },
      } }));
      app.post('/api/v1/gratitude/selections/:category', handle);
      app.get('/api/v1/emulator/save/:system/:gameId', handle);
      app.get('/api/v1/notes/:id', handle);
      app.use('/api/v1/school', createSchoolRouter({
        schoolService: {
          sessionLearner(id) { return id === 'mine' ? 'player' : 'other'; },
        },
        schoolApiSessions: {
          async answer({ sessionId }) { dispatch(sessionId); return { ok: true }; },
        },
        cardLadderStudy: {
          async get({ userId, sittingId }) { dispatch(userId, sittingId); return { userId, sittingId }; },
        },
      }));
      app.use('/api/v1/scan/phone', createScanPhoneRouter({ phoneScanIngress: {
        scannerFor(user) { dispatch(user); return { device: 'reader', routes: [] }; },
        submit({ userId }) { dispatch(userId); return { ok: true, eventId: 'one' }; },
      } }));
      app.get('/api/v1/location/:user/timeline', handle);
      return app;
    },
  });
  return { app: request(result), dispatch, catalog, grants };
}

it('projects the registered person for both school and piano using distinct grants', async () => {
  const { app, dispatch, catalog, grants } = await fixture();
  for (const action of ['school.participant.read', 'piano.personal.read']) {
    expect(catalog.action(action).relationship).toBe('subject');
    expect(catalog.projection(action, action + '.response').permits).toBe(permitsPersonal);
  }
  await app.get(school).expect(200, { subject: 'p' });
  await app.get(piano).expect(200, { volume: 3 });
  await app.put(piano).send({ volume: 1 }).expect(200);
  grants.length = 0;
  await app.get(school).expect(403);
  await app.put(piano).expect(403);
  expect(dispatch.mock.calls).toEqual([['player'], ['player'], ['player'], ['player', { volume: 1 }]]);
});

it('requires a current account, session proof and storage owner at dispatch', async () => {
  const { app, dispatch } = await fixture();
  await app.get(school).set('test-kind', 'device').set('test-proof', 'device').expect(401);
  await app.get(school).set('test-proof', 'device').expect(403);
  await app.get(piano).set('test-home', 'other').expect(403);
  await app.get(piano.replace('player', 'p')).expect(403);
  await app.get(school + '?userId=other').expect(403);
  await app.put(piano).send({ personId: 'other' }).expect(403);
  await app.get(school.replace('results', 'unreviewed')).expect(503);
  await app.put(piano).set('test-reassign', 'yes').expect(403);
  expect(dispatch).not.toHaveBeenCalled();
});

it('binds personal wallet and gratitude fields without granting issuer permissions', async () => {
  const { app, dispatch } = await fixture();
  await app.get('/api/v1/economy/users/player/wallet').expect(200, { userId: 'player' });
  await app.get('/api/v1/economy/users/other/wallet').expect(403);
  await app.post('/api/v1/economy/users/player/deposit').send({ amount: 4 }).expect(403);
  const path = '/api/v1/gratitude/selections/joy';
  await app.post(path).send({ userId: 'player' }).expect(200);
  await app.post(path).send({ userId: 'other' }).expect(403);
  await app.post(path).send({ userId: 'player', householdId: 'foreign' }).expect(403);
  expect(dispatch).toHaveBeenCalledTimes(2);
});

it('rejects session-keyed handlers when the subject and storage key differ', async () => {
  const mismatch = await fixture();
  const { app, dispatch } = await fixture('player');
  for (const path of ['/api/v1/emulator/save/game/example', '/api/v1/notes/document']) {
    await mismatch.app.get(path).expect(403);
    await app.get(path).expect(200, { subject: 'player' });
    await app.get(path + '?user=other').expect(403);
  }
  expect(mismatch.dispatch).not.toHaveBeenCalled();
  expect(dispatch).toHaveBeenCalledTimes(2);
});

it('checks live quiz ownership and uses learner-scoped ladder stores on both aliases', async () => {
  const { app, dispatch } = await fixture();
  const prefix = '/api/v1/school';
  await app.post(prefix + '/sessions/foreign/answer').send({ userId: 'player' }).expect(403);
  await app.post(prefix + '/sessions/mine/answer').send({ itemId: 'q' }).expect(200, { ok: true });
  for (const root of ['card-ladder', 'word-ladder']) {
    const path = prefix + '/' + root + '/sittings/lesson';
    await app.get(path).query({ userId: 'player' }).expect(200, { userId: 'player', sittingId: 'lesson' });
    await app.get(path).query({ userId: 'other' }).expect(403);
    await app.get(path).expect(403);
  }
  await app.get(prefix + '/report?userId=player&audience=parent').expect(403);
  expect(dispatch.mock.calls).toEqual([['mine'], ['player', 'lesson'], ['player', 'lesson']]);
});

it('rejects mismatched scan, location and author identities before dispatch', async () => {
  const { app, dispatch } = await fixture('player');
  await app.get('/api/v1/scan/phone').expect(200);
  await app.post('/api/v1/scan/phone').send({ code: 'abc' }).expect(202);
  await app.post('/api/v1/scan/phone').send({ userId: 'someone' }).expect(403);
  await app.get('/api/v1/location/player/timeline').expect(200, { subject: 'player' });
  await app.get('/api/v1/location/someone/timeline').expect(403);
  await app.post('/api/v1/piano/producer/loops').send({ author: 'someone' }).expect(403);
  expect(dispatch.mock.calls).toEqual([['player'], ['player'], [undefined]]);
});
