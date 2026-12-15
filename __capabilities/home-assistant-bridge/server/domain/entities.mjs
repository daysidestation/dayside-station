/**
 * Maps state-gate evaluations to the read-only binary sensor HA shows for one
 * exposed gate and subject. The latest period that has started wins. Only
 * `satisfied` is on; `indeterminate` or no evaluation is unavailable.
 *
 * @module home-assistant-bridge/domain/entities
 */

const sameSubject = (a, b) => a?.kind === b?.kind && a?.id === b?.id;

export function gateEntityState(evaluations, gateId, subject, now) {
  const current = evaluations
    .filter(e => e.gateId === gateId && sameSubject(e.subject, subject) && e.period.startsAt <= now)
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
