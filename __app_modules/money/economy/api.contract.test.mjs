import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import { settlementPlan } from './server/application/settlementPlan.mjs';
import express from 'express';
import request from 'supertest';
import { expect, it, onTestFinished, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { loadYaml } from '#system/utils/FileIO.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import * as sharedScreen from '#apps/auth/sharedScreen.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { verifyRegisteredOwnerContract } from '../../../tests/_lib/api-contract/verifyOwnerContract.mjs';
import { createRewardEvents } from './server/application/rewardEvents.mjs';
import { createEconomyRouter } from './server/api/economy.mjs';
import { createEconomyApi } from './server/composition/economyApi.mjs';
import { createEarningsRouter } from './server/api/earnings.mjs';
import { EarningsPreviewService } from './server/application/EarningsPreviewService.mjs';
import { WorkoutEarningsService } from './server/application/WorkoutEarningsService.mjs';
import { RewardsBoardService } from './server/application/RewardsBoardService.mjs';
import { houseId, walletId } from './server/domain/market/journal.mjs';
import { BASE_CONFIG } from './server/testing/marketTestkit.mjs';

// Each case compiles the contract and runs a sequence of HTTP requests.
// On a busy host the whole sequence can exceed the single-test default.
vi.setConfig({ testTimeout: 120_000 });

const owner = '__app_modules/money/economy';
const economy = '/api/v1/economy';
const market = economy + '/market';
const admin = '/api/v1/admin/economy';
const earnings = '/api/v1/earnings';
const logger = { info() {}, warn() {}, error() {}, debug() {} };

async function fixture({ withoutReviews = false, weekly = false, teacher = false, journal = false, cashOut = false, chores = null, timezone = 'UTC' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'economy-contract-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'config.yml');
  let now = new Date(weekly ? '2026-12-30T20:00:00Z' : '2026-11-25T20:00:00Z');
  let config = {
    ledger: journal ? 'journal' : 'per-user', mode: 'live', earn: { 'piano-lesson-complete': { reward: 5, per: 'completion' } },
    spend: { 'arcade-play': { cost: 2, per: '10min', blackout: [] } },
    passes: { 'early-pass': { privileges: ['piano.games'], price: { silver: 3, gold: 1 }, cap: { per: 'study-day', count: 2, across: 'all-passes' }, authorization: 'trust', refund_within_ms: 60000 } },
    market: { ...BASE_CONFIG, parents: ['parent'], admin: { confirm_over: { silver: 1 } }, transfers: { enabled: true, currencies: ['silver'] }, ...(chores && { chores }) },
  };
  if (weekly) {
    config.week_terms = { approved_rates: [{ from: '2026-12-28', silverToGold: 0.1 }] };
    config.week_close = { convert: [{ from: 'silver', to: 'gold', rate: 0.1 }] };
  }
  if (cashOut) {
    config.market.price_sources = { ...config.market.price_sources, 'gold-usd': { kind: 'fixed', value: 0.5 } };
    config.market.cash_out = { enabled: true, currency: 'gold', rate: { source: 'gold-usd' }, tranches: ['earned', 'returns'],
      min_usd: 1, parent_preapproval_over_usd: 1, certificate: { expires: '60d', on_expire: 'refund' } };
  }
  writeFileSync(file, stringify(config));
  const printing = { fail: false, attempts: 0 };
  const printerRegistry = { resolve: () => ({ print: async () => {
    printing.attempts += 1;
    return printing.fail ? { dispatched: true, verification: 'faulted', faults: ['fixture jam'] } : true;
  } }) };
  const members = ['kid', 'other', 'parent'].map(id => ({ householdId: 'home', personId: id, storageKey: id,
    accountId: id, active: true, ageClass: id === 'parent' ? 'adult' : 'child', roles: [id === 'parent' ? 'admin' : 'member'] }));
  if (teacher) members.push({ householdId: 'home', personId: 'teacher', storageKey: 'teacher',
    accountId: 'teacher', active: true, ageClass: 'adult', roles: ['member', 'teacher'] });
  const configService = {
    getHouseholdAppConfig: () => config, getHouseholdAppConfigPath: () => file,
    getHouseholdUsers: () => members.map(m => m.storageKey),
    reloadHouseholdAppConfig: () => { config = loadYaml(file); },
    getUserProfile: id => members.some(m => m.storageKey === id) ? { id, display_name: id } : null,
    getUserDir: id => join(dir, id), getHouseholdPath: rel => join(dir, rel),
  };
  let api, rt, rewardsBoard, panel;
  const catalog = new ActionCatalog([]);
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members }) } });
  const grants = [];
  let actor = 'kid';
  let current = true;
  let signed = true;
  let membership = true;
  const runtime = { catalog, directory, routes: { enabledFor: () => true, isCurrent: () => current },
    sessionStore: { resolve: () => current }, accessService: new AccessService({ catalog, memberships: directory,
      clock: () => 1, audit: () => true, policies: { read: () => ({ householdId: 'home', revision: 1, grants }) } }) };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    assemble() {
      api = createEconomyApi({ configService, clock: () => now, timezone, logger });
      rt = api.market;
      onTestFinished(() => rt.stop());
      rt.bind({ householdId: 'home', userService: { getProfile: configService.getUserProfile }, listUsers: () => members.map(m => m.storageKey), ...(cashOut && { printerRegistry }) });
      const preview = new EarningsPreviewService({
        rules: api.earnRulesService, weekTerms: api.weekTerms, schoolEvidence: { schoolWeek: async ({ week, learnerId }) => ({
          sectionDays: [{ day: week.from, subject: 'language', state: 'served', reason: null, timeliness: 'on-time' }],
          days: weekly && learnerId === 'kid' ? [{ day: week.from, state: 'met' }] : [], week: { weekId: week.from, state: 'met', open: false }, units: [],
        }) },
        ringEvidence: { standings: async ({ learnerIds }) => learnerIds.map(learnerId => ({ learnerId, rings: 0 })) },
        learners: async () => [{ id: 'kid', name: 'Kid' }, { id: 'other', name: 'Other' }],
        clock: () => now, timezone: 'UTC', logger,
      });
      rewardsBoard = new RewardsBoardService({ preview, rules: api.earnRulesService, economy: api.economyService, config: api.configProjection, logger });
      const workoutEarnings = new WorkoutEarningsService({ preview, economy: api.economyService, config: api.configProjection, rewardsBoard, logger });
      rt.bindAdmin({ earnRules: api.earnRulesService, earningsPreview: preview });
      api.useEarningsQuote(preview);
      api.useRewardsBoard(rewardsBoard);
      api.useRewardEvents(createRewardEvents({ board: rewardsBoard, economy: api.economyService, config: api.configProjection,
        contestResults: api.contestResults, clock: () => now }));
      const app = express().set('trust proxy', 'loopback');
      app.use(express.json(), (req, _res, next) => {
        req.householdId = 'home';
        const member = members.find(m => m.accountId === actor);
        if (member) {
          if (signed) req.user = { sid: 'session', sub: member.personId, hid: 'home', roles: member.roles };
          req.authIdentity = { householdId: 'home', membership: membership ? member : null, actor: { kind: 'account', id: member.accountId },
            session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }] };
        }
        next();
      });
      panel = { id: 'panel', kind: 'device', householdId: 'home', credentialId: 'key', version: 1,
        grants: sharedScreen.sharedScreenGrants('panel', [{ id: 'school', act: false }, { id: 'fitness', act: false }]) };
      const station = roomAccess({ sharedScreen, registry: { verifyStation: () => panel }, installationHousehold: 'home', scopedAuth: runtime });
      app.use('/api/v1', (req, res, next) => req.authIdentity ? next() : station(req, res, next));
      if (withoutReviews) {
        const router = createEconomyRouter({ economyService: api.economyService, bankService: api.bankService, logger });
        router.use('/market', rt.router);
        app.use(economy, router);
      } else app.use(economy, api.router);
      app.use(admin, rt.adminRouter);
      app.use(earnings, createEarningsRouter({ earningsPreview: preview, earnRules: api.earnRulesService, workoutEarnings, rewardsBoard, logger }));
      return app;
    },
  });
  for (const descriptor of catalog.inventory().actions) {
    for (const member of members) {
      grants.push({ id: descriptor.id + member.accountId, action: descriptor.id, effect: 'allow',
        scope: descriptor.scope === 'person' ? 'self' : 'household', grantee: { kind: 'account', id: member.accountId } });
    }
  }
  const compiled = verifyRegisteredOwnerContract({ catalog, capture, owner, owned: row => row.sourceOwner === owner, count: 124 });
  expect(compiled.permissions).toHaveLength(30);
  expect(compiled.permissions.filter(p => p.defaultRoles.length).map(p => p.id).sort())
    .toEqual(['earnings.rules.read', 'economy.market.status.read']);
  const call = request(capture.result);
  const invoke = async (method, path, template = path.split('?')[0], body, status = 200, scenario) => {
    const req = call[method](path);
    if (body !== undefined) req.send(body);
    const res = await req.expect(status);
    const document = compiled.openApi;
    const op = document.paths[template][method];
    if (body !== undefined && status === 200) {
      const schema = op.requestBody.content['application/json'].schema;
      expect(validateApiPayload(schema, body, document)).toEqual([]);
      expect(validateApiPayload(schema, false, document)).not.toEqual([]);
    }
    if (method !== 'head' && res.type === 'application/json') {
      const schema = op.responses[status].content['application/json'].schema;
      expect(validateApiPayload(schema, res.body, document), method + ' ' + path).toEqual([]);
      expect(validateApiPayload(schema, false, document)).not.toEqual([]);
    }
    if (scenario) {
      if (method === 'head') expect(res.text).toBeUndefined();
      observeOutcome(op.operationId, scenario, res);
    }
    return res.body;
  };
  return { api, rt, call, invoke, grants, compiled, rewardsBoard, panel, printing, file, dir, actor: id => { actor = id; },
    membership: value => { membership = value; }, current: value => { current = value; }, signed: value => { signed = value; }, advance: ms => { now = new Date(now.getTime() + ms); } };
}

it('preserves wallet owners, issuer authority, parent confirmation and signed admin mutations', async () => {
  const f = await fixture();
  const wallet = economy + '/users/kid/wallet';
  const user = economy + '/users/kid';
  const route = economy + '/users/{userId}';
  const ledger = () => f.api.economyService.getHistory('kid');
  await f.call.post(user + '/deposit').send({ amount: 20 }).expect(403);
  expect(await ledger()).toEqual([]);
  f.actor('parent');
  await f.invoke('post', user + '/deposit', route + '/deposit', { amount: 20, source: 'payout' });
  await f.invoke('post', user + '/earn', route + '/earn', { action: 'piano-lesson-complete', source: 'payout' });
  const adjust = { delta: 1, ref: 'fixture-adjust', source: 'payout' };
  await f.invoke('post', user + '/adjust', route + '/adjust', adjust);
  expect((await f.invoke('post', user + '/adjust', route + '/adjust', adjust)).duplicate).toBe(true);
  await f.call.post(economy + '/users/guest/deposit').send({ amount: 1 }).expect(403);
  expect((await ledger()).map(t => t.source)).toEqual(['admin', 'api', 'admin']);
  f.actor('kid');
  await f.invoke('get', wallet, route + '/wallet');
  await f.invoke('head', wallet, route + '/wallet');
  await f.call.get(economy + '/users/other/wallet').expect(403);
  const session = await f.invoke('post', user + '/sessions', route + '/sessions', { action: 'arcade-play', source: 'fixture' });
  const settle = user + '/sessions/' + session.sessionId + '/settle';
  const before = await ledger();
  f.current(false);
  await f.call.post(settle).send({ coins: 3 }).expect(403);
  expect(await ledger()).toEqual(before);
  f.current(true);
  await f.invoke('post', settle, route + '/sessions/{sessionId}/settle', { coins: 3 });
  await f.invoke('post', user + '/sessions/' + session.sessionId + '/close', route + '/sessions/{sessionId}/close', { coins: 4 });
  await f.invoke('get', user + '/bank', route + '/bank');
  const open = await f.invoke('post', user + '/sessions', route + '/sessions', { action: 'arcade-play' });
  expect((await f.invoke('get', wallet, route + '/wallet')).session.id).toBe(open.sessionId);
  f.advance(6 * 60_000);
  // A denied stale-wallet read cannot reap the persisted session. Restore the
  // clock temporarily to see whether the original session survived.
  f.actor('other');
  await f.call.get(wallet).expect(403);
  f.advance(-6 * 60_000);
  f.actor('kid');
  expect((await f.invoke('get', wallet, route + '/wallet')).session.id).toBe(open.sessionId);
  f.advance(6 * 60_000);
  expect((await f.invoke('get', wallet, route + '/wallet')).session).toBeNull();
  const bought = await f.invoke('post', user + '/passes', route + '/passes', { privilege: 'piano.games', coin: 'silver' });
  await f.invoke('post', user + '/passes/' + bought.pass.passId + '/refund', route + '/passes/{passId}/refund', { playedMs: 0 });
  const refundedHistory = await ledger();
  const duplicateRefund = await f.invoke('post', user + '/passes/' + bought.pass.passId + '/refund', route + '/passes/{passId}/refund', { playedMs: 0 });
  expect(duplicateRefund).toMatchObject({ duplicate: true, refunded: 0, pass: { state: 'refunded' } });
  expect(await ledger()).toEqual(refundedHistory);
  const consumeRoute = route + '/passes/{passId}/consume';
  const deniedConsume = await f.invoke('post', user + '/passes/' + bought.pass.passId + '/consume', consumeRoute, { playedMs: 0 }, 409);
  const consumeExample = f.compiled.openApi.paths[consumeRoute].post.responses['409'].content['application/json'].examples.PASS_NOT_ACTIVE.value;
  expect(deniedConsume).toEqual({ ...consumeExample, error: consumeExample.error.replace('pass:kid:2026-11-25', bought.pass.passId) });
  expect(await ledger()).toEqual(refundedHistory);
  const nextPass = await f.invoke('post', user + '/passes', route + '/passes', { privilege: 'piano.games', coin: 'silver' });
  await f.invoke('post', user + '/passes/' + nextPass.pass.passId + '/consume', route + '/passes/{passId}/consume', { playedMs: 60000 });
  const consumedHistory = await ledger();
  const refundRoute = route + '/passes/{passId}/refund';
  const deniedRefund = await f.invoke('post', user + '/passes/' + nextPass.pass.passId + '/refund', refundRoute, { playedMs: 0 }, 409);
  const refundExample = f.compiled.openApi.paths[refundRoute].post.responses['409'].content['application/json'].examples.PASS_NOT_ACTIVE.value;
  expect(deniedRefund).toEqual({ ...refundExample, error: refundExample.error.replace('pass:kid:2026-11-25', nextPass.pass.passId) });
  expect(await ledger()).toEqual(consumedHistory);
  const intent = await f.invoke('post', market + '/intents', market + '/intents', { owner: 'kid', action: 'identify' });
  f.actor('other');
  await f.invoke('delete', market + '/intents/' + intent.id, market + '/intents/{id}', undefined, 404);
  expect(f.rt.intents.get(intent.id).state).toBe('open');
  f.actor('kid');
  await f.invoke('get', market + '/intents/' + intent.id, market + '/intents/{id}');
  await f.invoke('delete', market + '/intents/' + intent.id, market + '/intents/{id}');
  f.actor('parent');
  const switches = f.rt.store.readState('switches');
  await f.call.post(market + '/parent/switches').send({ spending_paused: true }).expect(403);
  expect(f.rt.store.readState('switches')).toEqual(switches);
  const proof = await f.invoke('post', market + '/intents', market + '/intents', { owner: 'parent', action: 'identify' });
  f.rt.intents.onMatched({ userId: 'parent' });
  await expect.poll(() => f.rt.intents.get(proof.id).state).toBe('done');
  await f.invoke('post', market + '/parent/switches', market + '/parent/switches', { parentIntentId: proof.id, spending_paused: true });
  expect(f.rt.store.readState('switches').spending_paused).toBe(true);
  f.signed(false);
  await f.call.post(admin + '/waiting/switches').send({ spending_paused: false }).expect(401);
  expect(f.rt.store.readState('switches').spending_paused).toBe(true);
  f.signed(true);
  await f.invoke('post', admin + '/waiting/switches', admin + '/waiting/switches', { spending_paused: false });
  expect(f.rt.store.readState('switches')).toMatchObject({ spending_paused: false, _by: 'admin:parent' });
  f.actor(null);
  await f.call.get(wallet).expect(401);
});

it('validates actual earnings and market read models and their subject gates', async () => {
  const f = await fixture();
  f.actor('parent');
  for (const path of ['/overview', '/settings', '/settings/history', '/earn-rules', '/earn-rules/history',
    '/earn-rules/what-if', '/rollout', '/corrections', '/ledger', '/why?person=kid']) {
    await f.invoke('get', admin + path);
  }
  for (const path of ['/preview', '/rules', '/standings', '/rewards?fresh=1', '/workout/session', '/workout/session/paid']) {
    await f.invoke('get', earnings + path, earnings + path.split('?')[0].replace('session', '{sessionId}'));
  }
  f.actor('kid');
  await f.invoke('get', earnings + '/preview/kid', earnings + '/preview/{learnerId}');
  await f.call.get(earnings + '/preview/other').expect(403);
  const stats = f.rewardsBoard.stats();
  await f.call.get(earnings + '/rewards?fresh=1').expect(403);
  expect(f.rewardsBoard.stats()).toEqual(stats);
  for (const path of ['/people', '/people/kid/bank', '/status']) {
    await f.invoke('get', market + path, market + path.replace('/people/kid', '/people/{id}'));
  }
  await f.call.get(market + '/people/other/bank').expect(403);
});

it('keeps parent proofs, grant ownership and admin draft/correction effects independently guarded', async () => {
  const f = await fixture({ journal: true });
  f.actor('parent');
  const proof = await f.invoke('post', market + '/intents', market + '/intents', { owner: 'parent', action: 'identify' });
  f.rt.intents.onMatched({ userId: 'parent' });
  await expect.poll(() => f.rt.intents.get(proof.id).state).toBe('done');
  const free = { parentIntentId: proof.id, person: 'kid', product: 'game-time', units: 10 };
  await f.call.post(market + '/parent/free-grant').send({ ...free, person: 'guest' }).expect(403);
  expect(f.rt.store.readState('overrides')).toEqual({});
  await f.invoke('post', market + '/parent/free-grant', market + '/parent/free-grant', free);
  expect(Object.values(f.rt.store.readState('overrides'))).toHaveLength(1);
  await f.invoke('get', market + '/parent/overview?parentIntentId=' + proof.id, market + '/parent/overview');
  f.actor('kid');
  const identify = await f.invoke('post', market + '/intents', market + '/intents', { owner: 'kid', action: 'identify' });
  const open = { intentId: identify.id, product: 'game-time', device: 'fixture-tv', consumer: 'arcade' };
  await f.call.post(market + '/grants').send(open).expect(403);
  f.rt.intents.onMatched({ userId: 'kid' });
  await expect.poll(() => f.rt.intents.get(identify.id).state).toBe('done');
  const grant = await f.invoke('post', market + '/grants', market + '/grants', open);
  await f.invoke('get', market + '/grants/' + grant.id, market + '/grants/{id}');
  f.actor('other');
  const grantBefore = f.rt.market.grant(grant.id);
  await f.call.post(market + '/grants/' + grant.id + '/usage').send({ observedPlayingMs: 60000 }).expect(404);
  expect(f.rt.market.grant(grant.id)).toEqual(grantBefore);
  f.actor('kid');
  await f.invoke('post', market + '/grants/' + grant.id + '/usage', market + '/grants/{id}/usage', { observedPlayingMs: 60000 });
  await f.invoke('post', market + '/grants/' + grant.id + '/close', market + '/grants/{id}/close', { observedPlayingMs: 60000 });
  f.actor('parent');
  const patch = { area: 'money-movement', patch: { transfers: { enabled: false } } };
  await f.invoke('post', admin + '/settings/draft', admin + '/settings/draft', patch);
  const draft = f.rt.settings.get().draft;
  // An administrator holds the action by membership; an explicit denial still stops it.
  f.grants.push({ id: 'deny.save', action: 'admin.economy.write', effect: 'deny', scope: 'household', grantee: { kind: 'account', id: 'parent' } });
  await f.call.post(admin + '/settings/save').expect(403);
  expect(f.rt.settings.get().draft).toEqual(draft);
  f.grants.pop();
  await f.invoke('post', admin + '/settings/save');
  expect(f.rt.settings.get().draft).toBeNull();
  const batch = await f.invoke('post', admin + '/corrections/plan', admin + '/corrections/plan', { kind: 'adjust', person: 'kid', currency: 'silver', delta: 2 });
  const before = structuredClone(f.rt.ledger.transactions());
  await f.invoke('post', admin + '/corrections/' + batch.id + '/apply', admin + '/corrections/{id}/apply', { confirm: false }, 428);
  expect(f.rt.ledger.transactions()).toEqual(before);
  await f.invoke('post', admin + '/corrections/' + batch.id + '/apply', admin + '/corrections/{id}/apply', { confirm: true });
  expect(f.rt.ledger.transactions().length).toBeGreaterThan(before.length);
  await f.invoke('get', admin + '/corrections/' + batch.id, admin + '/corrections/{id}');
  await f.invoke('post', admin + '/corrections/' + batch.id + '/undo', admin + '/corrections/{id}/undo');
  await f.invoke('get', admin + '/ledger');
  await f.invoke('get', admin + '/ledger/' + f.rt.ledger.transactions()[0].id, admin + '/ledger/{txnId}');
  await f.invoke('get', admin + '/settings/history');
  await f.invoke('post', admin + '/settings/rollback/1', admin + '/settings/rollback/{n}');
  const rules = await f.invoke('get', admin + '/earn-rules');
  for (const baseRevision of [0, 1]) {
    await f.invoke('put', admin + '/earn-rules', admin + '/earn-rules', { doc: { ...rules.ruleset, baseRevision, effectiveFrom: rules.nextMonday } });
  }
  await f.invoke('get', admin + '/earn-rules/history');
  const liveRules = join(f.dir, 'economy', 'earn-rules.yml');
  const invalidRules = stringify({ rules: {} });
  writeFileSync(liveRules, invalidRules);
  const invalidRuleResult = await f.invoke('get', admin + '/earn-rules', admin + '/earn-rules', undefined, 400);
  expect(invalidRuleResult).toEqual({ error: 'rules must be a list', code: 'INVALID_EARN_RULES' });
  await f.call.head(admin + '/earn-rules').expect(400).expect(res => expect(res.text ?? '').toBe(''));
  expect(f.compiled.openApi.paths[admin + '/earn-rules'].head.responses['400'].content).toBeUndefined();
  expect(await f.invoke('get', earnings + '/rules', earnings + '/rules', undefined, 400)).toEqual(invalidRuleResult);
  for (const path of ['/preview', '/rewards?fresh=1', '/standings', '/workout/session', '/workout/session/paid']) {
    expect(await f.invoke('get', earnings + path, earnings + path.split('?')[0].replace('session', '{sessionId}'), undefined, 400))
      .toEqual(invalidRuleResult);
  }
  f.actor('kid');
  expect(await f.invoke('get', earnings + '/preview/kid', earnings + '/preview/{learnerId}', undefined, 400)).toEqual(invalidRuleResult);
  f.actor('parent');
  expect(await f.invoke('get', admin + '/earn-rules/what-if', admin + '/earn-rules/what-if', undefined, 400)).toEqual(invalidRuleResult);
  expect(readFileSync(liveRules, 'utf8')).toBe(invalidRules);
});

it('validates real numerical quotes, purchase intents and route-specific service refusals', async () => {
  const f = await fixture({ journal: true, cashOut: true });
  const ledger = () => structuredClone(f.rt.ledger.transactions());
  const beforeQuote = ledger();
  const quote = await f.invoke('post', market + '/quotes', market + '/quotes', { person: 'kid', offer: 'block', currency: 'silver' });
  expect(quote).toMatchObject({ units: 10, amount: 10, outcome: 'allow' });
  const arcade = await f.invoke('post', market + '/quotes', market + '/quotes', { person: 'kid', arcade: true, currency: 'silver' });
  expect(arcade).toMatchObject({ offer: 'block', units: 10, amount: 10, currency: 'silver' });
  await f.call.post(market + '/quotes').send({ person: 'other', arcade: true, currency: 'silver' }).expect(403);
  await f.call.post(market + '/intents').send({ owner: 'other', action: 'purchase', offer: 'block', currency: 'silver',
    details: { arcadeQuote: { amount: 10, units: 10, expiresAt: arcade.expiresAt } } }).expect(403);
  const schema = f.compiled.openApi.paths[market + '/quotes'].post.responses['200'].content['application/json'].schema;
  expect(validateApiPayload(schema, { ...quote, units: { minutes: 10 } }, f.compiled.openApi)).not.toEqual([]);
  const purchase = await f.invoke('post', market + '/intents', market + '/intents', { owner: 'kid', action: 'purchase', offer: 'block', currency: 'silver' });
  expect(purchase).toMatchObject({ owner: 'kid', action: 'purchase', state: 'open', quote: { units: 10, amount: 10 } });
  const intentSchema = f.compiled.openApi.paths[market + '/intents'].post.responses['200'].content['application/json'].schema;
  expect(validateApiPayload(intentSchema, { ...purchase, quote: { ...purchase.quote, units: { minutes: 10 } } }, f.compiled.openApi)).not.toEqual([]);
  expect(ledger()).toEqual(beforeQuote);
  const intent = await f.invoke('post', market + '/intents', market + '/intents', { owner: 'kid', action: 'identify' });
  f.rt.intents.onMatched({ userId: 'kid' });
  await expect.poll(() => f.rt.intents.get(intent.id).state).toBe('done');
  const beforeGrants = f.rt.store.readState('grants');
  expect(await f.invoke('post', market + '/grants', market + '/grants',
    { intentId: intent.id, product: 'game-time', device: 'fixture-tv', consumer: 'arcade' }, 402)).toMatchObject({ code: 'NO_TIME', person: 'kid' });
  expect(f.rt.store.readState('grants')).toEqual(beforeGrants);
  expect(ledger()).toEqual(beforeQuote);

  f.actor('parent');
  const invalid = await f.invoke('post', admin + '/settings/draft', admin + '/settings/draft',
    { area: 'rates', patch: { price_sources: {} } });
  expect(invalid.valid).toBe(false);
  const savedConfig = readFileSync(f.file, 'utf8');
  const draftBefore = f.rt.settings.get().draft;
  const historyBefore = f.rt.settings.history();
  expect(await f.invoke('post', admin + '/settings/save', admin + '/settings/save', undefined, 422)).toMatchObject({ code: 'CONFIG_INVALID', errors: expect.any(Array) });
  expect(readFileSync(f.file, 'utf8')).toBe(savedConfig);
  expect(f.rt.settings.get().draft).toEqual(draftBefore);
  expect(f.rt.settings.history()).toEqual(historyBefore);
  // An invalid historical revision is also refused before any configuration write.
  mkdirSync(join(f.dir, 'config.history'), { recursive: true });
  writeFileSync(join(f.dir, 'config.history', '0001.yml'), stringify({ market: { ...BASE_CONFIG, price_sources: {} } }));
  const rollbackHistory = f.rt.settings.history();
  expect(await f.invoke('post', admin + '/settings/rollback/1', admin + '/settings/rollback/{n}', undefined, 422)).toMatchObject({ code: 'CONFIG_INVALID' });
  expect(readFileSync(f.file, 'utf8')).toBe(savedConfig);
  expect(f.rt.settings.get().draft).toEqual(draftBefore);
  expect(f.rt.settings.history()).toEqual(rollbackHistory);

  for (const action of ['apply', 'undo']) {
    expect(await f.invoke('post', admin + '/corrections/missing/' + action, admin + '/corrections/{id}/' + action, undefined, 404)).toMatchObject({ code: 'UNKNOWN_BATCH' });
  }
  const approvalsBefore = f.rt.store.readState('approvals');
  expect(await f.invoke('post', admin + '/waiting/approvals/missing', admin + '/waiting/approvals/{id}', { approve: true }, 404)).toMatchObject({ code: 'NO_APPROVAL' });
  expect(f.rt.store.readState('approvals')).toEqual(approvalsBefore);
  expect(ledger()).toEqual(beforeQuote);
  const parentProof = await f.invoke('post', market + '/intents', market + '/intents', { owner: 'parent', action: 'identify' });
  f.rt.intents.onMatched({ userId: 'parent' });
  await expect.poll(() => f.rt.intents.get(parentProof.id).state).toBe('done');
  expect(await f.invoke('post', market + '/parent/approvals/missing', market + '/parent/approvals/{id}',
    { approve: true, parentIntentId: parentProof.id }, 404)).toMatchObject({ code: 'NO_APPROVAL' });
  expect(f.rt.store.readState('approvals')).toEqual(approvalsBefore);
  expect(ledger()).toEqual(beforeQuote);

  // Fund the synthetic wallet to prepare real certificate approval requests.
  await f.rt.ledger.post({ type: 'payout', ref: 'fixture-gold', authorizedBy: { kind: 'system', job: 'fixture' },
    lines: [{ account: houseId('mint', 'gold'), delta: -30 }, { account: walletId('kid', 'gold'), delta: 30, tranche: 'earned' }] });
  const cashOut = id => f.rt.money.cashOut({ person: 'kid', coins: 4, intentId: id, authorizedBy: { kind: 'fingerprint', person: 'kid' } });
  const parentApproval = await cashOut('parent-approval');
  const parentAction = market + '/parent/approvals/' + parentApproval.approval;
  const pending = structuredClone(f.rt.money.instruments());
  const held = ledger();
  await f.call.post(parentAction).send({ approve: true }).expect(403);
  expect(f.rt.money.instruments()).toEqual(pending);
  expect(ledger()).toEqual(held);
  expect(f.printing.attempts).toBe(0);
  f.printing.fail = true;
  expect(await f.invoke('post', parentAction, market + '/parent/approvals/{id}', { approve: true, parentIntentId: parentProof.id }, 502))
    .toMatchObject({ code: 'PRINT_FAILED', error: 'fixture jam' });
  expect(f.rt.money.instruments()[parentApproval.certificate.id].state).toBe('voided');
  expect(f.rt.ledger.balance(walletId('kid', 'gold'))).toBe(30);

  const adminApproval = await cashOut('admin-approval');
  await f.call.post(market + '/parent/approvals/' + adminApproval.approval)
    .send({ approve: true, parentIntentId: parentProof.id }).expect(403);
  expect(f.printing.attempts).toBe(1);
  expect(await f.invoke('post', admin + '/waiting/approvals/' + adminApproval.approval, admin + '/waiting/approvals/{id}', { approve: true }, 502))
    .toMatchObject({ code: 'PRINT_FAILED', error: 'fixture jam' });
  expect(f.rt.money.instruments()[adminApproval.certificate.id].state).toBe('voided');
  expect(f.rt.ledger.balance(walletId('kid', 'gold'))).toBe(30);

  f.printing.fail = false;
  const forReprint = await cashOut('reprint-approval');
  const issued = await f.invoke('post', admin + '/waiting/approvals/' + forReprint.approval, admin + '/waiting/approvals/{id}', { approve: true });
  expect(issued.state).toBe('issued');
  f.printing.fail = true;
  expect(await f.invoke('post', market + '/parent/reprint/' + issued.certificate.id, market + '/parent/reprint/{id}',
    { parentIntentId: parentProof.id }, 502)).toMatchObject({ code: 'PRINT_FAILED', error: 'fixture jam' });
  expect(f.rt.ledger.balance(walletId('kid', 'gold'))).toBe(26);
  expect(f.rt.money.instruments()[issued.certificate.id].state).toBe('issued');
  expect(f.printing.attempts).toBe(4);
});

it('a child marks a chore done, a grown-up approves it, and it pays once', async () => {
  const f = await fixture({ journal: true, timezone: 'America/Los_Angeles', chores: [
    { id: 'set-table', title: 'Set the table', who: ['kid', 'other'], coins: 2 },
    { id: 'feed-cat', title: 'Feed the cat', who: ['other'], coins: 1 },
    { id: 'rake-leaves', title: 'Rake the leaves', who: ['kid'], days: ['thu'], coins: 5 },
  ] });
  // As in a household: only the grown-up holds the grown-up's permissions.
  for (let i = f.grants.length - 1; i >= 0; i -= 1) {
    if (f.grants[i].grantee.id !== 'parent' && /^(admin\.|economy\.market\.parent\.)/.test(f.grants[i].action)) f.grants.splice(i, 1);
  }
  f.advance(8 * 3600_000); // 04:00 on Thursday in UTC, still Wednesday evening at home
  const done = market + '/people/{id}/chores/{choreId}/done';
  const mark = (person, chore, body, status) => f.invoke('post', market + '/people/' + person + '/chores/' + chore + '/done', done, body, status);
  const job = async (person, id) => (await f.invoke('get', market + '/people/' + person + '/bank', market + '/people/{id}/bank')).chores.items.find(c => c.id === id);
  const waiting = admin + '/waiting/approvals/';
  const decide = (id, body, status) => f.invoke('post', waiting + id, waiting + '{id}', body, status);
  const ledger = () => f.rt.ledger.transactions();
  const id = 'chore:set-table:kid:2026-11-25';

  expect(await job('kid', 'set-table')).toMatchObject({ state: 'to-do', day: '2026-11-25' });
  expect(await mark('kid', 'feed-cat', { day: '2026-11-25' }, 403)).toMatchObject({ code: 'NOT_YOURS' });
  expect(await mark('kid', 'rake-leaves', {}, 409)).toMatchObject({ code: 'NOT_TODAY' });
  expect(await mark('kid', 'set-table', { day: '2026-11-26' }, 409)).toMatchObject({ code: 'NOT_TODAY' });
  expect(await mark('kid', 'missing', {}, 404)).toMatchObject({ code: 'NO_CHORE' });
  f.actor('other');
  await mark('kid', 'set-table', {}, 403);
  f.actor('parent');
  await mark('kid', 'set-table', {}, 403);
  f.actor('stranger');
  await f.call.post(market + '/people/kid/chores/set-table/done').send({}).expect(res => expect([401, 403]).toContain(res.status));
  expect(f.rt.store.readState('approvals')).toEqual({});

  f.actor('kid');
  expect(await mark('kid', 'set-table', { day: '2026-11-25' })).toEqual({ state: 'waiting' });
  expect(await mark('kid', 'set-table', { day: '2026-11-25' })).toEqual({ state: 'waiting' });
  expect(await job('kid', 'set-table')).toMatchObject({ state: 'waiting' });
  // Neither the child nor a stranger can say yes.
  for (const actor of ['kid', 'other', 'stranger']) {
    f.actor(actor);
    for (const url of [waiting + id, market + '/parent/approvals/' + id]) {
      await f.call.post(url).send({ approve: true }).expect(res => expect([401, 403]).toContain(res.status));
    }
  }
  expect(ledger()).toEqual([]);

  f.actor('parent');
  const overview = await f.invoke('get', admin + '/overview', admin + '/overview');
  expect(overview.approvals).toMatchObject([{ id, kind: 'chore', title: 'Set the table', person: 'kid', amount: 2, mode: 'live' }]);
  expect(await decide(id, { approve: false, note: 'Forks too' })).toEqual({ state: 'declined' });
  f.actor('kid');
  expect(await job('kid', 'set-table')).toMatchObject({ state: 'sent-back', note: 'Forks too' });
  await mark('kid', 'set-table', {});
  f.actor('parent');
  const both = await Promise.all([0, 1].map(() => f.call.post(waiting + id).send({ approve: true })));
  expect(both.map(r => r.status).sort()).toEqual([200, 404]);
  expect(await decide(id, { approve: true }, 404)).toMatchObject({ code: 'NO_APPROVAL' });
  expect(ledger()).toHaveLength(1);
  expect(ledger()[0].authorized_by).toMatchObject({ kind: 'parent', person: 'admin:parent' });

  f.actor('kid');
  const bank = await f.invoke('get', market + '/people/kid/bank', market + '/people/{id}/bank');
  expect(bank).toMatchObject({ balances: { silver: 2 }, chores: { items: [{ state: 'approved', paid: 2 }] }, history: [{ what: 'Set the table', amounts: { silver: 2 } }] });
  f.actor('other');
  expect((await f.invoke('get', market + '/people/other/bank', market + '/people/{id}/bank')).balances.silver).toBe(0);
});

it('a household without chores answers as before', async () => {
  const f = await fixture();
  expect(await f.invoke('get', market + '/people/kid/bank', market + '/people/{id}/bank')).not.toHaveProperty('chores');
  expect(await f.invoke('post', market + '/people/kid/chores/set-table/done', market + '/people/{id}/chores/{choreId}/done', {}, 404)).toMatchObject({ code: 'NO_CHORE' });
  expect(f.rt.store.readState('approvals')).toEqual({});
});

it('validates each restricted display response against its registered schema', async () => {
  const f = await fixture();
  f.actor(null);
  const document = f.compiled.openApi;
  const get = path => f.call.get(path).set({ 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=test' });
  for (const [path, template = path] of [
    [earnings + '/preview'], [earnings + '/preview/kid', earnings + '/preview/{learnerId}'],
    [earnings + '/standings'], [earnings + '/workout/session/paid', earnings + '/workout/{sessionId}/paid'],
  ]) {
    const { body } = await get(path).expect(200);
    const schema = document.paths[template].get.responses['200'].content['application/json'].schema;
    expect(validateApiPayload(schema, body, document), path).toEqual([]);
    const display = schema.anyOf[1];
    expect(validateApiPayload(display, body, document), path).toEqual([]);
    expect(validateApiPayload(display, { ...body, history: [] }, document), path).not.toEqual([]);
  }
  const path = earnings + '/rewards';
  const schema = document.paths[path].get.responses['200'].content['application/json'].schema;
  const { body } = await get(path + '?context=fitness&week=2026-12-28&learnerId=kid&fresh=1').expect(200);
  expect(body).toMatchObject({ wallet: { available: 0 }, goals: [] });
  expect(body.contests.some(c => c.activity === 'rings')).toBe(true);
  expect(validateApiPayload(schema, body, document)).toEqual([]);
  expect(validateApiPayload(schema, { ...body, wallet: { ...body.wallet, gold: 1 } }, document)).not.toEqual([]);
  expect(body).not.toHaveProperty('rewards');
  expect(validateApiPayload(schema, { ...body, rewards: {} }, document)).not.toEqual([]);
  const roster = (await get(path + '?context=fitness').expect(200)).body;
  expect(roster.learners).toContainEqual({ learnerId: 'kid', name: 'Kid', available: 0 });
  expect(roster.goals).toEqual([]);
  await get(path + '?week=2026-02-30').expect(400);
  await get(economy + '/users/kid/bank').expect(403);
  await get(economy + '/users/parent/bank').expect(403);
  f.actor('kid');
  const bank = await f.invoke('get', economy + '/users/kid/bank', economy + '/users/{userId}/bank');
  expect(bank.settlement).toMatchObject({ posted: 0 });
  f.grants.splice(f.grants.findIndex(g => g.id === 'economy.historykid'), 1);
  await f.call.get(economy + '/users/kid/bank').expect(403);
  await f.call.head(economy + '/users/kid/bank').expect(403);
  for (const [context, ruleId] of [['fitness','pearl-ring-days'], ['piano','pearl-piano-practice'], ['school','pearl-explorer']]) {
    const own = await f.invoke('get', path + '?context=' + context + '&week=2026-12-28&learnerId=kid', path);
    expect(own.goals.map(g => g.ruleId)).toContain(ruleId);
    expect(own.wallet).not.toHaveProperty('gold');
    expect(own.settlement).toBeNull();
    expect(own.learners.map(l => l.learnerId)).toEqual(['kid']);
    expect(validateApiPayload(schema, { ...body, goals: own.goals }, document)).not.toEqual([]);
  }
});

it('denies a teacher initiating withdrawal from a funded learner wallet before creating an intent or printing', async () => {
  const f = await fixture({ journal: true, cashOut: true, teacher: true });
  await f.rt.ledger.post({ type: 'payout', ref: 'sample', authorizedBy: { kind: 'system', job: 'fixture' },
    lines: [{ account: houseId('mint', 'gold'), delta: -30 }, { account: walletId('kid', 'gold'), delta: 30, tranche: 'earned' }] });
  const withdrawal = { owner: 'kid', action: 'cash-out', details: { coins: 4 } };
  const before = structuredClone(f.rt.ledger.transactions());
  f.actor('teacher');
  await f.call.post(market + '/intents').send(withdrawal).expect(403);
  expect(f.rt.intents.intents()).toEqual({});
  expect(f.rt.ledger.transactions()).toEqual(before);
  expect(f.rt.ledger.balance(walletId('kid', 'gold'))).toBe(30);
  expect(f.printing.attempts).toBe(0);
  f.actor('kid');
  const { currency, usd, usdPerCoin, expiresAt } = await f.invoke('get',
    market + '/cash-out/quote?person=kid&coins=4', market + '/cash-out/quote');
  const cashOutQuote = { currency, usd, usdPerCoin, expiresAt };
  const opened = await f.invoke('post', market + '/intents', market + '/intents',
    { ...withdrawal, details: { coins: 4, cashOutQuote } });
  expect(opened.quote).toEqual(cashOutQuote);
});

it('checks event grants, cursor binding and committed deltas at the mounted route', async () => {
  const f = await fixture();
  const path = economy + '/events';
  await f.call.get(path).expect(403);
  const own = path + '?learnerId=kid&context=fitness';
  const initial = await f.invoke('get', own);
  expect(initial.reset).toBe(false);
  expect(await f.invoke('get', own + '&after=unknown')).toMatchObject({ reset: true, events: [] });
  expect(initial.events).toEqual([]);
  await f.call.head(own).expect(200);
  await f.call.get(path + '?learnerId=other').expect(403);
  await f.api.economyService.mint('kid', { kind: 'earn', source: 'payout', currency: 'silver', amount: 2, ref: 'sample',
    ruleId: 'sample', meta: { kind: 'ring-threshold', earnedWeek: '2026-11-23' } });
  const recovered = await f.invoke('get', own + '&after=' + initial.cursor);
  expect(recovered.events).toMatchObject([{ type: 'silver.earned', amount: 2, subjects: ['kid'] }]);
  f.actor('parent');
  await f.call.get(path + '?context=fitness&after=' + initial.cursor).expect(403);
  f.actor(null);
  const station = { 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=test' };
  const before = (await f.call.get(own).set(station).expect(200)).body;
  await f.call.get(path + '?context=piano').set(station).expect(403);
  await f.call.get(own + '&after=' + initial.cursor).set(station).expect(403);
  f.panel.version++;
  const reset = await f.call.get(own + '&after=' + before.cursor).set(station).expect(200);
  expect(reset.body).toMatchObject({ reset: true, events: [] });
  f.panel.grants = sharedScreen.sharedScreenGrants('panel', [{ id: 'school', act: false }]);
  await f.call.get(own + '&after=' + before.cursor).set(station).expect(403);
});

it('binds Arcade quotes and intents to the mounted self grant, household and account session', async () => {
  const f = await fixture({ journal: true });
  await f.rt.ledger.post({ type: 'payout', ref: 'sample-arcade', authorizedBy: { kind: 'system', job: 'fixture' },
    lines: [{ account: houseId('mint', 'silver'), delta: -30 }, { account: walletId('kid', 'silver'), delta: 30, tranche: 'earned' }] });
  const quote = { person: 'kid', arcade: true, currency: 'silver' };
  const { offer, amount, units, expiresAt } = await f.invoke('post', market + '/quotes', market + '/quotes', quote);
  const intent = { owner: 'kid', action: 'purchase', offer, currency: 'silver', details: { arcadeQuote: { amount, units, expiresAt } } };
  async function denied(status, headers = {}, extra = {}) {
    for (const [route, body] of [['quotes', quote], ['intents', intent]]) {
      await f.call.post(market + '/' + route).set(headers).send({ ...body, ...extra }).expect(status);
    }
    expect(f.rt.intents.open()).toEqual([]);
  }
  f.actor(null);
  await denied(401);
  f.panel.grants = sharedScreen.sharedScreenGrants('panel', [{ id: 'emulator', act: true }]);
  await denied(403, { 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=test' });
  f.actor('kid');
  await denied(403, {}, { householdId: 'foreign' });
  f.current(false);
  await denied(403);
  f.current(true);
  const index = f.grants.findIndex(g => g.action === 'economy.write' && g.grantee.id === 'kid');
  expect(index).toBeGreaterThanOrEqual(0);
  const [grant] = f.grants.splice(index, 1);
  await denied(403);
  f.grants.push(grant);
  f.membership(false);
  await denied(403);
  f.membership(true);
  const open = await f.invoke('post', market + '/intents', market + '/intents', intent);
  expect(open.state).toBe('open');
  expect(f.rt.market.spendable('kid', 'silver')).toBe(30);
  f.rt.intents.onMatched({ userId: 'kid' });
  await expect.poll(() => f.rt.intents.get(open.id).state).toBe('done');
  expect(f.rt.market.spendable('kid', 'silver')).toBe(20);
});

it('rejects malformed Arcade quote details in the schema and at the mounted endpoint', async () => {
  const f = await fixture({ journal: true });
  const op = f.compiled.openApi.paths[market + '/intents'].post;
  const schema = op.requestBody.content['application/json'].schema;
  const valid = op.requestBody.content['application/json'].examples.arcade.value;
  const shown = valid.details.arcadeQuote;
  for (const arcadeQuote of [null, {}, { ...shown, amount: '10' }, { ...shown, amount: 0 },
    { ...shown, units: -1 }, { ...shown, expiresAt: 'tomorrow' }, { ...shown, owner: 'other' }]) {
    const body = { ...valid, details: { arcadeQuote } };
    expect(validateApiPayload(schema, body, f.compiled.openApi)).not.toEqual([]);
    await f.invoke('post', market + '/intents', market + '/intents', body, 400);
  }
  expect(f.rt.intents.open()).toEqual([]);
});

it('rejects stale drafts and preserves this week across Admin publication and rollback', async () => {
  const f = await fixture({ journal: true, weekly: true });
  const week = '2026-12-28', next = '2027-01-04';
  const drawPath = admin + '/weekly-draw', settlement = admin + '/settlement/preview';
  const ratePath = admin + '/settings/weekly-rate', rulesPath = admin + '/earn-rules';
  await f.call.get(drawPath).expect(403);
  f.actor('parent');
  const files = () => readdirSync(f.dir, { recursive: true }).sort();
  const initialFiles = files();
  const activeBefore = await f.api.weekTerms.forWeek(week);
  const draw = await f.invoke('get', drawPath);
  expect(draw.contests).toEqual(activeBefore.draw);
  expect(draw.contests).toHaveLength(14);
  expect(draw.exposure).toEqual({ gemGold: 36, pearlGold: 20 });
  await f.call.get(drawPath + '?week=2026-12-29').expect(400);
  await f.call.get(settlement + '?week=2026-02-30').expect(400);
  await f.call.head(drawPath).expect(200);
  await f.call.head(settlement).expect(200);
  expect(files()).toEqual(initialFiles);
  await f.api.weekTerms.forWeek(week, { persist: true });
  await f.api.economyService.deposit('kid', { amount: 7, source: 'payout' });
  const before = structuredClone(f.rt.ledger.transactions());
  const savedFiles = files();
  const preview = await f.invoke('get', settlement);
  const sampleClose = { postings: settlementPlan(activeBefore, [], [{ learnerId: 'kid', ruleId: 'pearl-green-week', awardedAmount: 1 }], { kid: 7 }) };
  expect(preview.postings).toEqual(sampleClose.postings);
  expect(preview.postings[0].creditMicros).toBe(700000);
  expect(f.rt.ledger.transactions()).toEqual(before);
  const { ruleset, nextMonday } = await f.invoke('get', rulesPath);
  expect(nextMonday).toBe(next);
  const policy = ruleset.gemLimits[0];
  const draft = draw => ({ rules: ruleset.rules, baseRevision: ruleset.revision, effectiveFrom: next,
    gemLimits: [policy, { ...policy, from: next, draw: { ...policy.draw, slots: 9, ...draw } }] });
  for (const invalid of [{ guaranteed: ['activity-contest:unknown'] }, { guaranteed: ['ring-contest', 'ring-contest'] }, { activityWeights: { 'ring-contest': -1 } },
    { weights: { 'ring-contest': { Diamond: 0 } } }]) {
    await f.call.post(drawPath).send({ doc: draft(invalid) }).expect(400);
    await f.call.put(rulesPath).send({ doc: draft(invalid) }).expect(400);
  }
  const doc = draft({ guaranteed: ['ring-contest'] });
  const proposed = await f.invoke('post', drawPath, drawPath, { doc });
  expect(proposed.contests).toHaveLength(9);
  expect(proposed.contests[0].id).toBe('ring-contest');
  expect((await f.api.earnRulesService.get()).revision).toBe(0);
  expect(files()).toEqual(savedFiles);
  const published = await f.invoke('put', rulesPath, rulesPath, { doc });
  const stale = await f.call.put(rulesPath).send({ doc });
  expect(stale.status).toBe(409);
  expect((await f.api.weekTerms.forWeek(next)).draw).toEqual(proposed.contests);
  expect((await f.invoke('get', drawPath + '?week=' + next)).contests).toEqual(proposed.contests);
  const settings = await f.invoke('get', admin + '/settings');
  const rate = { week: next, silverToGold: 0.2, baseRevision: settings.revision };
  await f.call.put(ratePath).send({ ...rate, week }).expect(409);
  const changed = await f.invoke('put', ratePath, ratePath, rate);
  await f.call.put(ratePath).send(rate).expect(409);
  expect((await f.api.weekTerms.forWeek(next)).silverToGold).toBe(0.2);
  expect((await f.rt.bank.forPerson('kid')).weekTerms.silverToGold).toBe(0.1);
  const activeAfterPublish = await f.api.weekTerms.forWeek(week);
  expect(activeAfterPublish).toEqual(activeBefore);
  await f.invoke('put', ratePath, ratePath, { ...rate, baseRevision: changed.revision, silverToGold: null });
  expect((await f.api.weekTerms.forWeek(next)).silverToGold).toBe(0.1);
  await f.invoke('put', rulesPath, rulesPath, { doc: { ...ruleset, baseRevision: published.revision, effectiveFrom: next } });
  expect((await f.api.weekTerms.forWeek(next)).draw).toHaveLength(14);
  f.grants.push({ id: 'deny.weekly', action: 'admin.economy.write', effect: 'deny', scope: 'household', grantee: { kind: 'account', id: 'parent' } });
  await f.call.get(drawPath).expect(200);
  await f.call.get(settlement).expect(200);
  await f.call.post(drawPath).send({ doc: { ...doc, baseRevision: 2 } }).expect(200);
  await f.call.put(ratePath).send(rate).expect(403);
  await f.call.put(rulesPath).send({ doc }).expect(403);
});

it('keeps legacy draws intact through the household Monday and refuses unguarded Admin writes', async () => {
  const f = await fixture({ timezone: 'America/Los_Angeles' });
  f.actor('parent');
  f.advance(Date.parse('2027-01-04T11:59Z') - Date.parse('2026-11-25T20:00Z'));
  const path = admin + '/earn-rules';
  const { ruleset, nextMonday } = await f.invoke('get', path);
  const rules = ruleset.rules.filter(r => r.id !== 'gem-most-rings');
  await f.call.put(path).send({ doc: { rules } }).expect(400);
  await f.invoke('put', path, path, { doc: { rules, effectiveFrom: nextMonday, baseRevision: 0, users: { kid: { multiplier: 2 } } } });
  expect((await f.api.weekTerms.earningsFor('2026-12-28')).draw).toHaveLength(14);
  expect((await f.api.earnRulesService.get()).users).toEqual({});
  const history = await f.invoke('get', path + '/history');
  expect(history.find(r => r.revision === 0)).toEqual(ruleset);
  await f.call.get(admin + '/settlement/preview').expect(409);
  f.advance(60000);
  expect((await f.api.weekTerms.earningsFor('2027-01-04')).draw).toHaveLength(13);
  expect((await f.api.earnRulesService.get()).users.kid.multiplier).toBe(2);
  expect((await f.api.weekTerms.rulesFor(null)).revision).toBe(1);
  expect((await f.api.weekTerms.earningsFor('2026-12-28')).draw).toHaveLength(14);
});

it('projects the same late and off-roster Silver as the approved close without writing', async () => {
  const f = await fixture({ journal: true, weekly: true, teacher: true });
  f.actor('parent');
  const prior = '2026-12-28', week = '2027-01-04';
  const settings = await f.invoke('get', admin + '/settings');
  await f.call.put(admin + '/settings/weekly-rate').send({ week, silverToGold: 0.2, baseRevision: settings.revision }).expect(200);
  f.advance(7 * 86400000);
  const economy = f.api.economyService;
  await economy.mint('kid', { amount: 10, ruleId: 'lesson', ref: 'old', meta: { earnedWeek: prior } });
  await economy.mint('kid', { amount: 5, ruleId: 'lesson', ref: 'new', meta: { earnedWeek: week } });
  await economy.mint('teacher', { amount: 3, ruleId: 'lesson', ref: 'off', meta: { earnedWeek: week } });
  await economy.deposit('parent', { amount: 30, source: 'payout' });
  const before = structuredClone(f.rt.ledger.transactions());
  const { postings } = await f.invoke('get', admin + '/settlement/preview');
  const silver = postings.filter(row => row.source === 'silver');
  expect(silver.map(row => [row.beneficiary, row.week, row.debit, row.creditMicros])).toEqual([
    ['kid', prior, 10, 1000000], ['kid', week, 5, 1000000], ['teacher', week, 3, 600000],
  ]);
  expect(f.rt.ledger.transactions()).toEqual(before);
  f.advance(5 * 86400000);
  const { WeekCloseService } = await import('./server/application/WeekCloseService.mjs');
  const service = new WeekCloseService({
    economy, config: f.api.configProjection, weekTerms: f.api.weekTerms, listUsers: () => f.api.configProjection.users(), logger,
    payout: { currentStudyDay: () => '2027-01-11', settleAll: async () => ({ learners: [{ learnerId: 'kid' }, { learnerId: 'other' }] }) },
  });
  await service.close({ weekId: week });
  for (const id of ['kid', 'teacher', 'parent']) {
    const micros = silver.filter(row => row.beneficiary === id).reduce((sum, row) => sum + row.creditMicros, 0);
    expect((await economy.peekBalance(id)).gold).toBe(micros / 1e6);
  }
});

it('shares the disputed result across the signed peer and parent routes', async () => {
  const f = await fixture();
  const week = '2026-11-23';
  const review = { key: 'original', person: 'other', week, ruleId: 'reflex', score: 17, state: 'pending' };
  const line = { review, kind: 'activity-contest', match: { activity: 'reflex-streak' }, evidence: [{ score: 17, unit: 'hits' }] };
  f.rt.bind({ weekTerms: { currentWeek: () => week, closeMs: () => Date.parse('2026-11-30'),
    earningsFor: async () => ({ rules: { rules: [{ id: 'reflex', kind: line.kind, requiresApproval: true }] } }) } });
  f.rt.bindAdmin({ earningsPreview: { roster: async () => ({ learners: [{ learnerId: 'other', lines: [line] }] }) } });
  const path = economy + '/reviews';
  const list = async (client, scenario, status) => {
    const url = path + '?context=fitness';
    await client.invoke('head', url, path, undefined, status, scenario);
    return client.invoke('get', url, path, undefined, status, scenario);
  };
  expect(await f.invoke('get', path + '?context=piano')).toEqual({ reviews: [] });
  const { reviews } = await list(f, 'positive', 200);
  expect(reviews).toMatchObject([{ learner: 'other', score: 17 }]);
  const [{ id }] = reviews;
  const decide = (client, context, status, scenario) => client.invoke('post', path + '/' + id, path + '/{id}',
    { context, action: 'challenge' }, status, scenario);
  const resolve = (status, scenario) => f.invoke('post', admin + '/waiting/results/' + id + '/deadlock',
    admin + '/waiting/results/{id}/deadlock', { participants: ['other', 'kid'] }, status, scenario);
  f.actor(null);
  await list(f, 'invalid-context', 401);
  await decide(f, 'fitness', 401, 'invalid-context');
  await resolve(401, 'invalid-context');
  f.actor('kid');
  f.membership(false);
  await list(f, 'denied', 403);
  f.membership(true);
  await decide(f, 'piano', 409);
  f.actor('other');
  await decide(f, 'fitness', 403, 'denied');
  f.actor('kid');
  expect(await decide(f, 'fitness', 200, 'positive')).toEqual({ state: 'disputed' });
  review.state = 'disputed';
  await resolve(403, 'denied');
  f.actor('parent');
  vi.spyOn(f.rt.reviews, 'deadlock').mockRejectedValueOnce(Object.assign(new Error('Unavailable'), { code: 'ADMIN_UNAVAILABLE' }));
  expect(await resolve(503, 'unavailable')).toMatchObject({ code: 'ADMIN_UNAVAILABLE' });
  expect(await resolve(200, 'positive')).toMatchObject({ state: 'disqualified' });

  const offline = await fixture({ withoutReviews: true });
  await list(offline, 'unavailable', 503);
  await decide(offline, 'fitness', 503, 'unavailable');
});

it('confirms each child review step with the matching fingerprint through the Bank', async () => {
  const f = await fixture();
  const week = '2026-11-23';
  const review = { key: 'original', person: 'other', week, ruleId: 'reflex', score: 17, state: 'pending' };
  const line = { review, kind: 'activity-contest', match: { activity: 'reflex-streak' }, evidence: [{ score: 17, unit: 'hits' }] };
  f.rt.bind({ weekTerms: { currentWeek: () => week, closeMs: () => Date.parse('2026-11-30'),
    earningsFor: async () => ({ rules: { rules: [{ id: 'reflex', kind: line.kind, requiresApproval: true }] } }) } });
  f.rt.bindAdmin({ earningsPreview: { roster: async () => ({ learners: [{ learnerId: 'other', lines: [line] }] }) } });
  const open = (action, details) => f.invoke('post', market + '/intents', market + '/intents',
    { owner: 'kid', action, details: { context: 'earnings', ...details }, offer: null, currency: null });
  const poll = intent => f.invoke('get', market + '/intents/' + intent.id, market + '/intents/{id}');
  const list = await open('review-list');
  expect((await poll(list)).result).toBeUndefined();
  await f.rt.intents.scan(list.id, { person: 'kid' });
  const { result: { reviews: [{ id }] } } = await poll(list);
  const decision = await open('review-result', { id, action: 'vouch' });
  await f.rt.intents.scan(decision.id, { person: 'other' });
  expect((await poll(decision)).state).toBe('open');
  await f.rt.intents.scan(decision.id, { person: 'kid' });
  expect(await poll(decision)).toMatchObject({ state: 'done', result: { state: 'approved' } });
});
