// @vitest-environment node
import { it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEconomyApi } from '../composition/economyApi.mjs';
import { WeekCloseService } from './WeekCloseService.mjs';
import { DEFAULT_RULESET } from '../domain/earnings/index.mjs';

const dirs = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'terms-'));
  dirs.push(dir);
  let now = '2027-01-04T07:59:59Z';
  const config = {
    mode: 'live',
    week_close: { convert: [{ from: 'silver', to: 'gold', rate: 0.1 }] },
    market: { price_sources: { 'silver-to-gold': { kind: 'fixed', value: 0.1 } } },
    week_terms: { approved_rates: [{ from: '2026-12-28', silverToGold: 0.1 }] },
  };
  const api = (policy = config) => createEconomyApi({
    timezone: 'America/Los_Angeles', clock: () => new Date(now), logger: { info() {} },
    configService: {
      getDefaultHouseholdId: () => 'sample', getHouseholdAppConfig: () => policy,
      getHouseholdPath: rel => path.join(dir, rel), getUserDir: id => path.join(dir, id),
    },
  });
  return { api, config, dir, at: date => { now = date; } };
}

it('Keep Monday pricing across a boundary', async () => {
  const { api, config, at } = fixture();
  const { weekTerms, earnRulesService } = api();
  await earnRulesService.replace({ doc: DEFAULT_RULESET, actorId: 'sample' });
  config.week_terms.approved_rates.push({ from: '2027-01-04', silverToGold: 0.2 });
  at('2027-01-04T12:00:00Z');
  const first = await weekTerms.getWeekTerms('sample', '2026-12-28', { persist: true });
  expect(first).toMatchObject({ silverToGold: 0.1, revision: 0, eligibility: { cooldownWeeks: 1, requireTwo: false, maxPerUser: null }, prices: { Diamond: 6, Pearl: 1 } });
  expect(await weekTerms.forWeek('2027-01-04')).toMatchObject({ silverToGold: 0.2, revision: 1 });
  config.week_terms.approved_rates[0].silverToGold = 0.3;
  first.rules.users.child = {};
  expect(await api().weekTerms.forWeek('2026-12-28')).toEqual({ ...first, rules: { ...first.rules, users: {} } });
});

it('Bank uses local study Mondays through spring and autumn DST and previews never write', async () => {
  const { api, at, dir } = fixture();
  const { market } = api();
  for (const [now, week] of [
    ['2027-03-15T06:59:59Z', '2027-03-08'], ['2027-03-15T10:59:59Z', '2027-03-08'],
    ['2027-03-15T11:00:00Z', '2027-03-15'], ['2027-11-08T11:59:59Z', '2027-11-01'],
    ['2027-11-08T12:00:00Z', '2027-11-08'],
  ]) {
    at(now);
    expect((await market.bank.forPerson('child')).weekTerms).toEqual({ week, silverToGold: 0.1 });
  }
  expect(fs.readdirSync(dir)).toEqual([]);
});

it('migration flags conflicts twice, leaves unpriced history alone and requires approval', async () => {
  const { api, config, dir } = fixture();
  const { weekTerms } = api();
  expect(await weekTerms.forWeek('2026-12-21', { persist: true })).toBeNull();
  delete config.week_terms;
  expect(weekTerms.previewMigration()).toMatchObject({ silverToGold: 0.1, conflict: false });
  config.market.price_sources['silver-to-gold'].value = 0.2;
  for (let i = 0; i < 2; i++) {
    expect(weekTerms.previewMigration()).toMatchObject({ conflict: true, silverToGold: null });
    expect(await weekTerms.forWeek('2026-12-28', { persist: true })).toBeNull();
  }
  expect(fs.readdirSync(dir)).toEqual([]);
});

it('close and bank use the same approved rate, dry-run has no side effects', async () => {
  const { api, config, dir } = fixture();
  const { weekTerms, configProjection } = api();
  config.week_close.convert[0].rate = 0.2;
  config.mode = 'dry-run';
  const calls = [];
  const close = new WeekCloseService({
    weekTerms, config: configProjection, logger: {},
    payout: { currentStudyDay: () => '2027-01-03', settleAll: async () => ({ learners: [{ learnerId: 'child' }] }) },
    economy: { convert: async (_, args) => { calls.push(args); return {}; } },
  });
  await close.close();
  expect(calls[0]).toMatchObject({ rate: 0.1, dryRun: true });
  expect(fs.readdirSync(dir)).toEqual([]);
  config.mode = 'live';
  await close.close();
  config.week_terms.approved_rates[0].silverToGold = 0.4;
  expect((await api().market.bank.forPerson('child')).weekTerms.silverToGold).toBe(0.1);
});

it('two writers converge on a single record and reject foreign or malformed keys', async () => {
  const { api, config } = fixture();
  const a = api().weekTerms;
  const other = structuredClone(config);
  other.week_terms.approved_rates[0].silverToGold = 0.3;
  const b = api(other).weekTerms;
  const week = '2026-12-28';
  expect((await a.forWeek(week)).silverToGold).toBe(0.1);
  expect((await b.forWeek(week)).silverToGold).toBe(0.3);
  const [one, two] = await Promise.all([a, b].map(service => service.forWeek(week, { persist: true })));
  expect((await api().weekTerms.forWeek(week))).toEqual(one);
  expect(two).toEqual(one);
  await expect(a.getWeekTerms('other', '2026-12-28')).rejects.toThrow();
  await expect(a.forWeek('2026-12-29')).rejects.toThrow();
});

it('first live Monday payout freezes even an empty roster while previews and dry runs stay read-only', async () => {
  const { api, config, dir, at } = fixture();
  at('2026-12-28T12:00:00Z');
  const { weekTerms, configProjection, earnRulesService } = api();
  const { EarningsPreviewService } = await import('./EarningsPreviewService.mjs');
  const { PayoutService } = await import('./PayoutService.mjs');
  const preview = new EarningsPreviewService({
    rules: earnRulesService, weekTerms, learners: async () => [], timezone: 'America/Los_Angeles',
    clock: () => new Date('2026-12-28T12:00:00Z'), schoolEvidence: { schoolWeek() {} }, ringEvidence: { standings() {} },
  });
  const payout = new PayoutService({ preview, config: configProjection, economy: { mint() {}, getHistory() {} } });
  await preview.roster();
  config.mode = 'dry-run';
  await payout.settleAll();
  expect(fs.readdirSync(dir)).toEqual([]);
  config.mode = 'live';
  await payout.settleAll();
  config.week_terms.approved_rates[0].silverToGold = 0.4;
  await earnRulesService.replace({ doc: DEFAULT_RULESET, actorId: 'sample' });
  expect((await preview.roster()).rulesRevision).toBe(0);
  expect((await weekTerms.forWeek('2026-12-28')).silverToGold).toBe(0.1);
});

it('a late first read before revision one uses the original rules even after multiple revisions', async () => {
  const { api } = fixture();
  const { earnRulesService, weekTerms } = api();
  for (let i = 0; i < 2; i++) await earnRulesService.replace({ doc: DEFAULT_RULESET, actorId: 'sample' });
  expect((await weekTerms.forWeek('2026-12-28')).revision).toBe(0);
  expect((await weekTerms.forWeek('2027-01-04')).revision).toBe(2);
});

it('rejects corrupt snapshots instead of falling back to current conversion prices', async () => {
  const { api, dir } = fixture();
  const { weekTerms } = api();
  await weekTerms.forWeek('2026-12-28', { persist: true });
  fs.writeFileSync(path.join(dir, 'economy/week-terms/2026-12-28.json'), '{"household":"sample","week":"2026-12-28"}');
  await expect(weekTerms.forWeek('2026-12-28')).rejects.toThrow();
});

it('never freezes a future Monday, fabricates a historical prize price or accepts a malformed schedule', async () => {
  const { api, config, dir } = fixture();
  const { weekTerms } = api();
  config.week_terms.approved_rates[0].from = '2026-12-21';
  expect((await weekTerms.forWeek('2026-12-21')).prices).toBeNull();
  await expect(weekTerms.forWeek('2027-01-04', { persist: true })).rejects.toThrow();
  config.week_terms.approved_rates.push({ from: '2026-12-21', silverToGold: 0.2 });
  await expect(weekTerms.forWeek('2026-12-28')).rejects.toThrow();
  expect(fs.readdirSync(dir)).toEqual([]);
});

it.each(['missing', 'empty', 'duplicate', 'overlap'])('rejects %s Silver conversion before preview or publication', async kind => {
  const { api, config, dir } = fixture();
  if (kind === 'missing') delete config.week_close;
  if (kind === 'empty') config.week_close.convert = [];
  if (kind === 'duplicate') config.week_close.convert.push(config.week_close.convert[0]);
  if (kind === 'overlap') config.week_close.convert.unshift({ from: 'gems', to: 'gold', rate: 2 });
  const { weekTerms, market } = api();
  await expect(market.bank.forPerson('child')).rejects.toThrow(/conversion/i);
  await expect(weekTerms.forWeek('2026-12-28', { persist: true })).rejects.toThrow(/conversion/i);
  expect(fs.readdirSync(dir)).toEqual([]);
});

it('refuses an existing snapshot without a Silver conversion', async () => {
  const { api, dir } = fixture();
  const { weekTerms } = api();
  const terms = await weekTerms.forWeek('2026-12-28', { persist: true });
  fs.writeFileSync(path.join(dir, 'economy/week-terms/2026-12-28.json'), JSON.stringify({ ...terms, convert: [] }));
  await expect(weekTerms.forWeek(terms.week)).rejects.toThrow(/conversion/i);
});

it('previews corrections using two frozen rates and the legacy rate only for the earlier week', async () => {
  const { api, config, at } = fixture();
  at('2027-01-05T12:00:00Z');
  config.ledger = 'journal';
  config.market.mode = 'live';
  config.market.currencies = { silver: { precision: 0 }, gold: { precision: 6 } };
  config.market.price_sources['silver-to-gold'].value = 0.3;
  config.week_terms.approved_rates.push({ from: '2027-01-04', silverToGold: 0.2 });
  const { weekTerms, market } = api();
  const weeks = ['2027-01-04', '2026-12-28', '2026-12-21'];
  market.bindAdmin({
    weekOwed: async () => ({ silver: 0 }),
    payout: { settle: async () => ({ mode: 'live', wouldMint: [] }) },
  });
  const post = async (currency, delta, ref, meta) => market.ledger.post({
    type: delta > 0 ? 'payout' : 'adjust', ref, meta, authorizedBy: { kind: 'system', job: 'fixture' },
    lines: [{ account: 'house:mint:' + currency, delta: -delta }, { account: 'acct:child:wallet:' + currency, delta, tranche: 'earned' }],
  });
  for (const week of weeks) {
    await weekTerms.forWeek(week, { persist: true });
    const ref = 'earn:child:work:' + week + ':on-time';
    await post('silver', 10, ref, { legacy: { kind: 'earn', delta: 10, ref } });
  }
  await post('silver', -25, 'spent');
  await post('gold', 10, 'fund');
  config.week_terms.approved_rates[0].silverToGold = 0.7;
  const plan = await market.corrections.plan({ kind: 'reprice', actor: 'sample', weeks, people: ['child'] });
  // The oldest week uses 5 Silver and 1.5 Gold, then 1 and 2 Gold for the frozen weeks.
  expect(plan.people[0].lines.map(l => [l.currency, l.delta])).toEqual([['silver', -5], ['gold', -4.5]]);
});

it.each([true, false])('publishes an opt-in draw once with rate approval %s', async approved => {
  const { api, config, dir, at } = fixture();
  if (!approved) delete config.week_terms;
  const { earnRulesService } = api();
  const from = '2027-01-04';
  const change = async slots => earnRulesService.replace({ actorId: 'sample', doc: {
    ...DEFAULT_RULESET, gemLimits: [{ from, draw: { ...DEFAULT_RULESET.gemLimits[0].draw, slots } }],
  } });
  await change(9);
  at('2027-01-05T12:00:00Z');
  const { weekTerms } = api();
  const preview = await weekTerms.earningsFor(from);
  expect(preview.draw).toHaveLength(9);
  expect(fs.existsSync(path.join(dir, 'economy', 'weekly-draws'))).toBe(false);
  const first = await weekTerms.earningsFor(from, { persist: true });
  expect(first.draw).toEqual(preview.draw);
  await change(0);
  expect((await api().weekTerms.earningsFor(from)).draw).toEqual(first.draw);
  expect((await api().weekTerms.earningsFor('2027-01-11')).draw).toEqual([]);
});

it('keeps published contests in previews after a rules edit and subsequent rate approval', async () => {
  const { EarningsPreviewService } = await import('./EarningsPreviewService.mjs');
  const { api, config } = fixture();
  const approval = config.week_terms;
  delete config.week_terms;
  const { earnRulesService, weekTerms } = api();
  const from = '2026-12-28';
  const policy = { from, draw: { ...DEFAULT_RULESET.gemLimits[0].draw, slots: 1, guaranteed: ['ring-contest'] } };
  await earnRulesService.replace({ actorId: 'sample', doc: { ...DEFAULT_RULESET, gemLimits: [policy] } });
  const preview = new EarningsPreviewService({
    rules: earnRulesService, weekTerms, learners: async () => [{ id: 'a' }], timezone: 'America/Los_Angeles',
    clock: () => new Date('2027-01-03T12:00:00Z'), schoolEvidence: { schoolWeek: () => ({}) },
    ringEvidence: { standings: () => [{ learnerId: 'a', rings: 40 }] },
  });
  const first = await preview.preview({ learnerId: 'a', persistTerms: true });
  expect(first.lines.filter(line => line.contest).map(line => line.contest)).toEqual(['ring-contest']);
  await earnRulesService.replace({ actorId: 'sample', doc: DEFAULT_RULESET });
  expect((await preview.preview({ learnerId: 'a' })).lines.filter(line => line.contest)).toHaveLength(1);
  config.week_terms = approval;
  expect((await weekTerms.forWeek(from, { persist: true })).draw).toHaveLength(1);
});

it('rejects repeated contests or invalid stone amounts in stored terms before allocation', async () => {
  const { api, dir } = fixture();
  const { weekTerms } = api();
  const terms = await weekTerms.forWeek('2026-12-28', { persist: true });
  const [first] = terms.draw;
  for (const draw of [[first, first], [{ ...first, prize: { ...first.prize, gold: -1 } }]]) {
    fs.writeFileSync(path.join(dir, 'economy/week-terms/2026-12-28.json'), JSON.stringify({ ...terms, draw }));
    await expect(weekTerms.earningsFor(terms.week)).rejects.toThrow(/draw/i);
  }
});

it.each([1, 13])('publishes one selection across an in-flight approval and a rules edit to %i slots', async slots => {
  const { createWeekTerms } = await import('./weekTerms.mjs');
  const { WeekTermsStore } = await import('../adapters/persistence/WeekTermsStore.mjs');
  const { config, dir } = fixture();
  const week = '2026-12-28';
  const approval = config.week_terms;
  delete config.week_terms;
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  class InterleavedDrawStore extends WeekTermsStore {
    async createOnce(record) {
      if (record.draw.length === 9) {
        started.resolve();
        await resume.promise;
      }
      return super.createOnce(record);
    }
  }
  const rules = count => ({
    ...DEFAULT_RULESET, revision: count,
    gemLimits: [{ from: week, draw: { ...DEFAULT_RULESET.gemLimits[0].draw, ...(count === 13 ? {} : { slots: count }) } }],
  });
  let current = rules(9);
  const terms = createWeekTerms({
    household: 'sample', store: new WeekTermsStore(path.join(dir, 'terms')),
    drawStore: new InterleavedDrawStore(path.join(dir, 'draws')),
    config: { catalog: () => config }, earnRules: { get: () => current, at: () => current },
    calendar: { timezone: 'America/Los_Angeles', boundaryHour: 4 }, clock: () => new Date('2027-01-03T12:00:00Z'),
  });
  const unapproved = terms.earningsFor(week, { persist: true });
  await started.promise;
  current = rules(slots);
  config.week_terms = approval;
  const approved = await terms.forWeek(week, { persist: true });
  resume.resolve();
  expect(approved.draw).toHaveLength(slots);
  expect((await unapproved).draw).toEqual(approved.draw);
  expect((await terms.earningsFor(week)).draw).toEqual(approved.draw);
});

it.each([true, false])('preserves a selection when prize pricing changes from %s', async priced => {
  const { api, config } = fixture();
  delete config.week_terms;
  const { weekTerms, earnRulesService } = api();
  const week = '2026-12-28';
  const change = (on, slots) => earnRulesService.replace({ actorId: 'sample', doc: {
    ...DEFAULT_RULESET, weeklyGoldFrom: on ? week : null,
    gemLimits: [{ from: week, draw: { ...DEFAULT_RULESET.gemLimits[0].draw, slots } }],
  } });
  await change(priced, 9);
  const first = await weekTerms.earningsFor(week, { persist: true });
  expect(first.draw.filter(c => c.prize)).toHaveLength(priced ? 9 : 0);
  await change(!priced, 1);
  for (const persist of [false, true]) {
    const next = await weekTerms.earningsFor(week, { persist });
    expect(next.draw.map(c => c.id)).toEqual(first.draw.map(c => c.id));
    expect(next.draw.filter(c => c.prize)).toHaveLength(priced ? 0 : 9);
  }
});
