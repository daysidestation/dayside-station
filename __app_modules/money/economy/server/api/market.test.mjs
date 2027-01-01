// @vitest-environment node
import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { makeMarket } from '../testing/marketTestkit.mjs';
import { IntentService } from '../application/market/IntentService.mjs';
import { BankReadModel } from '../application/market/BankReadModel.mjs';
import { MarketJobs } from '../application/market/MarketJobs.mjs';
import { MarketCalendar } from '../adapters/market/MarketCalendar.mjs';
import { createMarketRouter } from './market.mjs';

function app(cfg = {}) {
  const isKnown = (id) => ['k1', 'k2', 'mom'].includes(id);
  const m = makeMarket({ transfers: { enabled: true, currencies: ['silver'] }, ...cfg }, { members: { isKnown } });
  const people = { isKnown, parents: () => ['mom'], isParent: (id) => id === 'mom', list: () => ['k1', 'k2', 'mom'], profile: (id) => ({ id, name: id.toUpperCase() }) };
  const intents = new IntentService({ ledger: m.ledger, market: m.market, money: m.money, savings: m.savings, people, events: m.events });
  const bank = new BankReadModel({ ledger: m.ledger, market: m.market, money: m.money, savings: m.savings, intents, people,
    calendar: new MarketCalendar({ timezone: 'America/Los_Angeles', getConfig: () => m.ledger.config() }) });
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

describe('Gold withdrawals with a simulated printer', () => {
  const rates = value => ({ gt: { kind: 'fixed', value: 1 }, gtg: { kind: 'fixed', value } });
  async function funded() {
    const t = app({ quote_ttl_ms: 1000, price_sources: rates(0.1),
      cash_out: { enabled: true, currency: 'gold', rate: { source: 'gtg' }, tranches: ['earned'],
        min_usd: 1, certificate: { expires: '60d', printer: 'simulated' } } });
    await t.fund('k1', 'gold', 50);
    const { body: q } = await t.http.get('/m/cash-out/quote?person=k1&coins=35').expect(200);
    const open = () => t.http.post('/m/intents').send({ owner: 'k1', action: 'cash-out',
      details: { coins: 35, cashOutQuote: { currency: q.currency, usd: q.usd, usdPerCoin: q.usdPerCoin, expiresAt: q.expiresAt } } });
    return { ...t, open };
  }
  async function scan(t, id, owner, state = 'done') {
    t.intents.onMatched({ userId: owner });
    await expect.poll(() => t.intents.get(id).state).toBe(state);
    return t.intents.get(id);
  }
  it.each(['expired', 'repriced'])('rejects a quote %s before opening or at fingerprint confirmation', async reason => {
    const t = await funded();
    const { body: intent } = await t.open().expect(200);
    if (reason === 'expired') t.clock.now += 1000;
    else t.setConfig({ price_sources: rates(0.2) });
    expect((await scan(t, intent.id, 'k1', 'failed')).error.code).toBe('QUOTE_EXPIRED');
    expect((await t.open().expect(409)).body.code).toBe('QUOTE_EXPIRED');
    expect(t.market.spendable('k1', 'gold')).toBe(50);
    expect(t.printed).toHaveLength(0);
  });
  it('refunds a failed first print once and rejects a second fingerprint', async () => {
    const t = await funded();
    t.printer.ok = false;
    const { body: intent } = await t.open().expect(200);
    expect((await scan(t, intent.id, 'k1', 'failed')).error.code).toBe('PRINT_FAILED');
    expect(t.intents.onMatched({ userId: 'k1' })).toBe(false);
    expect(t.market.spendable('k1', 'gold')).toBe(50);
    expect(t.ledger.transactions().filter(x => x.type === 'cash-out-void')).toHaveLength(1);
  });
  it('keeps current savings separate from weekly transactions and reverses a mistaken payout once', async () => {
    const t = await funded();
    t.clock.now += 7 * 86400000;
    await t.fund('k1', 'gold', 3);
    const { body: bank } = await t.http.get('/m/people/k1/bank').expect(200);
    expect(bank.balances.gold).toBe(53);
    expect(t.market.spendable('k1', 'gold')).toBe(53);
    expect(bank.statement.rows.earned.gold).toBe(3);
    expect(bank.history.map(h => h.weekEnding)).toEqual(['2026-12-06', '2026-11-29']);
    const path = '/m/parent/reverse/' + bank.history[0].id;
    await t.http.post(path).send({}).expect(403);
    const { body: parent } = await t.http.post('/m/intents').send({ owner: 'mom', action: 'identify' }).expect(200);
    await scan(t, parent.id, 'mom');
    const proof = { parentIntentId: parent.id, note: 'Mistaken award' };
    await t.http.post(path).send(proof).expect(200);
    await t.http.post(path).send(proof).expect(200);
    expect(t.ledger.transactions().filter(x => x.type === 'reversal')).toHaveLength(1);
    expect(t.market.spendable('k1', 'gold')).toBe(50);
  });
  it('uses the same voucher QR for a copy and settles only once on simultaneous scans', async () => {
    const t = app({ policies: [], products: { treat: { kind: 'voucher', voucher: { title: 'A treat', printer: 'simulated' } } },
      offers: { treat: { product: 'treat', price: { silver: { amount: 2 } } } } });
    await t.fund('k1', 'silver', 5);
    const { body: buy } = await t.http.post('/m/intents').send({ owner: 'k1', action: 'purchase', offer: 'treat', currency: 'silver' }).expect(200);
    const { result: { voucher } } = await scan(t, buy.id, 'k1');
    const { body: parent } = await t.http.post('/m/intents').send({ owner: 'mom', action: 'identify' }).expect(200);
    await scan(t, parent.id, 'mom');
    const proof = { parentIntentId: parent.id };
    await t.http.post('/m/parent/reprint/' + voucher.id).send(proof).expect(200);
    expect(t.printed).toHaveLength(2);
    expect(t.printed[1]).toEqual(t.printed[0]);
    const replies = await Promise.all(t.printed.map(job => t.http.post('/m/parent/redeem')
      .send({ ...proof, token: job.lines.find(line => line.style === 'qr').text })));
    expect(replies.map(r => r.status).sort()).toEqual([200, 409]);
    expect(t.ledger.transactions().filter(x => x.type === 'settle')).toHaveLength(1);
    expect(t.market.spendable('k1', 'silver')).toBe(3);
  });
  it('Redeem once and reprint the same certificate', async () => {
    const t = await funded();
    const { body: intent } = await t.open().expect(200);
    const { result: { certificate } } = await scan(t, intent.id, 'k1');
    const token = 'dsx:certificate:' + certificate.id;
    const original = t.printed[0];
    expect(original.opts).toMatchObject({ id: certificate.id, printer: 'simulated', note: {
      personName: 'Name-k1', issuedAt: '2026-11-25T20:00:00.000Z', expiresAt: '2027-01-24T20:00:00.000Z',
      amount: { coins: 35, currency: 'gold', usd: 3.5, usdPerCoin: 0.1 } } });
    expect(original.lines).toContainEqual({ style: 'qr', text: token });
    const path = '/m/parent/reprint/' + certificate.id;
    await t.http.post(path).send({}).expect(403);
    await t.http.post('/m/parent/redeem').send({ token }).expect(403);
    const { body: parent } = await t.http.post('/m/intents').send({ owner: 'mom', action: 'identify' }).expect(200);
    await scan(t, parent.id, 'mom');
    const proof = { parentIntentId: parent.id };
    t.printer.ok = false;
    await t.http.post(path).send(proof).expect(502);
    expect(t.market.spendable('k1', 'gold')).toBe(15);
    t.printer.ok = true;
    t.clock.now += 2000;
    const { body: reprint } = await t.http.post(path).send(proof).expect(200);
    expect(reprint.certificate.id).toBe(certificate.id);
    expect(t.printed).toEqual([original, original]);
    expect(t.money.instruments()[certificate.id].reprints).toMatchObject([
      { parent: 'mom', ok: false }, { parent: 'mom', ok: true, at: '2026-11-25T20:00:02.000Z' }]);
    const scans = await Promise.all(t.printed.map(job => t.http.post('/m/parent/redeem')
      .send({ ...proof, token: job.lines.find(line => line.style === 'qr').text })));
    expect(scans.map(r => r.status).sort()).toEqual([200, 409]);
    expect(scans.find(r => r.status === 409).body.code).toBe('ALREADY_REDEEMED');
    await t.http.post(path).send(proof).expect(409);
    const journal = t.ledger.transactions();
    const holds = journal.filter(x => x.type === 'cash-out-hold');
    expect(holds).toHaveLength(1);
    expect(journal.filter(x => x.type === 'cash-out-redeem')).toHaveLength(1);
    await t.http.post('/m/parent/reverse/' + holds[0].id).send(proof).expect(409);
    expect(t.market.spendable('k1', 'gold')).toBe(15);
  });
});

describe('parent writes accept only what they name', () => {
  async function parent(t) {
    const id = (await t.http.post('/m/intents').send({ owner: 'mom', action: 'identify' })).body.id;
    t.intents.onMatched({ userId: 'mom' }); await flush();
    return id;
  }
  it('refuses a free grant for an unknown person or product, or without a positive amount', async () => {
    const t = app();
    const parentIntentId = await parent(t);
    const good = { parentIntentId, person: 'k1', product: 'game-time', units: 10 };
    for (const bad of [{ units: -5 }, { units: 'lots' }, { units: 0 }, { person: 'ghost' }, { person: undefined }, { product: 'ponies' }, { product: 'constructor' }]) {
      const r = await t.http.post('/m/parent/free-grant').send({ ...good, ...bad });
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(r.status).toBeLessThan(500);
    }
    expect(t.ledger.store.readState('overrides') ?? {}).toEqual({});
    await t.http.post('/m/parent/free-grant').send(good).expect(200);
  });
  it('stores only household switches, as true or false', async () => {
    const t = app();
    const parentIntentId = await parent(t);
    for (const bad of [{ note: 'x' }, { spending_paused: 'false' }, {}]) {
      await t.http.post('/m/parent/switches').send({ parentIntentId, ...bad }).expect(400);
    }
    const ok = await t.http.post('/m/parent/switches').send({ parentIntentId, travel: true }).expect(200);
    expect(ok.body).toMatchObject({ travel: true, _at: new Date(t.ledger.now()).toISOString() });
    expect(ok.body.note).toBeUndefined();
  });
});
