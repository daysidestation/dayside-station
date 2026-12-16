/**
 * Maps state-gate evaluations to the read-only binary sensor HA shows for one
 * exposed gate and subject. An evaluation counts only while it covers now: its
 * period has started and not ended (`period.endsAt`), and its `validUntil` has
 * not passed. Of those, the latest started wins. Only `satisfied` is on;
 * `indeterminate`, no evaluation, or one that has run out is unavailable, so a
 * missed rollover shows as unknown rather than yesterday's answer.
 *
 * `nextGateChangeAt` is when that answer can next change on time alone, so
 * the stream can re-read then without waiting for a state-gates event.
 *
 * @module home-assistant-bridge/domain/entities
 */

const sameSubject = (a, b) => a?.kind === b?.kind && a?.id === b?.id;
const isInstant = value => typeof value === 'number' && Number.isFinite(value);
const forGate = (evaluations, gateId, subject) => evaluations.filter(e => e.gateId === gateId && sameSubject(e.subject, subject));

/** Whether an evaluation answers for `now`: started, not ended, not expired. */
function covers(evaluation, now) {
  const { startsAt, endsAt } = evaluation.period ?? {};
  if (!(startsAt <= now)) return false;
  if (isInstant(endsAt) && endsAt <= now) return false;
  if (isInstant(evaluation.validUntil) && evaluation.validUntil <= now) return false;
  return true;
}

export function gateEntityState(evaluations, gateId, subject, now) {
  const current = forGate(evaluations, gateId, subject)
    .filter(e => covers(e, now))
    .sort((a, b) => b.period.startsAt - a.period.startsAt)[0];
  if (!current || current.state === 'indeterminate') return { on: false, available: false, attributes: { gate_id: gateId, subject: `${subject.kind}:${subject.id}` } };
  return {
    on: current.state === 'satisfied',
    available: true,
    attributes: {
      gate_id: gateId, subject: `${subject.kind}:${subject.id}`, state: current.state,
      reasons: (current.reasons ?? []).map(r => r.code), expires_at: current.validUntil ?? null,
      revision: current.householdRevision ?? null,
    },
  };
}

/** The earliest future validUntil, period end or period start for this gate and subject; null if none. */
export function nextGateChangeAt(evaluations, gateId, subject, now) {
  let next = null;
  for (const e of forGate(evaluations, gateId, subject)) {
    for (const at of [e.validUntil, e.period?.endsAt, e.period?.startsAt]) {
      if (isInstant(at) && at > now && (next === null || at < next)) next = at;
    }
  }
  return next;
}
