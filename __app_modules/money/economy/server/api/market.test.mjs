// @vitest-environment node
import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { makeMarket } from '../testing/marketTestkit.mjs';
import { IntentService } from '../application/market/IntentService.mjs';
import { BankReadModel } from '../application/market/BankReadModel.mjs';
import { MarketJobs } from '../application/market/MarketJobs.mjs';
import { createMarketRouter } from './market.mjs';

function app(cfg = {}) {
  const m = makeMarket({ transfers: { enabled: true, currencies: ['silver'] }, ...cfg });
  const people = { isKnown: (id) => ['k1', 'k2', 'mom'].includes(id), parents: () => ['mom'], isParent: (id) => id === 'mom', list: () => ['k1', 'k2', 'mom'], profile: (id) => ({ id, name: id.toUpperCase() }) };
  const intents = new IntentService({ ledger: m.ledger, market: m.market, money: m.money, savings: m.savings, people, events: m.events });
  const bank = new BankReadModel({ ledger: m.ledger, market: m.market, money: m.money, savings: m.savings, intents, people });
  const jobs = new MarketJobs({ ledger: m.ledger, market: m.market, money: m.money, savings: m.savings, intents });
  const approverCheck = async (id) => { const i = id && intents.get(id); return i?.state === 'done' && people.isParent(i.owner) ? i.owner : null; };
  const a = express();
  a.use(express.json());
  a.use('/m', createMarketRouter({ market: m.market, money: m.money, savings: m.savings, intents, bank, ledger: m.ledger, jobs, approverCheck }));
  return { ...m, intents, http: request(a) };
}
const flush = () => new Promise((r) => setTimeout(r, 30));

describe('market API', () => {
  it('bank → intent → fingerprint → time; then a grant from an identify intent', async () => {
    const t = app();
    await t.fund('k1', 'silver', 30);
    const bank = await t.http.get('/m/people/k1/bank').expect(200);
    expect(bank.body).toMatchObject({ balances: { silver: 30 }, catalogue: [{ offer: 'block', outcome: 'allow' }] });
    const intent = await t.http.post('/m/intents').send({ owner: 'k1', action: 'purchase', offer: 'block', currency: 'silver' }).expect(200);
    expect(intent.body.state).toBe('open');
    t.intents.onMatched({ userId: 'k1' });
    await flush();
    expect((await t.http.get(`/m/intents/${intent.body.id}`)).body.state).toBe('done');
    const id = (await t.http.post('/m/intents').send({ owner: 'k1', action: 'identify' })).body.id;
    await t.http.post('/m/grants').send({ intentId: id, product: 'game-time', device: 'tv', consumer: 'arcade' }).expect(403);
    t.intents.onMatched({ userId: 'k1' }); await flush();
    const g = await t.http.post('/m/grants').send({ intentId: id, product: 'game-time', device: 'tv', consumer: 'arcade' }).expect(200);
    expect(g.body.remainingMs).toBe(600000);
    const u = await t.http.post(`/m/grants/${g.body.id}/usage`).send({ observedPlayingMs: 8 * 60000 }).expect(200);
    expect(u.body).toMatchObject({ action: 'warn', say: 'three' });
    await t.http.post(`/m/grants/${g.body.id}/close`).send({ observedPlayingMs: 8 * 60000 }).expect(200);
    expect((await t.http.get('/m/people/k1/bank')).body.products['game-time'].available).toBe(2);
  });
  it('refusals carry status and code; parent routes need a parent', async () => {
    const t = app();
    const r = await t.http.post('/m/intents').send({ owner: 'k1', action: 'transfer', details: { to: 'k2', currency: 'silver', amount: 5 } });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('POLICY_REFUSED');
    await t.http.get('/m/parent/overview').expect(403);
    const p = (await t.http.post('/m/intents').send({ owner: 'mom', action: 'identify' })).body.id;
    t.intents.onMatched({ userId: 'mom' }); await flush();
    const ov = await t.http.get(`/m/parent/overview?parentIntentId=${p}`).expect(200);
    expect(ov.body.valid).toBe(true);
    // Every child, including one with no coins yet; never a parent.
    expect(ov.body.roster.map((r) => r.person)).toEqual(['k1', 'k2']);
    await t.http.post('/m/parent/switches').send({ parentIntentId: p, spending_paused: true }).expect(200);
    const q = await t.http.post('/m/intents').send({ owner: 'k1', action: 'purchase', offer: 'block', currency: 'silver' });
    expect(q.status).toBe(409);
  });
});

describe('Arcade Silver confirmation', () => {
  const ask = { person: 'k1', arcade: true, currency: 'silver' };
  const buy = ({ amount, units, expiresAt }) => ({ owner: 'k1', action: 'purchase', offer: 'block',
    currency: 'silver', details: { arcadeQuote: { amount, units, expiresAt } } });
  it('selects a real package, honors personal prices and rejects changed prices on scan', async () => {
    const t = app({ metered: { silver_per_15_minutes: { k1: 6 } } });
    await t.fund('k1', 'silver', 30);
    const q = (await t.http.post('/m/quotes').send(ask).expect(200)).body;
    expect(q).toMatchObject({ offer: 'block', units: 10, amount: 4 });
    expect((await t.http.post('/m/quotes').send({ ...ask, person: 'k2' })).body.amount).toBe(10);
    expect(t.market.openGrants({})).toHaveLength(0);
    const intent = (await t.http.post('/m/intents').send(buy(q)).expect(200)).body;
    t.setConfig({ metered: { silver_per_15_minutes: { k1: 9 } } });
    t.intents.onMatched({ userId: 'k1' });
    await expect.poll(() => t.intents.get(intent.id).state).toBe('failed');
    expect(t.intents.get(intent.id).error.code).toBe('QUOTE_EXPIRED');
    expect(t.market.spendable('k1', 'silver')).toBe(30);
    await t.http.post('/m/intents').send(buy(q)).expect(409);
  });
  it('rejects a short balance before opening or after a competing confirmed purchase', async () => {
    const t = app();
    const q = await t.market.arcadeQuote('k1');
    await t.http.post('/m/intents').send(buy(q)).expect(402);
    await t.fund('k1', 'silver', 10);
    const intent = (await t.http.post('/m/intents').send(buy(q)).expect(200)).body;
    await t.market.purchase({ person: 'k1', quote: q, intentId: 'other', authorizedBy: { kind: 'fingerprint', person: 'k1' } });
    t.intents.onMatched({ userId: 'k1' });
    await expect.poll(() => t.intents.get(intent.id).error?.code).toBe('UNAFFORDABLE');
    expect(t.market.available('k1', 'game-time')).toBe(10);
  });
  it('refuses stale quotes before opening and preserves the original expiry through confirmation', async () => {
    const t = app({ quote_ttl_ms: 1000 });
    await t.fund('k1', 'silver', 30);
    const q = await t.market.quote('k1', 'block', 'silver');
    t.clock.now += 900;
    const intent = (await t.http.post('/m/intents').send(buy(q)).expect(200)).body;
    expect(intent.quote.expiresAt).toBe(q.expiresAt);
    t.clock.now += 100;
    await t.http.post('/m/intents').send(buy(q)).expect(409);
    t.intents.onMatched({ userId: 'k1' });
    await expect.poll(() => t.intents.get(intent.id).error?.code).toBe('QUOTE_EXPIRED');
  });
});
