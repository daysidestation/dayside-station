import { toUnits, fromUnits } from '../domain/coins.mjs';
import { validGold } from '../../portable/gemPrizes.mjs';

export function split(micros, count) {
  if (!Number.isSafeInteger(micros) || micros < 0 || !Number.isSafeInteger(count) || count <= 0) {
    throw new RangeError('Invalid weekly prize split');
  }
  const share = Math.floor(micros / count);
  return Array.from({ length: count }, (_, i) => share + Number(i < micros % count));
}

/**
 * Pure preview. Goals carry the learnerId of their evaluation. Ledger-backed
 * goals and solo prizes additionally carry a source transaction ID, since
 * several incremental payments may have the same earning rule.
 */
export function settlementPlan(terms, results = [], goals = [], balances = {}) {
  const { week, prices, silverToGold } = terms;
  const postings = [];
  function add(ref, source, beneficiary, debit, creditMicros, rate) {
    if (!beneficiary || !Number.isSafeInteger(creditMicros) || creditMicros < 0) throw new Error('Invalid weekly posting');
    if (creditMicros) postings.push({ ref, source, beneficiary, debit, creditMicros, week, rate });
  }
  for (const [id, amount] of Object.entries(balances)) {
    if (!Number.isSafeInteger(amount)) throw new Error('Silver must be whole');
    if (amount > 0) add(`close:${id}:${week}`, 'silver', id, amount, toUnits(amount * silverToGold), silverToGold);
  }
  const seen = new Set();
  for (const result of results) {
    const { contestId, holderIds, source, status } = result;
    if (status !== 'won' || !holderIds.length) continue;
    if (!contestId || seen.has(contestId)) throw new Error('Expected one result per contest');
    seen.add(contestId);
    const prize = terms.draw ? terms.draw.find(row => row.id === contestId)?.prize : result.prize;
    const rate = prices?.[prize?.name];
    if (!validGold(rate)) continue;
    const ids = [...new Set(holderIds)].sort();
    const shares = split(toUnits(rate), ids.length);
    const ref = ids.length > 1 ? `shared-gem:${week}:${contestId}`
      : source ? `gem-settle:${source}:acct:${ids[0]}:wallet:gems` : `gem:${week}:${contestId}`;
    ids.forEach((id, i) => add(ref, source ?? contestId, id, Number(ids.length === 1), shares[i], rate));
  }
  for (const { learnerId, awardedAmount, ruleId, source } of goals) {
    if (!awardedAmount || !validGold(prices?.Pearl)) continue;
    if (fromUnits(toUnits(awardedAmount)) !== awardedAmount) throw new Error('Invalid Pearl precision');
    const key = source ?? `${week}:${learnerId}:${ruleId}`;
    add('pearl-settle:' + key, key, learnerId, awardedAmount, toUnits(awardedAmount) * prices.Pearl, prices.Pearl);
  }
  return postings;
}

/** Fold in append order inside the wallet lock. Spends consume older coins
 * first. A later deposit cannot replenish already spent Sunday Silver. */
export function weeklySilver(txns, terms, cutoff, ref) {
  let available = 0;
  let total = 0;
  const debits = [];
  for (const t of txns) {
    if ((t.currency ?? 'silver') !== 'silver') continue;
    const earned = t.meta?.earnedWeek;
    total += t.delta;
    if (t.delta < 0 || (earned ? earned <= terms.week : Date.parse(t.at) <= cutoff)) available += t.delta;
    available = Math.max(0, Math.min(total, available));
    if (t.kind === 'convert' && (t.ref === ref || t.ref?.startsWith(ref + ':delta:'))) debits.push(t);
  }
  // A read-only projection includes all Silver already debited, including
  // an interrupted pair, plus any remainder due after repairing that pair.
  const projectedSilver = debits.reduce((sum, t) => sum - t.delta, available);
  const latest = debits.at(-1);
  if (latest && (!available || !txns.some(t => t.kind === 'convert' && t.ref === latest.ref + ':gold'))) {
    debits.pop();
    ref = latest.ref;
    available = 0;
  } else if (latest) {
    ref += ':delta:' + debits.length;
  }
  return { ref, available, total, projectedSilver, priorSpent: debits.reduce((sum, t) => sum - t.delta, 0) };
}

// Difference of cumulative targets keeps a 1/3 rate exact over three payouts.
export function weeklyCredit(terms, userId, spent, priorSpent) {
  const target = amount => settlementPlan(terms, [], [], { [userId]: amount })[0]?.creditMicros ?? 0;
  return fromUnits(target(priorSpent + spent) - target(priorSpent));
}
