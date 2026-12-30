import { periodKey } from "../domain/support.mjs";

const OWN_PERIOD = new Set([undefined, null, '$period']);

/** The periods a gate reads besides its own: named in its claims, or in a gate it refers to. */
function namedPeriods(graph, gateId, seen = new Set()) {
  if (seen.has(gateId)) return [];
  seen.add(gateId);
  const found = [];
  const walk = node => {
    if (!node) return;
    const claim = node.kind === 'comparison' ? node.claim : node.kind === 'claim' ? node : null;
    if (claim && !OWN_PERIOD.has(claim.period)) found.push(periodKey(claim.period));
    if (node.kind === 'reference') found.push(...namedPeriods(graph, node.gateId, seen));
    (node.children ?? []).forEach(walk);
    walk(node.child);
    walk(node.where);
  };
  walk(graph.gates.get(gateId)?.expression);
  return found;
}

/**
 * Which earlier evaluations still stand, so that one changed fact does not
 * evaluate every gate of every learner for every past day again. The state
 * keeps all of them: by December 2026 one change evaluated 5,600 gates, and a
 * workout with four riders stopped the server for four to five seconds at a time.
 *
 * An evaluation reads the policy, the facts of its own period and of the
 * periods its gate names, and the clock; and it says itself when the clock next
 * matters (`validUntil`). It stands when none of those moved. The first
 * evaluation after a start, or under another policy or timezone, is a full one.
 */
export class UnchangedEvaluations {
  #derived = new Map();

  #basis({ graph, timezone }) { return `${graph.digest}|${graph.policyRevision}|${timezone}`; }

  /** A full or partial evaluation was saved: the next one may build on it. */
  derived({ householdId, graph, timezone }) { this.#derived.set(householdId, this.#basis({ graph, timezone })); }

  /** @returns {(evaluation: object) => boolean} */
  since({ householdId, graph, timezone, before, snapshot, now }) {
    if (!before || this.#derived.get(householdId) !== this.#basis({ graph, timezone })) return () => false;
    const old = new Set(before.assertions);
    const next = new Set(snapshot.assertions);
    const touched = new Set([
      ...before.assertions.filter(item => !next.has(item)),
      ...snapshot.assertions.filter(item => !old.has(item)),
    ].map(item => periodKey(item.period)));
    const gates = new Map();
    const gateTouched = gateId => {
      if (!gates.has(gateId)) gates.set(gateId, namedPeriods(graph, gateId).some(key => touched.has(key)));
      return gates.get(gateId);
    };
    return evaluation => evaluation.policyRevision === graph.policyRevision
      && evaluation.validFrom <= now
      && (evaluation.validUntil == null || evaluation.validUntil > now)
      && !touched.has(periodKey(evaluation.period))
      && !gateTouched(evaluation.gateId);
  }
}

export default UnchangedEvaluations;
