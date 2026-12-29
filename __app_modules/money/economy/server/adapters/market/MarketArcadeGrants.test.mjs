// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { makeMarket } from '../../testing/marketTestkit.mjs';
import { IntentService } from '../../application/market/IntentService.mjs';
import { MarketArcadeGrants } from './MarketArcadeGrants.mjs';
import { EnforceArcadeGameBudget } from '../../../../../games/arcade/server/application/usecases/EnforceArcadeGameBudget.mjs';
import { CompositeArcadeGameTimeGrants } from '../../../../../games/arcade/server/adapters/CompositeArcadeGameTimeGrants.mjs';

const people = { isKnown: () => true, parents: () => ['mom'] };

async function setup(extra = {}) {
  const m = makeMarket({ arcade: { product: 'game-time', unpaid: 'stop' }, ...extra });
  const intents = new IntentService({ ledger: m.ledger, market: m.market, money: m.money, savings: m.savings, people });
  const bridge = new MarketArcadeGrants({ market: m.market, intents, getConfig: () => m.ledger.config(), isAdmin: async (u) => u === 'mom' });
  await m.fund('k1', 'silver', 30);
  const quote = await m.market.quote('k1', 'block', 'silver');
  await m.market.purchase({ person: 'k1', quote, intentId: 'p1', authorizedBy: { kind: 'fingerprint', person: 'k1' } });
  return { ...m, intents, bridge };
}
const session = (o = {}) => ({ id: 's1', deviceId: 'livingroom-tv', playedMs: 0, userId: null, isEnded: () => false, end() {}, ...o });

describe('market arcade grants', () => {
  it('unpaid play on an enforced device gets nothing; admins are unlimited', async () => {
    const t = await setup();
    expect(await t.bridge.forSession(session())).toMatchObject({ grantedMs: 0, grantRef: 'unpaid' });
    expect(await t.bridge.forSession(session({ userId: 'mom' }))).toEqual({ grantedMs: null, grantRef: 'admin' });
  });
  it('a remote-start at the reader opens the grant on that device; play burns time; a game switch continues it', async () => {
    const t = await setup();
    const i = await t.intents.create({ owner: 'k1', action: 'remote-start', details: { product: 'game-time', device: 'livingroom-tv' } });
    await t.intents.scan(i.id, { person: 'k1' });
    let g = await t.bridge.forSession(session({ playedMs: 0 }));
    expect(g).toMatchObject({ grantedMs: 600000, ladderMs: [180000, 60000] });
    g = await t.bridge.forSession(session({ playedMs: 4 * 60000 }));
    expect(g.grantedMs).toBe(600000);
    await t.bridge.sessionEnded(session({ playedMs: 4 * 60000 }));
    g = await t.bridge.forSession(session({ id: 's2', playedMs: 60000 }));
    expect(g.grantedMs).toBe(60000 + 5 * 60000);
    expect(t.market.available('k1', 'game-time')).toBe(5);
  });
  it('drives the real arcade enforcer: warns at the configured rungs once each, then stops', async () => {
    const t = await setup();
    const i = await t.intents.create({ owner: 'k1', action: 'remote-start', details: { device: 'livingroom-tv' } });
    await t.intents.scan(i.id, { person: 'k1' });
    const said = []; const stopped = [];
    const enforcer = new EnforceArcadeGameBudget({
      grants: t.bridge,
      terminator: { endPlay: async (d) => { stopped.push(d); return { ok: true }; } },
      speaker: { say: async (_d, text) => said.push(text) },
      sessions: { save: async () => {} },
      logger: { info() {}, warn() {}, error() {}, debug() {} },
    });
    for (const min of [0, 6, 7.5, 9.2, 9.5, 10]) await enforcer.progress(session({ playedMs: min * 60000 }));
    expect(said).toEqual(['3 minutes of arcade time left. Please save your game.', '1 minute of arcade time left. Please save your game.', 'Arcade time is over.']);
    expect(stopped).toEqual(['livingroom-tv']);
    expect(t.market.available('k1', 'game-time')).toBe(0);
    expect(t.market.openGrants()).toHaveLength(0);
  });
  it('a self-metered grant (the browser emulator) is not enforced by the arcade', async () => {
    const t = await setup();
    await t.market.openGrant({ product: 'game-time', device: 'garage-tv', consumer: 'arcade', participants: ['k1'], meter: 'self' });
    expect(await t.bridge.forSession(session({ deviceId: 'garage-tv' }))).toMatchObject({ grantedMs: null });
  });
  it('mayStart: refuses a launch with no time on the device; a remote-start, family time or an admin allows it; nothing opens', async () => {
    const t = await setup();
    expect(await t.bridge.mayStart({ deviceId: 'livingroom-tv' })).toEqual({ allowed: false, reason: 'no_play_time' });
    expect(await t.bridge.mayStart({ deviceId: 'livingroom-tv', userId: 'mom' })).toEqual({ allowed: true, via: 'admin' });
    const i = await t.intents.create({ owner: 'k1', action: 'remote-start', details: { product: 'game-time', device: 'livingroom-tv' } });
    await t.intents.scan(i.id, { person: 'k1' });
    expect(await t.bridge.mayStart({ deviceId: 'livingroom-tv' })).toEqual({ allowed: true, via: 'remote-start' });
    expect(t.market.openGrants({ product: 'game-time' })).toHaveLength(0);
    expect(await t.bridge.mayStart({ deviceId: 'office-tv' })).toMatchObject({ allowed: false });
    await t.market.openGrant({ product: 'game-time', device: 'office-tv', consumer: 'arcade', participants: ['mom'], unlimited: true });
    expect(await t.bridge.mayStart({ deviceId: 'office-tv' })).toEqual({ allowed: true, via: 'grant' });
  });
  it('mayStart has no opinion when unpaid play is allowed or the market is not live', async () => {
    const t = await setup({ arcade: { product: 'game-time', unpaid: 'allow' } });
    expect(await t.bridge.mayStart({ deviceId: 'livingroom-tv' })).toBeNull();
    const off = new MarketArcadeGrants({ market: t.market, intents: t.intents, getConfig: () => ({ valid: true, config: { ...t.ledger.config().config, mode: 'off' } }) });
    expect(await off.mayStart({ deviceId: 'livingroom-tv' })).toBeNull();
  });
});

// J15-E: the offset between an arcade session's own cumulative play and the
// paid sitting's is kept with the grant, so a new adapter over the same store
// (a restart) reads the same figure.
describe('J15-E paid time across a restart', () => {
  const restart = (t) => new MarketArcadeGrants({ market: t.market, intents: t.intents, getConfig: () => t.ledger.config(), isAdmin: async (u) => u === 'mom' });
  const playedOf = (t, id) => t.market.grant(id).participants.map((p) => p.playedMs);
  async function started(t, device = 'livingroom-tv') {
    const i = await t.intents.create({ owner: 'k1', action: 'remote-start', details: { product: 'game-time', device } });
    await t.intents.scan(i.id, { person: 'k1' });
    return (await t.bridge.forSession(session({ playedMs: 0 }))).grantRef;
  }

  it('the same session after a restart: 60,000 then 61,000 is 61,000, not 121,000', async () => {
    const t = await setup();
    const grantId = await started(t);
    await t.bridge.forSession(session({ playedMs: 60000 }));
    expect(playedOf(t, grantId)).toEqual([60000]);
    const after = restart(t);
    const g = await after.forSession(session({ playedMs: 61000 }));
    expect(playedOf(t, grantId)).toEqual([61000]);
    expect(g.grantedMs).toBe(600000); // ten minutes in all, as before the restart
    expect(t.market.available('k1', 'game-time')).toBe(9);
  });

  it('a switch to a new game keeps counting, before and after a restart', async () => {
    const t = await setup();
    const grantId = await started(t);
    await t.bridge.forSession(session({ playedMs: 4 * 60000 }));
    await t.bridge.sessionEnded(session({ playedMs: 4 * 60000 }));
    await t.bridge.forSession(session({ id: 's2', playedMs: 0 }));
    await t.bridge.forSession(session({ id: 's2', playedMs: 60000 }));
    expect(playedOf(t, grantId)).toEqual([5 * 60000]);
    const after = restart(t);
    const g = await after.forSession(session({ id: 's2', playedMs: 90000 }));
    expect(playedOf(t, grantId)).toEqual([4 * 60000 + 90000]);
    expect(g.grantedMs).toBe(90000 + 4.5 * 60000);
    expect(t.market.grant(grantId).sessions).toMatchObject({ s1: { offsetMs: 0 }, s2: { offsetMs: 4 * 60000 } });
  });

  it('the same report twice charges once, on the old adapter and on a new one', async () => {
    const t = await setup();
    const grantId = await started(t);
    await t.bridge.forSession(session({ playedMs: 2 * 60000 }));
    await t.bridge.forSession(session({ playedMs: 2 * 60000 }));
    await restart(t).forSession(session({ playedMs: 2 * 60000 }));
    expect(playedOf(t, grantId)).toEqual([2 * 60000]);
    expect(t.market.available('k1', 'game-time')).toBe(8);
  });

  it('the session ending after a restart still reports to its grant, and an expiry closes it', async () => {
    const t = await setup();
    const grantId = await started(t);
    await t.bridge.forSession(session({ playedMs: 60000 }));
    const after = restart(t);
    await after.sessionEnded(session({ playedMs: 150000 }));
    expect(playedOf(t, grantId)).toEqual([150000]);
    expect(t.market.grant(grantId).state).toBe('open');
    await restart(t).sessionEnded(session({ playedMs: 150000 }), { reason: 'expired' });
    expect(t.market.grant(grantId)).toMatchObject({ state: 'closed', closeReason: 'expired' });
  });

  it('a self-metered grant is still left alone after a restart: nothing is reported for it', async () => {
    const t = await setup();
    const { grant } = await t.market.openGrant({ product: 'game-time', device: 'garage-tv', consumer: 'arcade', participants: ['k1'], meter: 'self' });
    const s = session({ id: 'g1', deviceId: 'garage-tv', playedMs: 5 * 60000 });
    expect(await t.bridge.forSession(s)).toEqual({ grantedMs: null, grantRef: grant.id });
    expect(await restart(t).forSession(s)).toEqual({ grantedMs: null, grantRef: grant.id });
    expect(playedOf(t, grant.id)).toEqual([0]);
    expect(t.market.grant(grant.id).sessions).toEqual({});
  });

  it('a grant from an older build, mid-game with its offset lost: the session is taken up at the sitting\'s total, never above it', async () => {
    const t = await setup();
    // As an older build stored it: opened by s1, no session offsets, 5 minutes counted,
    // of which the running game s2 (started after a switch) had played 60,000 ms.
    const { grant } = await t.market.openGrant({ product: 'game-time', device: 'livingroom-tv', consumer: 'arcade', participants: ['k1'], sessionRef: 's1' });
    await t.market.reportUsage(grant.id, { observedPlayingMs: 5 * 60000 });
    await t.store.updateState('grants', (s) => { const { sessions: _none, ...old } = s[grant.id]; return { ...s, [grant.id]: old }; });
    const warned = [];
    const after = new MarketArcadeGrants({ market: t.market, intents: t.intents, getConfig: () => t.ledger.config(), logger: { warn: (e, d) => warned.push([e, d]), info() {} } });
    await after.forSession(session({ id: 's2', playedMs: 61000 }));
    expect(playedOf(t, grant.id)).toEqual([5 * 60000]); // not 5 min + 61 s
    await after.forSession(session({ id: 's2', playedMs: 91000 }));
    expect(playedOf(t, grant.id)).toEqual([5 * 60000 + 30000]);
    expect(warned).toEqual([['economy.arcade.session-adopted', { grant: grant.id, session: 's2', sittingMs: 5 * 60000, sessionPlayedMs: 61000, offsetMs: 5 * 60000 - 61000 }]]);
    // The session that opened such a grant resumes at its own figure.
    const t2 = await setup();
    const o = await t2.market.openGrant({ product: 'game-time', device: 'livingroom-tv', consumer: 'arcade', participants: ['k1'], sessionRef: 's1' });
    await t2.market.reportUsage(o.grant.id, { observedPlayingMs: 60000 });
    await t2.store.updateState('grants', (s) => { const { sessions: _none, ...old } = s[o.grant.id]; return { ...s, [o.grant.id]: old }; });
    await restart(t2).forSession(session({ playedMs: 61000 }));
    expect(playedOf(t2, o.grant.id)).toEqual([61000]);
  });
});

// IF13.4: an invalid market config abstains and local time applies; a market
// that fails does not hand the session to local time.
describe('IF13.4 the market in front of the local grant ledger', () => {
  const LOCAL = { grantedMs: 20 * 60000, grantRef: 'ledger:k1:2026-11-25' };
  const local = () => { const l = { calls: 0, forSession: async () => { l.calls += 1; return LOCAL; } }; return l; };

  it('an invalid market config abstains: the local ledger is asked and answers', async () => {
    const t = await setup();
    const invalid = new MarketArcadeGrants({ market: t.market, intents: t.intents, getConfig: () => ({ valid: false, config: t.ledger.config().config }) });
    const fallback = local();
    const grants = new CompositeArcadeGameTimeGrants({ primary: invalid, fallback });
    expect(await grants.forSession(session({ playedMs: 60000 }))).toEqual(LOCAL);
    expect(fallback.calls).toBe(1);
    expect(await grants.mayStart({ deviceId: 'livingroom-tv' })).toBeNull();
  });

  it('a market that fails is not abstention: the error is passed on and the local ledger is not asked', async () => {
    const t = await setup();
    const failing = { ...t.market, ledger: t.market.ledger, openGrants: () => { throw new Error('grants.yml cannot be read'); } };
    const broken = new MarketArcadeGrants({ market: failing, intents: t.intents, getConfig: () => t.ledger.config() });
    const fallback = local();
    const grants = new CompositeArcadeGameTimeGrants({ primary: broken, fallback });
    await expect(grants.forSession(session({ playedMs: 60000 }))).rejects.toThrow('grants.yml cannot be read');
    expect(fallback.calls).toBe(0);
  });

  it('unpaid play the market stops is a denial: one source asked', async () => {
    const t = await setup();
    const fallback = local();
    const grants = new CompositeArcadeGameTimeGrants({ primary: t.bridge, fallback });
    expect(await grants.forSession(session())).toMatchObject({ grantedMs: 0, grantRef: 'unpaid' });
    expect(await grants.forSession(session({ userId: 'mom' }))).toEqual({ grantedMs: null, grantRef: 'admin' });
    expect(fallback.calls).toBe(0);
  });
});
