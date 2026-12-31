/**
 * What the policy's answer about one caller comes to, once each target and owner
 * was put to the evaluator: covered, not_covered, depends (with its limits) or
 * unknown (with the reason). Nothing here decides access. It only sums up
 * decisions `AccessService.explain` already made.
 * __docs/reference/iam/access-model.md
 */
const reaches = row => row.status === 'covered' || row.status === 'depends';
const unique = list => [...new Map(list.map(row => [JSON.stringify(row), row])).values()];
const limited = limits => ({ status: 'depends', limits });

export const covered = () => ({ status: 'covered' });
export const unknown = reason => ({ status: 'unknown', reason });
/** Without a reason, no rule gives it. */
export const notCovered = reason => ({ status: 'not_covered', ...(reason && reason !== 'forbidden' ? { reason } : {}) });

/** One explained decision. Signing in is the ordinary requirement, so wanting only that is covered. */
export function outcomeOf(decision, { proof = [], checks = [] }) {
  const { effect, reason, conditional, unmetConditions = [] } = decision;
  if (effect === 'allow') return covered();
  if (effect === 'unavailable') return unknown(reason);
  // The evaluator accepts any one of the declared proofs.
  const byProof = limited([{ kind: 'proof', anyOf: proof.filter(kind => kind !== 'open') }]);
  if (effect === 'challenge') return byProof;
  // Every other check passed: the evaluator only reports this once nothing else refuses.
  if (conditional && reason === 'unauthenticated' && unmetConditions.length === 1 && unmetConditions[0] === 'session') {
    if (!proof.includes('session')) return byProof.limits[0].anyOf.length ? byProof : notCovered();
    return checks.length ? limited([{ kind: 'check', checks: [...checks] }]) : covered();
  }
  return notCovered(reason);
}

/**
 * The answer over all the cases of one permission. A case has its outcome and,
 * where they matter, its `target` and whose record it is (`owner`: own or
 * others). A case with no target stands for every target no rule names.
 */
export function settle(cases, type) {
  const lost = cases.find(row => row.status === 'unknown');
  if (lost || !cases.length) return unknown(lost?.reason ?? 'target_unavailable');
  const reached = cases.filter(reaches);
  if (!reached.length) return notCovered((cases.find(row => row.reason === 'explicit_denial') ?? cases[0]).reason);
  const limits = reached.flatMap(row => row.limits ?? []);
  const named = cases.filter(row => row.target);
  const rest = cases.filter(row => !row.target);
  const only = unique(named.filter(reaches).map(row => row.target));
  const except = unique(named.map(row => row.target)).filter(target => !only.some(row => row.id === target.id));
  if (rest.some(reaches)) {
    if (except.length) limits.push({ kind: 'target', type, except });
  } else if (rest.length || except.length) limits.push({ kind: 'target', type, only });
  const [own, others] = ['own', 'others'].map(owner => cases.filter(row => row.owner === owner));
  if (own.length && others.length && own.some(reaches) !== others.some(reaches)) {
    limits.push({ kind: 'owner', of: own.some(reaches) ? 'own' : 'others' });
  }
  if (!limits.length && reached.length < cases.length) limits.push({ kind: 'target', type });
  return limits.length ? limited(unique(limits)) : covered();
}

// Requirements on the same kind of target must hold for the same target.
function meet(results) {
  const ids = [...new Map(results.flatMap(row => row.cases).filter(row => row.target).map(row => [row.target.id, row.target])).values()];
  const owners = [...new Set(results.flatMap(row => row.cases).map(row => row.owner).filter(Boolean))];
  const merged = [];
  // A requirement with no case for "any other target" has named all there are, such as the one that was chosen.
  const others = results.every(row => row.cases.some(entry => !entry.target)) ? [null] : [];
  for (const target of [...ids, ...others]) {
    for (const owner of owners.length ? owners : [undefined]) {
      const parts = results.map(({ cases }) => {
        const own = cases.filter(row => !owner || !row.owner || row.owner === owner);
        const named = target ? own.filter(row => row.target?.id === target.id) : [];
        const found = named.length ? named : own.filter(row => !row.target);
        return found.find(reaches) ?? found[0] ?? notCovered();
      });
      const missing = parts.find(row => !reaches(row));
      merged.push({ ...(missing ? notCovered(missing.reason) : { status: 'covered', limits: parts.flatMap(row => row.limits ?? []) }),
        ...(target ? { target } : {}), ...(owner ? { owner } : {}) });
    }
  }
  return settle(merged, results[0].type);
}

// Facts come from a resolved request or a synthetic review, never from the
// caller's choice of permissions. A general review has no request facts.
export function operationCoverage({ id, needs, conditions = {} }, results, facts = {}) {
  const checks = needs.flatMap(action => {
    const condition = conditions[action];
    if (condition && facts[condition] === false) return [];
    if (condition && facts[condition] !== true) return [{ id: action, ...unknown('condition_unverified') }];
    return [results.get(action) ?? { id: action, ...unknown('not_reviewable') }];
  });
  return { id, ...together(checks) };
}

/** An operation with several requirements is covered only with all of them. */
export function together(results) {
  const missing = results.filter(row => row.status === 'not_covered');
  if (missing.length) return { ...notCovered(missing[0].reason), missing: missing.map(row => row.id) };
  const lost = results.find(row => row.status === 'unknown');
  if (lost) return unknown(lost.reason);
  const targeted = results.filter(row => row.cases?.some(entry => entry.target && !entry.option));
  const limits = results.filter(row => !targeted.includes(row)).flatMap(row => row.limits ?? []);
  for (const type of new Set(targeted.map(row => row.type))) {
    const group = targeted.filter(row => row.type === type);
    // One without a rule of its own for a target still answers for each of them.
    const joint = meet(group);
    if (joint.status === 'not_covered') return { ...joint, missing: group.map(row => row.id) };
    limits.push(...joint.limits ?? []);
  }
  return limits.length ? limited(unique(limits)) : covered();
}
