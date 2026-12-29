import { createEconomyRouter } from '../../../../__app_modules/money/economy/server/api/economy.mjs';
import { createEarningsRouter } from '../../../../__app_modules/money/economy/server/api/earnings.mjs';
import { createMarketRouter } from '../../../../__app_modules/money/economy/server/api/market.mjs';
import { createFitnessRouter } from '../../../../__app_modules/wellness/fitness/server/api/fitness.mjs';
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';

async function fixture(admin = false) {
  const personId = 'p';
  const catalog = createFoundationActionCatalog();
  const dispatch = vi.fn();
  const member = { householdId: 'home', personId, storageKey: 'player', accountId: 'a', ageClass: 'adult', roles: [admin ? 'admin' : 'member'], active: true };
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members: [member] }) } });
  const grants = ['fitness.participant.read', 'fitness.participant.write',
    'economy.history', 'economy.write'].map(action => ({
    id: action, action, scope: 'self', effect: 'allow', grantee: { kind: 'account', id: 'a' },
  }));
  for (const action of ['economy.issuer.deposit.write', 'earnings.roster.preview.read',
    'fitness.shared.race.write', 'economy.market.parent.overview.read']) {
    grants.push({ id: action, action, scope: 'household', effect: 'allow', grantee: { kind: 'account', id: 'a' } });
  }
  const runtime = {
    catalog, directory, routes: { enabledFor: () => true, isCurrent: () => true },
    sessionStore: { resolve: () => true },
    accessService: new AccessService({ audit: () => 'fixture-receipt',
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
        appRoutes: Object.fromEntries(['economy', 'fitness', 'earnings'].map(app => [app, [app + '/*']])),
        inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }));
      app.use((req, _res, next) => {
        if (req.get('test-reassign')) member.storageKey = 'changed';
        next();
      });
      app.use('/api/v1/economy', createEconomyRouter({ economyService: {
        deposit(userId) { dispatch(userId); return { userId }; },
      } }));
      app.use('/api/v1/earnings', createEarningsRouter({
        earningsPreview: { roster: () => ['player'], preview: () => ({}) }, earnRules: { describe: () => ({}) },
      }));
      const own = { id: 'solo', host: 'player', participants: [{ person: 'player' }] };
      app.use('/api/v1/economy/market', createMarketRouter({
        intents: {
          get: id => ({ owner: id }),
          cancel(id) { dispatch(id); return { ok: true }; },
        },
        approverCheck: async proof => proof,
        bank: { forPerson: id => ({ id }), parentOverview: () => ({}) },
        market: {
          openGrants: () => [own, { ...own, host: 'other' }, { ...own, participants: [...own.participants, { person: 'other' }] }],
          grantStatus: g => ({ id: g.id }),
        },
      }));
      const runs = {
        get: async id => ({ rider: { user_id: id } }),
        save: async record => { dispatch(record.rider.user_id); return { created: true }; },
      };
      app.use('/api/v1/fitness', createFitnessRouter({
        cycleRaceService: { save() { dispatch('race'); return 'ok'; } },
        sessionService: { getSession: id => ({ participants: { [id]: {} } }) },
        fitnessSessionOperations: { receiptAvailable: true, receipt: () => ({ bytes: Buffer.from('solo') }) },
        defaultHouseholdId: 'home', skylineGliderRuns: runs, skylineInvadersRuns: runs,
      }));
      return app;
    },
  });
  return { app: request(result), dispatch };
}

it('protects bank, intent and grant lookups from foreign storage owners', async () => {
  const { app, dispatch } = await fixture();
  const market = '/api/v1/economy/market';
  await app.get(market + '/people/player/bank').expect(200, { id: 'player' });
  await app.get(market + '/people/other/bank').expect(403);
  await app.get(market + '/intents/player').expect(200);
  await app.get(market + '/intents/other').expect(404);
  await app.delete(market + '/intents/other').expect(404);
  await app.delete(market + '/intents/player').expect(200);
  await app.get(market + '/grants').expect(200, [{ id: 'solo' }]);
  expect(dispatch.mock.calls).toEqual([['player']]);
});

it.each(['glider', 'invaders'])('checks stored rider and nested run owner for skyline %s', async game => {
  const { app, dispatch } = await fixture();
  const path = '/api/v1/fitness/skyline-' + game + '/runs';
  await app.get(path + '/player').expect(200);
  await app.get(path + '/other').expect(404);
  await app.get(path + '/player?household=other').expect(403);
  const record = user_id => ({ record: { rider: { user_id } } });
  await app.post(path).send(record('player')).expect(201);
  await app.post(path).send(record('other')).expect(403);
  await app.post(path).set('test-home', 'foreign').send(record('player')).expect(403);
  expect(dispatch.mock.calls).toEqual([['player']]);
});

it('restricts issuer actions, roster totals and recorded participant lists to authorized active household members', async () => {
  const deposit = id => '/api/v1/economy/users/' + id + '/deposit';
  const roster = '/api/v1/earnings/preview';
  const game = '/api/v1/fitness/cycle-races';
  const race = id => ({ record: { race: { id: '20260101-1' }, participants: { [id]: {} } } });
  const member = await fixture();
  await member.app.post(deposit('player')).expect(403);
  await member.app.get(roster).expect(403);
  await member.app.post(game).send(race('player')).expect(403);
  expect(member.dispatch).not.toHaveBeenCalled();
  const { app, dispatch } = await fixture(true);
  await app.post(deposit('player')).expect(200);
  await app.post(deposit('other')).expect(403);
  await app.get(roster).expect(200, ['player']);
  await app.get('/api/v1/earnings/rewards').expect(403);
  await app.post(game).send(race('other')).expect(403);
  await app.post(game).send(race('player')).expect(200);
  await app.post(deposit('player')).set('test-reassign', 'yes').expect(403);
  expect(dispatch.mock.calls).toEqual([['player'], ['race']]);
});

it('requires the parent confirmation to match the authenticated adult', async () => {
  const { app } = await fixture(true);
  const url = '/api/v1/economy/market/parent/overview?parentIntentId=';
  await app.get(url + 'other').expect(403);
  await app.get(url + 'player').expect(200);
});

it('conceals another rider’s receipt and rejects nested intent impersonation', async () => {
  const { app } = await fixture();
  await app.get('/api/v1/fitness/receipt/other').expect(404);
  await app.get('/api/v1/fitness/receipt/player').expect(200);
  await app.post('/api/v1/economy/market/intents').send({
    owner: 'player', action: 'join', details: { person: 'other' },
  }).expect(403);
});
