import { expect, it } from 'vitest';
import { makeMarket } from '../../testing/marketTestkit.mjs';
import { MarketJobs } from './MarketJobs.mjs';
import { walletId } from '../../domain/market/journal.mjs';
import { gemPrizes, stones } from '../../../portable/gemPrizes.mjs';

it('draws all six colors, with one Diamond and a repeatable assignment for any active list', () => {
  const ids = Array.from({ length: 13 }, (_, i) => 'game-' + i);
  const draw = gemPrizes('2026-12-28', ids);
  expect(draw).toEqual(gemPrizes('2026-12-28', [...ids].reverse()));
  expect([...draw.values()].map(x => x.gold)).toEqual([6, 1, 2, 3, 4, 5, 1, 2, 3, 1, 4, 2, 1]);
  expect([...gemPrizes('2027-01-04', ids)]).not.toEqual([...draw]);
  expect(gemPrizes('2027-01-04', ids.slice(0, 3)).size).toBe(3);
  expect(gemPrizes('2027-01-04', []).size).toBe(0);
});

it('converts this week’s solo awards and splits one shared prize once, leaving older balances alone', async () => {
  const m = makeMarket({ currencies: { silver: { precision: 0, spendable_on: ['metered'] }, gold: { precision: 6 },
    gems: { precision: 0 }, pearls: { precision: 6 } } });
  const { ledger } = m;
  const week = '2026-11-23';
  const close = Date.parse('2026-11-29T23:00:00Z');
  const jobs = new MarketJobs({ ledger, calendar: { weekCloseMs: () => close, windowStart: () => close - 7 * 86400000 } });
  jobs.useContestResults({ weeks: async () => [week], week: async () => ({
    chess: { contest: 'activity-contest:chess-level', winners: ['a', 'b', 'c'], prize: stones[5] },
    ride: { contest: 'ring-contest', winners: ['a', 'b'], prize: stones[0] },
  }) });
  async function credit(id, currency, amount, prize) {
    await ledger.post({ type: currency === 'pearls' ? 'payout' : 'prize', ref: id, authorizedBy: { kind: 'system' },
      meta: { legacy: { currency, ruleId: id, meta: prize ? { weeklyAward: { ...prize, week } } : {} } },
      lines: [{ account: 'house:mint:' + currency, delta: -amount }, { account: walletId('a', currency), delta: amount, tranche: 'earned' }] });
  }
  await credit('old', 'gems', 7);
  await credit('solo', 'gems', 1, stones[1]);
  expect(await jobs.settleAwards()).toBe(0);
  m.clock.now = close + 1000;
  expect(await jobs.settleAwards()).toBe(3);
  await credit('late', 'pearls', 0.25, { name: 'Pearl', gold: 1 });
  expect(await jobs.settleAwards()).toBe(1);
  expect(await jobs.settleAwards()).toBe(0);
  expect(ledger.balance(walletId('a','gems'))).toBe(7);
  expect(ledger.balance(walletId('a','pearls'))).toBe(0);
  expect(['a','b','c'].map(id => ledger.balance(walletId(id,'gold')))).toEqual([8.583334, 3.333333, 0.333333]);
});
