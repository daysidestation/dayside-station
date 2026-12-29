// @vitest-environment node
import { it, expect } from 'vitest';
import { weeklyPreview } from './WeeklyPreview.mjs';

const prior = '2026-12-28';
const week = '2027-01-04';
function payout(delta, earnedWeek) {
  return { kind: 'earn', source: 'payout', action: 'payout:lesson', currency: 'silver', delta, meta: { earnedWeek } };
}
function fixture(ledger, oldRate = 0.1) {
  const api = weeklyPreview({
    listUsers: () => Object.keys(ledger),
    legacyRate: () => 0.2,
    economy: () => ({
      hasUser: id => id in ledger,
      getHistory: async id => ledger[id],
      peekBalance: async id => ({ silver: ledger[id].filter(t => t.currency === 'silver').reduce((sum,t) => sum + t.delta, 0) }),
    }),
    earnings: () => ({ roster: async () => ({
      learners: [{ learnerId: 'kid', lines: [] }], rulesRevision: 18, windows: { school: { from: week } },
    }) }),
    terms: () => ({
      earningsFor: async () => ({ rules: { revision: 18, rules: [] }, draw: [] }),
      forWeek: async date => oldRate === null ? null : ({ week: date, silverToGold: date === week ? 0.2 : oldRate, revision: 18, rules: { rules: [] } }),
      currentWeek: () => week,
      closeMs: date => Date.parse(date) + 7 * 86400000 - 1800000,
    }),
  });
  return api.settlement({ week });
}

it('prices late payout at the original rate and reserves it before projecting current Silver', async () => {
  const history = { kid: [payout(5, week), payout(10, prior)] };
  const snapshot = structuredClone(history);
  const { postings } = await fixture(history);
  expect(postings).toEqual([
    { ref: 'close:kid:' + prior, week: prior, debit: 10, rate: 0.1, creditMicros: 1000000, beneficiary: 'kid', source: 'silver' },
    { ref: 'close:kid:' + week, week, debit: 5, rate: 0.2, creditMicros: 1000000, beneficiary: 'kid', source: 'silver' },
  ]);
  expect(history).toEqual(snapshot);
});

it('includes former learners with payouts but excludes a deposit claiming payout as its source', async () => {
  const { postings } = await fixture({ kid: [], leaver: [payout(3, week)], adult: [{ ...payout(8, week), kind: 'deposit' }] });
  expect(postings).toEqual([expect.objectContaining({ beneficiary: 'leaver', debit: 3, creditMicros: 600000 })]);
});

it('projects only incremental credit after an old close and includes a missing credit exactly once', async () => {
  const ref = 'close:kid:' + prior;
  const debit = { kind: 'convert', ref, currency: 'silver', delta: -1, source: 'week-close',
    meta: { weekId: prior, got: 0.333333, rate: 1/3, to: 'gold', from: 'silver' } };
  const credit = { ...debit, ref: ref + ':gold', currency: 'gold', delta: 0.333333 };
  const history = [payout(1, prior), debit, credit, payout(1, prior), payout(1, week)];
  const delta = expect.objectContaining({ ref: ref + ':delta:1', debit: 1, creditMicros: 333334 });
  const current = expect.objectContaining({ week, debit: 1, creditMicros: 200000 });
  expect((await fixture({ kid: history }, 1/3)).postings).toEqual([delta, current]);
  expect((await fixture({ kid: history.filter(row => row !== credit) }, 1/3)).postings)
    .toEqual([expect.objectContaining({ ref, creditMicros: 333333 }), delta, current]);
});

it('previews the missing legacy Gold credit at its recorded rate and skips a completed pair', async () => {
  const ref = 'close:kid:' + week;
  const debit = { kind: 'convert', ref, currency: 'silver', delta: -10, source: 'week-close',
    meta: { weekId: week, got: 1, rate: 0.1, from: 'silver', to: 'gold' } };
  const history = [payout(10, week), debit, payout(4, week)];
  expect((await fixture({ kid: history }, null)).postings).toEqual([
    { ref, week, beneficiary: 'kid', source: 'silver', rate: 0.1, debit: 10, creditMicros: 1000000 },
  ]);
  history.push({ ...debit, currency: 'gold', delta: 1, ref: ref + ':gold' });
  expect((await fixture({ kid: history }, null)).postings).toEqual([]);
});
