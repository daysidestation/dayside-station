import { walletId, houseId, reversedRefs } from '../../domain/market/journal.mjs';
import { settlementPlan } from '../settlementPlan.mjs';
import { fromUnits } from '../../domain/market/amounts.mjs';
import { stones, validGold } from '../../../portable/gemPrizes.mjs';

// Awards earned late still belong to the original week. A single journal
// posting includes every holder so retrying cannot pay part of a tie twice.
export async function settleWeeklyAwards({ ledger, calendar, results, config, weekTerms }) {
  if (!calendar?.weekCloseMs || config.mode !== 'live' || config.currencies.gold?.precision !== 6) return 0;
  // Look up approval only when it changes the outcome. Historical
  // unapproved awards retain their configured market schedule.
  const now = ledger.now();
  const decisions = new Map();
  async function closed(week) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) return false;
    if (!decisions.has(week)) {
      const legacy = calendar.weekCloseMs(Date.parse(week) + 3 * 86400000) <= now;
      const cutoff = weekTerms?.closeMs?.(week);
      const due = cutoff <= now;
      decisions.set(week, cutoff != null && due !== legacy && await weekTerms.forWeek(week) ? due : legacy);
    }
    return decisions.get(week);
  }
  const validStone = award => validGold(award.gold) && stones.some(s => s.name === award.name);
  let count = 0;
  async function post(ref, links, lines, type) {
    const result = await ledger.post({ ref, type, links, lines, authorizedBy: { kind: 'system', job: 'weekly-awards' } });
    if (!result.duplicate && !result.dryRun) count++;
  }
  const transactions = [...ledger.transactions()];
  const reversed = reversedRefs(transactions);
  // A settlement names its source by ID; two people can hold that ID, so the
  // source is the one that credited the wallet this settlement debits.
  const sourceReversed = t => transactions.some(s => s.id === t.links?.source && reversed.has(s.ref)
    && s.lines.some(l => l.account.startsWith('acct:') && t.lines.some(own => own.account === l.account)));
  for (const t of transactions) {
    if (t.authorized_by?.job === 'weekly-awards' && !reversed.has(t.ref) && sourceReversed(t)) {
      const undo = await ledger.reverse(t.id, { ref: t.ref, authorizedBy: { kind: 'system', job: 'weekly-awards' },
        note: 'Weekly award source reversed' });
      if (!undo.duplicate && !undo.dryRun) count++;
    }
    const entry = t.meta?.legacy;
    const award = entry?.meta?.weeklyAward;
    if (!award || !['payout', 'prize'].includes(t.type) || reversed.has(t.ref) || !(await closed(award.week))) continue;
    const currency = entry.currency;
    const pearl = currency === 'pearls';
    if (pearl ? award.name !== 'Pearl' || !validGold(award.gold) : currency !== 'gems' || !validStone(award)) continue;
    const credit = t.lines.find(l => l.account.startsWith('acct:') && l.account.endsWith(':wallet:' + currency) && l.delta > 0);
    if (!credit || (!pearl && credit.delta !== 1)) continue;
    const learnerId = credit.account.split(':')[1];
    const [posting] = settlementPlan({ week: award.week, prices: { [award.name]: award.gold } },
      pearl ? [] : [{ source: t.id, status: 'won', contestId: entry.ruleId ?? t.id, holderIds: [learnerId], prize: award }],
      pearl ? [{ source: t.id, learnerId, awardedAmount: credit.delta }] : []);
    if (!posting || ledger.findByRef(posting.ref)) continue;
    const gold = fromUnits(posting.creditMicros, 6);
    await post(posting.ref, { source: t.id, week: award.week, award: award.name, ruleId: entry.ruleId }, [
      { account: credit.account, delta: -credit.delta, tranche: 'earned' },
      { account: houseId('mint', currency), delta: credit.delta },
      { account: houseId('mint', 'gold'), delta: -gold },
      { account: walletId(credit.account.split(':')[1], 'gold'), delta: gold, tranche: 'earned' },
    ], pearl ? 'conversion' : 'gem-settlement');
  }
  // Joint wins never mint individual Gems. Their source is the immutable
  // contest result, so there is no personal Gem debit.
  for (const week of await results?.weeks?.() ?? []) {
    if (!(await closed(week))) continue;
    const records = await results.week(week);
    for (const [ruleId, record] of Object.entries(records)) {
      const { prize, contest } = record;
      const ids = [...new Set(record.winners)].sort();
      if (ids.length < 2 || !contest || !prize || !validStone(prize)) continue;
      const shares = settlementPlan({ week, prices: { [prize.name]: prize.gold } },
        [{ contestId: contest, status: 'won', holderIds: ids, prize }]);
      if (ledger.findByRef(shares[0].ref)) continue;
      await post(shares[0].ref, { week, ruleId, contest, award: prize.name }, [
        { account: houseId('mint', 'gold'), delta: -prize.gold },
        ...shares.map(p => ({ account: walletId(p.beneficiary, 'gold'), tranche: 'earned',
          delta: fromUnits(p.creditMicros, 6) })),
      ], 'gem-settlement');
    }
  }
  return count;
}
