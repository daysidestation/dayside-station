import { resolveRewardScope } from './rewardScope.mjs';
import { scopedRewards } from '../application/rewardScope.mjs';
import express from 'express';
import request from 'supertest';
import { it, expect } from 'vitest';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import * as sharedScreen from '#apps/auth/sharedScreen.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { createEarningsRouter } from './earnings.mjs';
import { createEconomyRouter } from './economy.mjs';
import { createMarketRouter } from './market.mjs';

const path = '/api/v1/earnings/rewards';
const displayLearners = async () => ['kid'];
const headers = { 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=test' };
const board = { week: '2026-12-28', mode: 'live', learners: [{ learnerId: 'kid', name: 'Kid' }, { learnerId: 'gone', name: 'Gone' }],
  rewards: { gems: [{ holders: ['gone'] }], personal: { kid: { silver: 4, gold: 8, trophies: ['private'] }, gone: { silver: 5 } } } };

async function fixture(who, rewardsBoard = { view: ({ scope }) => scopedRewards(board, scope) }, history = true, reviews = null, canReview = true) {
  const catalog = createFoundationActionCatalog();
  const members = ['kid', 'admin', 'teacher', 'delegate'].map(id => ({ householdId: 'home', personId: 'p-' + id,
    storageKey: id, accountId: 'a-' + id, ageClass: id === 'kid' ? 'child' : 'adult', active: true,
    roles: id === 'admin' ? ['admin'] : id === 'delegate' ? ['member', 'guardian.p-kid'] : ['member'] }));
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members }) } });
  const member = members.find(m => m.storageKey === who);
  const grants = member ? ['economy.reviews.read', 'economy.reviews.write', 'earnings.history', 'earnings.roster.rewards.read', 'economy.history', 'economy.market.parent.redeem.write']
    .filter(action => canReview || action !== 'economy.reviews.write')
    .filter(action => history || action !== 'earnings.history')
    .map(action => ({ id: action, action, effect: 'allow', grantee: { kind: 'account', id: member.accountId },
      scope: action.endsWith('.history') ? 'self' : 'household' })) : [];
  const runtime = { catalog, directory, routes: { enabledFor: () => true, isCurrent: () => true }, sessionStore: { resolve: () => true },
    accessService: new AccessService({ catalog, memberships: directory, audit: () => true, clock: () => 1,
      policies: { read: () => ({ householdId: 'home', revision: 3, grants }) } }) };
  const station = { id: 'panel', householdId: 'home', credentialId: 'key', kind: 'device', version: 5,
    grants: sharedScreen.sharedScreenGrants('panel', [{ id: ['school','emulator','piano'].includes(who) ? who : 'fitness', act: false }]) };
  const appRoutes = { earnings: ['earnings/*'], economy: ['economy/*'] };
  const { result } = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      const app = express().set('trust proxy', 'loopback');
      app.use('/api/v1', express.json(), (req, _res, next) => {
        req.householdId = 'home';
        if (member || who === 'workload') {
          req.authIdentity = { householdId: 'home', membership: member, actor: { kind: member ? 'account' : 'service', id: member?.accountId ?? 'job' },
            session: { id: 'sid' }, evidence: [{ kind: 'session', expiresAt: 100, ref: 'sid' }] };
          req.user = { sub: member?.personId };
        }
        next();
      }, roomAccess({ sharedScreen, registry: { verifyStation: () => station }, scopedAuth: runtime, installationHousehold: 'home', appRoutes }),
      permissionGate({ requireAdmission: true, appRoutes, inheritedAdmission: (...args) => runtime.inheritedAdmission(...args) }),
      (_req, _res, next) => { if (who === 'revoked') station.grants = []; next(); });
      app.use('/api/v1/earnings', createEarningsRouter({ earnRules: { describe() {} },
        earningsPreview: { displayLearners, preview: ({ learnerId }) => ({ learnerId }), roster() {} }, rewardsBoard,
        workoutEarnings: { paid: () => ({ sessionId: 's', mode: 'live', learners: [{ learnerId: 'kid', learnerName: 'Kid',
          wallet: { silver: 4, gold: 8 }, entries: [{ txnId: 't', at: 'now', silver: 2, note: 'private' }] }] }) } }));
      app.use('/api/v1/economy', createEconomyRouter({ reviews, displayLearners, economyService: {}, bankService: { bank: () => ({
        balances: { silver: 4, gold: 8 }, history: ['private'] }) } }));
      app.use('/api/v1/economy/market', createMarketRouter({ approverCheck: async () => who, money: { redeem: () => ({}) } }));
      return app;
    } });
  return request(result);
}

async function status(who, method, household = 'home') {
  const app = await fixture(who);
  return (await app[method.toLowerCase()](path).query({ household }).set(who === 'unpaired' ? {} : headers)).status;
}

it('Reject forged scope', async () => {
  expect(await status('unpaired','GET')).toBe(401)
  expect(await status('revoked','HEAD')).toBe(403)
  expect(await status('fitness','GET','other-household')).toBe(403)
});

it('requires a live area grant for GET, HEAD and recovery with an old cursor', async () => {
  const app = await fixture('fitness');
  await app.head(path).set(headers).expect(200);
  const safe = { mode: 'live', week: board.week, learners: [board.learners[0]] };
  await app.get(path).set(headers).expect(200, safe);
  await app.get(path + '?context=school').set(headers).expect(403);
  await app.get(path + '?learnerId=gone').set(headers).expect(403);
  await app.get(path + '?cursor=old').set(headers).expect(200, safe);
  await (await fixture('revoked')).get(path + '?cursor=old').set(headers).expect(403);
});

it('limits paid evidence and school bank reads while preserving the identified ledger', async () => {
  const app = await fixture('fitness');
  await app.get('/api/v1/earnings/workout/s/paid').set(headers).expect(200, { sessionId: 's', mode: 'live',
    learners: [{ learnerId: 'kid', learnerName: 'Kid', wallet: { silver: 4 }, entries: [{ txnId: 't', at: 'now', silver: 2 }] }] });
  const bank = '/api/v1/economy/users/kid/bank';
  const school = await fixture('school');
  await school.get(bank).set(headers).expect(403);
  await school.head(bank).set(headers).expect(403);
  await school.get(path + '?context=school').set(headers).expect(200);
  await school.get('/api/v1/economy/users/admin/bank').set(headers).expect(403);
  await school.get(path + '?learnerId=admin').set(headers).expect(403);
  await school.get('/api/v1/earnings/preview/admin').set(headers).expect(403);
  await (await fixture('kid')).get(bank).expect(200, { balances: { silver: 4, gold: 8 }, history: ['private'] });
});

it('separates roster permission, self access and parent writes', async () => {
  const kid = await fixture('kid');
  await kid.get('/api/v1/earnings/preview/kid').expect(200);
  await kid.get('/api/v1/earnings/preview/admin').expect(403);
  await kid.get(path).expect(403);
  await (await fixture('delegate')).get(path).expect(403);
  const admin = await fixture('admin');
  await admin.get(path).expect('Cache-Control', 'no-store').expect(200, {
    mode: board.mode, week: board.week, learners: [board.learners[0]],
  });
  await admin.get(path + '?subject=teacher').expect(200, {
    mode: board.mode, week: board.week, learners: [],
  });
  await (await fixture('admin', null)).get(path).expect(503);
  await (await fixture('workload')).get(path).expect(401);
  await (await fixture('teacher')).post('/api/v1/economy/market/parent/redeem').send({ parentIntentId: 'proof' }).expect(403);
});

it('narrows both rewards verbs by registered station area', async () => {
  for (const verb of ['get','head']) {
    const arcade = await fixture('emulator');
    await arcade[verb](path + '?context=arcade').set(headers).expect(200);
    await arcade[verb](path + '?context=piano').set(headers).expect(403);
    await (await fixture('piano'))[verb](path + '?context=arcade').set(headers).expect(403);
    await (await fixture('admin'))[verb](path + '?context=invalid').expect(403);
  }
});

it('omits a stale recorded holder even when every current learner is visible', () => {
  const active = { ...board, learners: [board.learners[0]] };
  const view = scopedRewards(active, { subjects: ['kid'], fields: ['identity','silver','gold','rewards'] });
  expect(JSON.stringify(view)).not.toContain('gone');
});

it('authorizes personal progress with a verified self grant, never by tapping an identity', async () => {
  const observe = { view: ({ scope }) => ({ fields: scope.fields, subjects: scope.subjects, actions: scope.actions }) };
  const kid = await fixture('kid', observe);
  for (const context of ['school', 'fitness', 'piano']) {
    const target = path + '?learnerId=kid&context=' + context;
    const panel = await fixture(context, observe);
    const { body } = await panel.get(target).set(headers).expect(200);
    expect(body.fields).toEqual(['identity', 'silver', 'standings']);
    const self = await kid.get(target).expect(200);
    expect(self.body).toMatchObject({ subjects: ['kid'], actions: ['earnings.history'] });
    expect(self.body.fields).toContain('rewards');
    expect(self.body.fields).not.toContain('gold');
    await kid.head(target).expect(200);
    await kid.get(target + '&subject=admin').expect(403);
    await kid.get(path + '?learnerId=admin&context=' + context).expect(403);
  }
  await (await fixture('kid', observe, false)).get(path + '?learnerId=kid').expect(403);
});

it('a bare room view row has no contextual standings or personal goals', () => {
  const scope = resolveRewardScope({ method: 'GET', householdId: 'home', query: { learnerId: 'kid', context: 'school' },
    rewardSubjects: () => ['kid'], screen: { id: 'panel', shared: true, householdId: 'home' },
    screenAccess: { revision: 1, operations: [{ operation: 'GET ' + path, kind: 'view', area: 'school' }] } },
  { displayLearners: ['kid'] });
  expect(scope.fields).toEqual(['identity', 'silver']);
});

// Before enforcement the station supplies a verified reader.
function withoutEnforcement(flag, reader = null) {
  const seen = [];
  const read = { view: ({ scope, learnerId }) => { seen.push(scope); return { ...scopedRewards(board, scope), learnerId }; } };
  const app = express();
  app.use((req, _res, next) => { req.householdId = 'home'; req.rewardReader = async () => reader; if (flag !== undefined) req.accessEnforced = flag; next(); });
  app.use('/earnings', createEarningsRouter({ earnRules: { describe() {} }, rewardsBoard: read,
    earningsPreview: { displayLearners, preview() {}, roster() {} } }));
  app.use('/economy', createEconomyRouter({ economyService: {}, displayLearners,
    bankService: { bank: async () => ({ mode: 'live' }), pianoPass: async () => ({ pass: {}, offers: {} }) },
    bankSettlement: async ({ scope, learnerId }) => ({ learnerId, fields: scope.fields }),
    rewardEvents: { read: ({ scope }) => { seen.push(scope); return { events: [] }; } } }));
  return { api: request(app), seen };
}

it('refuses unpaired browsers and limits the paired page to its areas before enforcement', async () => {
  const browser = withoutEnforcement(false).api;
  await browser.get('/earnings/rewards').expect(401);
  await browser.get('/economy/events').expect(401);
  await browser.get('/economy/users/kid/bank').expect(401);
  const { api, seen } = withoutEnforcement(false, { screen: 'den', areas: ['fitness', 'school'] });
  await api.get('/economy/events?context=piano').expect(403);
  await api.get('/economy/users/kid/bank').expect(403);
  await api.get('/earnings/rewards?context=fitness').expect(200);
  const { body } = await api.get('/earnings/rewards?learnerId=kid').expect(200);
  expect(body.learners).toEqual([{ learnerId: 'kid', name: 'Kid' }]);
  await api.get('/economy/events?context=school&learnerId=kid').expect(200);
  for (const scope of seen) {
    expect(scope.fields).toEqual(['identity', 'silver', 'standings', 'progress']);
    expect(scope.subjects).toEqual(['kid']);
  }
  await api.get('/earnings/rewards?household=other').expect(403);
});

it('stays closed when enforced, or when nobody said which mode applies', async () => {
  for (const flag of [true, undefined]) {
    const { api } = withoutEnforcement(flag);
    await api.get('/earnings/rewards').expect(401);
    await api.get('/economy/events').expect(401);
  }
});

it('keeps nobody at home from the bank of a person the board does not list', async () => {
  const { api } = withoutEnforcement(false, { home: true });
  await api.get('/economy/users/unlisted/bank').expect(200);
  await api.get('/economy/users/unlisted/bank?pass=piano.games').expect(200);
  await withoutEnforcement(false, { actor: 'kid-account', self: 'kid' }).api.get('/economy/users/unlisted/bank').expect(403);
});

it('shows the Sunday deposit in the bank when the rules are not enforced', async () => {
  const { body } = await withoutEnforcement(false, { actor: 'parent' }).api.get('/economy/users/kid/bank').expect(200);
  expect(body.settlement).toMatchObject({ learnerId: 'kid', fields: expect.arrayContaining(['gold', 'history']) });
  const closed = await withoutEnforcement(true).api.get('/economy/users/kid/bank').expect(200);
  expect(closed.body).toEqual({ mode: 'live' });
});

it('gives Piano only its game pass and offers for a roster learner', async () => {
  const piano = withoutEnforcement(false, { screen: 'desk', areas: ['piano'] }).api;
  const path = '/economy/users/kid/bank';
  await piano.get(path).expect(403);
  await piano.get(path + '?pass=piano.games').expect(200, { pass: {}, offers: {} });
  await piano.get('/economy/users/stranger/bank?pass=piano.games').expect(403);
  const gym = withoutEnforcement(false, { screen: 'gym', areas: ['fitness'] }).api;
  await gym.get(path + '?pass=piano.games').expect(403);
});

const reviewsPath = '/api/v1/economy/reviews';
const result = { id: 'result-test', activity: 'Reflex Ball', learner: 'other', score: 17, unit: 'hits' };
const decision = { action: 'vouch', context: 'fitness' };
const reviews = {
  forPeer(identity) {
    expect(identity).toEqual({ actor: 'a-kid', person: 'kid', context: 'fitness' });
    return [{ ...result, note: 'private', key: 'private' }];
  },
  peer(id, args) {
    expect(args).toEqual({ actor: 'a-kid', person: 'kid', ...decision });
    if (id === 'own') throw Object.assign(new Error(), { code: 'FORBIDDEN' });
    return { state: 'approved', note: 'private' };
  },
};

it('scopes reviews to a signed account and strips evidence and notes', async () => {
  const kid = await fixture('kid', undefined, true, reviews);
  await kid.get(reviewsPath + '?context=fitness').expect('Cache-Control', /no-store/).expect(200, { reviews: [result] });
  await kid.head(reviewsPath + '?context=fitness').expect(200);
  await kid.get(reviewsPath + '?context=fitness&household=other').expect(403);
  await kid.get(reviewsPath + '?context=unknown').expect(400);
  await kid.post(reviewsPath + '/own').send(decision).expect(403);
  await kid.post(reviewsPath + '/result-test').send({ ...decision, person: 'other' }).expect(400);
  await kid.post(reviewsPath + '/result-test').send(decision).expect(200, { state: 'approved' });
  const panel = await fixture('fitness', undefined, true, reviews);
  await panel.get(reviewsPath + '?context=fitness').set(headers).expect(403);
  await panel.post(reviewsPath + '/result-test').set(headers).send(decision).expect(403);
});

it('home access and tapped names cannot review in Warn mode', async () => {
  const app = express();
  app.use(express.json(), (req, res, next) => {
    req.householdId = 'home';
    req.accessEnforced = false;
    req.rewardReader = () => ({ home: true });
    next();
  }, createEconomyRouter({ economyService: {}, reviews }));
  await request(app).post('/reviews/result-test').send({ ...decision, actor: 'a-kid' }).expect(401);
  await request(app).get('/reviews?context=fitness').expect(401);
});

it('checks live household membership and the request origin even in Warn mode', async () => {
  const app = express();
  const membership = { householdId: 'home', active: true, accountId: 'a-kid', storageKey: 'kid' };
  app.use(express.json(), (req, res, next) => {
    req.householdId = 'home';
    req.accessEnforced = false;
    req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: 'a-kid' }, session: { id: 'sid' }, membership };
    next();
  }, createEconomyRouter({ economyService: {}, reviews }));
  const post = () => request(app).post('/reviews/result-test').send(decision);
  await post().expect(200, { state: 'approved' });
  await post().set('Sec-Fetch-Site', 'cross-site').expect(403);
  membership.householdId = 'other';
  await post().expect(403);
  membership.householdId = 'home';
  membership.active = false;
  await post().expect(403);
});

it('marks the review list read-only when the write grant is absent', async () => {
  const reader = await fixture('kid', undefined, true, reviews, false);
  await reader.get(reviewsPath + '?context=fitness').expect(200, { reviews: [result], readOnly: true });
  await reader.post(reviewsPath + '/result-test').send({ context: 'fitness', action: 'vouch' }).expect(403);
});
