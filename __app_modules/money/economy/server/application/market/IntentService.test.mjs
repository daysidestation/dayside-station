// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { makeMarket } from '../../testing/marketTestkit.mjs';
import { IntentService } from './IntentService.mjs';
import { walletId } from '../../domain/market/journal.mjs';

const people = { isKnown: (id) => ['a', 'b', 'p'].includes(id), parents: () => ['p'] };
const flush = () => new Promise((r) => setTimeout(r, 30));

function setup(cfg = {}) {
  const m = makeMarket({ transfers: { enabled: true, currencies: ['silver'] }, ...cfg });
  let n = 0;
  const intents = new IntentService({ ledger: m.ledger, market: m.market, money: m.money, savings: m.savings, people, events: m.events, newId: () => `int_${++n}` });
  return { ...m, intents };
}

describe('IntentService', () => {
  it('a purchase waits for the right finger and runs once', async () => {
    const m = setup();
    await m.fund('a', 'silver', 30);
    const quote = await m.market.quote('a', 'block', 'silver');
    const i = await m.intents.create({ owner: 'a', action: 'purchase', quote });
    expect(m.intents.onMatched({ userId: 'b' })).toBe(false);
    expect(m.intents.onMatched({ userId: 'a' })).toBe(true);
    await flush();
    expect(m.intents.get(i.id)).toMatchObject({ state: 'done', result: { entitlement: { remaining: 10 } } });
    expect(m.ledger.balance(walletId('a', 'silver'))).toBe(20);
    expect(m.intents.onMatched({ userId: 'a' })).toBe(false);
  });
  it('a transfer needs both fingers in order; a wrong finger is reported, not fatal', async () => {
    const m = setup();
    await m.fund('a', 'silver', 30);
    const i = await m.intents.create({ owner: 'a', action: 'transfer', details: { to: 'b', currency: 'silver', amount: 5 } });
    const r1 = await m.intents.scan(i.id, { person: 'b' });
    expect(r1).toMatchObject({ result: 'mismatch', expected: 'a' });
    expect((await m.intents.scan(i.id, { person: 'a' })).result).toBe('progress');
    expect((await m.intents.scan(i.id, { person: 'b' })).result).toBe('done');
    expect(m.ledger.balance(walletId('b', 'silver'))).toBe(5);
  });
  it('a failing action is stored as failed with its code; expired intents do nothing', async () => {
    const m = setup();
    const quote = await m.market.quote('a', 'block', 'silver');
    const i = await m.intents.create({ owner: 'a', action: 'purchase', quote });
    const r = await m.intents.scan(i.id, { person: 'a' });
    expect(r).toMatchObject({ result: 'failed', error: { code: 'UNAFFORDABLE' } });
    const j = await m.intents.create({ owner: 'a', action: 'identify' });
    m.clock.now += 120000;
    expect((await m.intents.scan(j.id, { person: 'a' })).result).toBe('expired');
    await expect(m.intents.create({ owner: 'ghost', action: 'identify' })).rejects.toMatchObject({ code: 'UNKNOWN_PERSON' });
  });
  it('an identify-anyone intent is claimed by the next recognized finger; a named wait wins', async () => {
    const m = setup();
    const any = await m.intents.create({ owner: '*', action: 'identify', details: { device: 'garage' } });
    const named = await m.intents.create({ owner: 'a', action: 'identify' });
    m.intents.onMatched({ userId: 'a' }); await flush();
    expect(m.intents.get(named.id).state).toBe('done');
    expect(m.intents.get(any.id).state).toBe('open');
    m.intents.onMatched({ userId: 'b' }); await flush();
    expect(m.intents.get(any.id)).toMatchObject({ state: 'done', owner: 'b' });
    expect(m.intents.onMatched({ userId: 'stranger' })).toBe(false);
    await expect(m.intents.create({ owner: '*', action: 'purchase' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
  it('a new intent replaces the old one for the same person; remote-start codes redeem once', async () => {
    const m = setup();
    const a = await m.intents.create({ owner: 'a', action: 'identify' });
    const b = await m.intents.create({ owner: 'a', action: 'remote-start', details: { product: 'game-time', device: 'tv' } });
    expect(m.intents.get(a.id).state).toBe('cancelled');
    await m.intents.scan(b.id, { person: 'a' });
    const code = m.intents.get(b.id).code;
    expect(await m.intents.redeemStartCode({ code, device: 'tv' })).toEqual({ person: 'a', product: 'game-time' });
    await expect(m.intents.redeemStartCode({ code, device: 'tv' })).rejects.toMatchObject({ code: 'BAD_CODE' });
  });
});

describe('fingerprint peer reviews', () => {
  const list = { scope: 'home:bank', owner: 'a', action: 'review-list', details: { context: 'earnings' } };
  const rows = [{ id: 'result-1', learner: 'b', activity: 'rings', score: 3, unit: 'rings' }];
  function fixture() {
    const m = makeMarket();
    const reviews = { forPeer: vi.fn(async () => rows.map(row => ({ ...row, evidence: 'private' }))), peer: vi.fn(async () => ({ state: 'disputed', extra: 'private' })) };
    const logger = { info: vi.fn(), warn: vi.fn() };
    const intents = new IntentService({ ledger: m.ledger, people, events: m.events, logger, reviews });
    return { ...m, reviews, logger, intents };
  }

  it('only the fresh named scan releases the list to private polling', async () => {
    const { intents, reviews, events, logger, store, clock } = fixture();
    const { id } = await intents.create(list);
    expect(id).toMatch(/^review_[a-f0-9]{48}$/);
    expect(intents.open()).toEqual([]);
    expect(intents.intents()).toEqual({});
    expect(intents.onMatched({ userId: 'p' })).toBe(false);
    expect(intents.onMatched({ userId: 'b' })).toBe(false);
    await intents.scan(id, { person: 'a', nowMs: clock.now - 1 });
    expect(reviews.forPeer).not.toHaveBeenCalled();
    expect(intents.onMatched({ userId: 'a' })).toBe(true);
    await expect.poll(() => intents.get(id, list.scope).state).toBe('done');
    expect(reviews.forPeer).toHaveBeenCalledWith({ actor: 'a', person: 'a', context: 'earnings' });
    expect(intents.get(id, list.scope).result).toEqual({ reviews: [{ ...rows[0], id: expect.stringMatching(/^[a-f0-9]{48}$/) }] });
    expect(JSON.stringify(store.readState('intents'))).not.toContain('result-1');
    expect(events.published).toEqual([]);
    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
    clock.now += 120000;
    expect(intents.get(id, list.scope)).toBeNull();
  });

  it('binds the decision to one scan and returns only state', async () => {
    const { intents, reviews, events } = fixture();
    const details = { context: 'earnings', action: 'challenge', id: rows[0].id };
    const decide = (patch = {}) => intents.create({ ...list, action: 'review-result', details, ...patch });
    await expect(decide()).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    const opened = await intents.create(list);
    await intents.scan(opened.id, { person: 'a' });
    details.id = intents.get(opened.id, list.scope).result.reviews[0].id;
    await expect(decide({ scope: 'home:other' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(decide({ owner: 'b' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    const attempts = await Promise.allSettled([decide(), decide()]);
    expect(attempts.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const { id } = attempts.find(r => r.status === 'fulfilled').value;
    expect(intents.get(opened.id, list.scope)).toBeNull();
    await expect(decide()).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(reviews.peer).not.toHaveBeenCalled();
    await Promise.all([intents.scan(id, { person: 'a' }), intents.scan(id, { person: 'a' })]);
    expect(reviews.peer).toHaveBeenCalledExactlyOnceWith(rows[0].id,
      { actor: 'a', person: 'a', context: 'earnings', action: 'challenge' });
    expect(intents.get(id, list.scope).result).toEqual({ state: 'disputed' });
    expect(events.published).toEqual([]);
  });

  it('invalidates the list on another prompt and caps a decision at the original list expiry', async () => {
    const { intents, reviews, clock } = fixture();
    const choice = async () => {
      const { id, expiresAt } = await intents.create(list);
      await intents.scan(id, { person: 'a' });
      const token = intents.get(id, list.scope).result.reviews[0].id;
      return { expiresAt, decide: () => intents.create({ ...list, action: 'review-result',
        details: { context: 'earnings', id: token, action: 'vouch' } }) };
    };
    const old = await choice();
    await intents.create({ owner: 'a', action: 'identify' });
    await expect(old.decide()).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    const fresh = await choice();
    clock.now += 500;
    const decision = await fresh.decide();
    clock.now = Date.parse(fresh.expiresAt);
    expect(await intents.scan(decision.id, { person: 'a' })).toEqual({ result: 'expired' });
    expect(reviews.peer).not.toHaveBeenCalled();
  });

  it('keeps failures private and never retries a failed scan', async () => {
    const { intents, reviews, events, logger } = fixture();
    reviews.forPeer.mockRejectedValue(new Error('sensitive details'));
    const { id } = await intents.create(list);
    await intents.scan(id, { person: 'a' });
    expect(intents.get(id, list.scope).state).toBe('failed');
    expect(intents.get(id, list.scope).error.message).not.toContain('sensitive');
    expect(events.published).toEqual([]);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(intents.onMatched({ userId: 'a' })).toBe(false);
  });

  it('rejects wildcard, proxy, parent, and malformed review requests', async () => {
    const { intents } = fixture();
    for (const patch of [{ owner: '*' }, { owner: 'p' }, { parties: ['a', 'b'] }, { createdByParent: 'p' },
      { details: { context: 'fitness' } }, { details: { context: 'earnings', person: 'b' } },
      { action: 'review-result' }, { action: 'review-result', details: { context: 'earnings', action: 'approve', id: 'x' } }]) {
      await expect(intents.create({ ...list, ...patch })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    }
  });
});

it('requires local household scope for opening, polling, and cancelling private review intents', async () => {
  const { default: express } = await import('express');
  const { default: request } = await import('supertest');
  const { createMarketRouter } = await import('../../api/market.mjs');
  const { ledger } = makeMarket();
  const intents = new IntentService({ ledger, people, reviews: { forPeer: async () => [] } });
  const app = express().use(express.json()).use((req, _res, next) => {
    req.householdId = req.get('home');
    if (req.get('screen')) req.screen = { id: req.get('screen'), householdId: 'home' };
    if (req.get('account')) req.authIdentity = { householdId: 'home', membership: { active: true, householdId: 'home', storageKey: req.get('account') } };
    next();
  }).use(createMarketRouter({ intents, reviewMember: (home, owner) => home === 'home' && owner === 'a' }));
  const http = request(app);
  const body = { owner: 'a', action: 'review-list', details: { context: 'earnings' }, offer: null, currency: null };
  await http.post('/intents').set('home', 'away').send(body).expect(403);
  await http.post('/intents').set('home', 'home').send({ ...body, owner: 'b' }).expect(403);
  await http.post('/intents').set('home', 'home').set('account', 'b').send(body).expect(403);
  await http.post('/intents').set('home', 'home').send({ ...body, parties: ['b'] }).expect(400);
  const { body: { id } } = await http.post('/intents').set('home', 'home').send(body).expect(200);
  await http.get('/intents/' + id).set('home', 'home').set('screen', 'other').expect(404);
  await http.delete('/intents/' + id).set('home', 'home').set('screen', 'other').expect(404);
  await http.delete('/intents/' + id).set('home', 'away').expect(404);
  await intents.scan(id, { person: 'a' });
  await http.get('/intents/' + id).set('home', 'away').expect(404);
  await http.get('/intents/' + id).set('home', 'home').set('account', 'b').expect(404);
  await http.get('/intents/' + id).set('home', 'home').expect('Cache-Control', /no-store/).expect(200);
  const cancelled = await http.delete('/intents/' + id).set('home', 'home').expect(200);
  expect(cancelled.body.result).toBeUndefined();
  await http.get('/intents/' + id).set('home', 'home').expect(404);
});
