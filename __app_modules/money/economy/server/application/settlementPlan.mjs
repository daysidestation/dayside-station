import { foldBalances, isPayoutEntry } from '../domain/entities/Transaction.mjs';
import { toUnits, fromUnits } from '../domain/coins.mjs';
import { validGold } from '../../portable/gemPrizes.mjs';

export function closeRef(learnerId, weekId) {
  return `close:${learnerId}:${weekId}`;
}

// Members on the roster close unconditionally. Other household wallets must
// have a payout entry, checked under lock by convert or against preview history.
export function closingWallets(learners, users) {
  const wallets = new Map();
  for (const entry of learners ?? []) {
    if (entry?.reason !== 'not-a-user' && entry?.learnerId) wallets.set(entry.learnerId, null);
  }
  for (const id of users ?? []) if (!wallets.has(id)) wallets.set(id, isPayoutEntry);
  return wallets;
}

// History is in append order. Inspect newest first, independently of clock
// changes, to identify earnings after a prior close and incomplete pairs.
export function outstandingWeeks(history, weekId) {
  const credits = new Set(history.filter(t => t.kind === 'convert' && t.currency === 'gold').map(t => t.ref));
  const touched = new Set();
  const closed = new Set();
  for (let i = history.length - 1; i >= 0; i--) {
    const t = history[i];
    if ((t.currency ?? 'silver') !== 'silver') continue;
    if (t.meta?.earnedWeek < weekId && !closed.has(t.meta.earnedWeek)) touched.add(t.meta.earnedWeek);
    if (t.source === 'week-close' && t.meta?.weekId < weekId) {
      closed.add(t.meta.weekId);
      if (!credits.has(t.ref + ':gold')) touched.add(t.meta.weekId);
    }
  }
  return [...touched].sort();
}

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
    if (amount > 0) add(closeRef(id, week), 'silver', id, amount, toUnits(amount * silverToGold), silverToGold);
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
  const repair = latest && !txns.some(t => t.kind === 'convert' && t.ref === latest.ref + ':gold') ? latest : null;
  if (latest && (!available || repair)) {
    debits.pop();
    ref = latest.ref;
    available = 0;
  } else if (latest) {
    ref += ':delta:' + debits.length;
  }
  return { ref, available, total, projectedSilver, repair, priorSpent: debits.reduce((sum, t) => sum - t.delta, 0) };
}

// Difference of cumulative targets keeps a 1/3 rate exact over three payouts.
export function weeklyCredit(terms, userId, spent, priorSpent) {
  const target = amount => settlementPlan(terms, [], [], { [userId]: amount })[0]?.creditMicros ?? 0;
  return fromUnits(target(priorSpent + spent) - target(priorSpent));
}

// Simulate only the Silver postings on a private ledger copy. As in live
// close, repair first, then reserve older Silver before pricing the remainder.
export function projectCloseSilver(id, history, schedule, { historical = false, legacy = false } = {}) {
  const txns = [...history];
  const postings = [];
  for (const { terms, cutoff } of schedule) {
    const { week, silverToGold: rate } = terms;
    const base = closeRef(id, week);
    if (legacy) {
      if (txns.some(t => t.kind === 'convert' && t.ref === base)) continue;
      return settlementPlan(terms, [], [], { [id]: foldBalances(txns).silver });
    }
    let pending = weeklySilver(txns, terms, cutoff, base);
    if (historical && terms === schedule.at(-1).terms) {
      postings.push(...settlementPlan(terms, [], [], { [id]: pending.projectedSilver }));
      continue;
    }
    const row = { beneficiary: id, source: 'silver', week, rate };
    const { repair } = pending;
    if (repair) {
      const creditMicros = toUnits(repair.meta.got);
      postings.push({ ...row, ref: repair.ref, rate: repair.meta.rate, debit: -repair.delta, creditMicros });
      txns.push({ kind: 'convert', currency: 'gold', ref: repair.ref + ':gold', delta: repair.meta.got });
      pending = weeklySilver(txns, terms, cutoff, base);
    }
    const { available: debit, priorSpent, ref } = pending;
    if (!debit) continue;
    const creditMicros = toUnits(weeklyCredit(terms, id, debit, priorSpent));
    if (!creditMicros) continue;
    postings.push({ ...row, ref, debit, creditMicros });
    txns.push({ kind: 'convert', currency: 'silver', ref, delta: -debit });
  }
  return postings;
}
