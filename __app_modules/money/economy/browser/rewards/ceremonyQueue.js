const payment = new Set(['silver.earned','pearl.earned','gold.received','week.settled']);
const results = new Set(['gem.leading','gem.won','gem.shared','pearl.progressed','medallion.earned','trophy.unlocked']);
const progress = new Set(['pearl.progressed','gem.leading']);
const compatible = new Set(['silver.earned','pearl.earned','pearl.progressed']);

const paymentKey = event => JSON.stringify([event.transactionRef, event.subjects]);

function eligible(event, { context = 'all', learnerId, participants }) {
  if (!event.id || event.simulation || (event.mode && event.mode !== 'live')) return false;
  if (!event.contexts?.length || (context !== 'all' && !event.contexts.includes(context))) return false;
  if (!event.subjects?.length || !event.subjects.every(id => id && (!learnerId || learnerId === id)
    && (!participants || participants.includes(id)))) return false;
  const value = event.type === 'pearl.progressed' ? event.delta : event.amount;
  if (!(Number.isFinite(value) && value > 0)) return false;
  return payment.has(event.type) ? !!event.transactionRef : results.has(event.type) && !!event.resultRef;
}

function group(batch, event) {
  const previous = batch.at(-1);
  const last = previous?.members[0];
  if (last && compatible.has(event.type) && event.type === last.type && event.ruleId === last.ruleId
      && event.week === last.week && JSON.stringify(event.subjects) === JSON.stringify(last.subjects)) {
    previous.members.push(event);
  } else batch.push({ members: [event], cue: {} });
}

// Keep members separate while waiting. A pause may outlast some of them.
// Preserve card identity until membership changes, and one cue per group.
function visibleCard(group, now) {
  if (group.card && group.members.every(event => event.expires > now)) return group.card;
  group.members = group.members.filter(event => event.expires > now);
  const [first] = group.members;
  if (!first) return null;
  const field = first.type === 'pearl.progressed' ? 'delta' : 'amount';
  const total = group.members.reduce((sum, event) => sum + event[field], 0);
  const expires = Math.max(...group.members.map(event => event.expires));
  group.card = { ...first, [field]: Number(total.toFixed(6)), expires, cue: group.cue };
  return group.card;
}

// One queue per mounted audience and surface. The feed is cumulative. Advance
// only over new deliveries and remember receipts also supplied by Fitness.
export function createCeremonyQueue({ context, period, participants, learnerId, workoutPaid }, surfaceId, surfaceClaims) {
  const mountedAt = Date.now();
  const receipts = (body, since = mountedAt) => context === 'fitness' && (period ?? 'current') === 'current'
    ? workoutReceipts(body, participants, since) : [];
  if (!surfaceClaims.has(surfaceId)) surfaceClaims.set(surfaceId, new Set());
  const seen = surfaceClaims.get(surfaceId);
  for (const event of receipts(workoutPaid, 0)) {
    seen.add('id:' + event.id);
    seen.add('payment:' + paymentKey(event));
  }
  let offset = 0;
  let pending = [];
  return {
    accept(events, body, enabled) {
      const incoming = [...events.slice(offset), ...receipts(body)];
      offset = events.length;
      if (!enabled) pending = [];
      const batch = [];
      // The same closing credit is reported both as Gold and week settlement.
      const valid = incoming.filter(event => eligible(event, { context, learnerId, participants }));
      const settlements = new Set(valid.filter(e => e.type === 'week.settled').map(paymentKey));
      for (const event of valid) {
        const id = 'id:' + event.id;
        if (seen.has(id)) continue;
        seen.add(id);
        if (payment.has(event.type)) {
          const reference = paymentKey(event);
          if (event.type === 'gold.received' && settlements.has(reference)) continue;
          if (seen.has('payment:' + reference)) continue;
          seen.add('payment:' + reference);
        }
        if (!enabled) continue;
        const expires = Date.parse(event.occurredAt) + (progress.has(event.type) ? 60000 : 900000);
        if (expires > Date.now()) group(batch, { ...event, expires });
      }
      pending.push(...batch);
    },
    next() {
      const now = Date.now();
      while (pending.length) {
        const card = visibleCard(pending[0], now);
        if (card) return card;
        pending.shift();
      }
      return null;
    },
    finish() { pending.shift(); },
  };
}

// Only the authorized workout /paid response has posted Silver. A balance,
// projection or pending ring count cannot confirm a transaction.
function workoutReceipts(body, participants, since) {
  if (!body?.sessionId || body.mode !== 'live' || body.simulation || !participants?.length) return [];
  return body.learners.flatMap(({ learnerId, entries }) => {
    if (!participants.includes(learnerId)) return [];
    return entries.filter(e => e.txnId && e.silver > 0 && Date.parse(e.at) >= since)
      .map(({ txnId, at, silver }) => ({
        id: txnId, transactionRef: txnId, occurredAt: at, amount: silver, subjects: [learnerId],
        type: 'silver.earned', contexts: ['fitness'], ruleId: 'rings',
      }));
  });
}
