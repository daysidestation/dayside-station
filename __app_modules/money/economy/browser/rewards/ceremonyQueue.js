import { workoutReceipts } from '@/lib/economy/rewardCeremony.js';

const payment = new Set(['silver.earned','pearl.earned','gold.received','week.settled']);
const results = new Set(['gem.leading','gem.won','gem.shared','pearl.progressed','medallion.earned','trophy.unlocked']);
const progress = new Set(['pearl.progressed','gem.leading']);
const compatible = new Set(['silver.earned','pearl.earned','pearl.progressed']);

// The feed retains its first event until reset. Anchor surface claims to it so
// another mounted reader can retain them without a persistent identity cache.
const claims = new WeakMap();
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
  const last = batch.at(-1);
  if (last && compatible.has(event.type) && event.type === last.type && event.ruleId === last.ruleId
      && event.week === last.week && JSON.stringify(event.subjects) === JSON.stringify(last.subjects)) {
    const field = event.type === 'pearl.progressed' ? 'delta' : 'amount';
    last[field] = Number((last[field] + event[field]).toFixed(6));
    last.expires = Math.min(last.expires, event.expires);
  } else batch.push(event);
}

// One queue per mounted audience and surface. The feed is cumulative. Advance
// only over new deliveries and remember receipts also supplied by Fitness.
export function createCeremonyQueue({ context, period, participants, learnerId, workoutPaid }, surfaceId, resetKey) {
  const mountedAt = Date.now();
  const receipts = (body, since = mountedAt) => context === 'fitness' && (period ?? 'current') === 'current'
    ? workoutReceipts(body, participants, since) : [];
  const initial = receipts(workoutPaid, 0);
  let seen = new Set(initial.flatMap(event => ['id:' + event.id, 'payment:' + paymentKey(event)]));
  let offset = 0;
  let pending = [];
  return {
    accept(events, body, enabled) {
      if (!offset && events.length) {
        const anchor = events[0];
        if (!claims.has(anchor)) claims.set(anchor, new Map());
        const surfaces = claims.get(anchor);
        const scope = JSON.stringify([resetKey, surfaceId]);
        if (surfaces.has(scope)) {
          const shared = surfaces.get(scope);
          for (const id of seen) shared.add(id);
          seen = shared;
        } else surfaces.set(scope, seen);
      }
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
      while (pending.length && pending[0].expires <= Date.now()) pending.shift();
      return pending[0] ?? null;
    },
    finish() { pending.shift(); },
  };
}
