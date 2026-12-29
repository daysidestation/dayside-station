import { walletId, houseId } from '../../domain/market/journal.mjs';
import { fromUnits, toUnits } from '../../domain/market/amounts.mjs';
import { stones, validGold } from '../../../portable/gemPrizes.mjs';

// Awards earned late still belong to the original week. A single journal
// posting includes every holder so retrying cannot pay part of a tie twice.
export async function settleWeeklyAwards({ ledger, calendar, results, config }) {
  if (!calendar?.weekCloseMs || config.mode !== 'live' || config.currencies.gold?.precision !== 6) return 0;
  const closed = week => /^\d{4}-\d{2}-\d{2}$/.test(week)
    && calendar.weekCloseMs(Date.parse(week) + 3 * 86400000) <= ledger.now();
  const validStone = award => validGold(award.gold) && stones.some(s => s.name === award.name);
  let count = 0;
  async function post(ref, links, lines, type) {
    const result = await ledger.post({ ref, type, links, lines, authorizedBy: { kind: 'system', job: 'weekly-awards' } });
    if (!result.duplicate && !result.dryRun) count++;
  }
  const transactions = ledger.transactions();
  const reversed = new Set(transactions.filter(t => t.type === 'reversal').map(t => t.links?.reverses));
  for (const t of transactions) {
    const entry = t.meta?.legacy;
    const award = entry?.meta?.weeklyAward;
    if (!award || !['payout', 'prize'].includes(t.type) || reversed.has(t.id) || !closed(award.week)) continue;
    const currency = entry.currency;
    const pearl = currency === 'pearls';
    if (pearl ? award.name !== 'Pearl' || !validGold(award.gold) : currency !== 'gems' || !validStone(award)) continue;
    const credit = t.lines.find(l => l.account.startsWith('acct:') && l.account.endsWith(':wallet:' + currency) && l.delta > 0);
    if (!credit || (!pearl && credit.delta !== 1)) continue;
    const ref = pearl ? 'pearl-settle:' + t.id : 'gem-settle:' + t.id + ':' + credit.account;
    if (ledger.findByRef(ref)) continue;
    const gold = credit.delta * award.gold;
    await post(ref, { source: t.id, week: award.week, award: award.name, ruleId: entry.ruleId }, [
      { account: credit.account, delta: -credit.delta, tranche: 'earned' },
      { account: houseId('mint', currency), delta: credit.delta },
      { account: houseId('mint', 'gold'), delta: -gold },
      { account: walletId(credit.account.split(':')[1], 'gold'), delta: gold, tranche: 'earned' },
    ], pearl ? 'conversion' : 'gem-settlement');
  }
  // Joint wins never mint individual Gems. Their source is the immutable
  // contest result, so there is no personal Gem debit.
  for (const week of await results?.weeks?.() ?? []) {
    if (!closed(week)) continue;
    const records = await results.week(week);
    for (const [ruleId, record] of Object.entries(records)) {
      const { prize, contest } = record;
      const ids = [...new Set(record.winners)].sort();
      if (ids.length < 2 || !contest || !prize || !validStone(prize)) continue;
      const ref = 'shared-gem:' + week + ':' + contest;
      if (ledger.findByRef(ref)) continue;
      const units = toUnits(prize.gold, 6);
      const share = Math.floor(units / ids.length);
      await post(ref, { week, ruleId, contest, award: prize.name }, [
        { account: houseId('mint', 'gold'), delta: -prize.gold },
        ...ids.map((id, i) => ({ account: walletId(id, 'gold'), tranche: 'earned',
          delta: fromUnits(share + Number(i < units % ids.length), 6) })),
      ], 'gem-settlement');
    }
  }
  return count;
}
