const unavailable = Object.freeze({ effect: 'unavailable', reason: 'policy_adapter_unavailable' });
const priority = ['allow', 'challenge', 'unavailable', 'deny'];

export async function checkPolicies(input, iam, domains) {
  if (!['allow', 'challenge'].includes(iam.effect)) return iam;
  let decision = iam;
  let validUntil = null;
  const consumers = [];
  const checks = input.action.checks ?? (input.action.policyDomain ? [input.action.policyDomain] : []);
  for (const name of checks) {
    let verdict = unavailable;
    try {
      const evaluator = Object.hasOwn(domains, name) && domains[name];
      const result = await evaluator.check(input);
      if (priority.includes(result?.effect) && typeof result.reason === 'string' && /^[a-z][a-z_0-9]*$/.test(result.reason ?? '')) {
        verdict = result;
      } else if (name === input.action.policyDomain && result?.effect === undefined && typeof result?.allowed === 'boolean') {
        verdict = result.allowed ? { effect: 'allow', validUntil: result.validUntil }
          : { effect: 'deny', reason: 'domain_policy_denied' };
      }
      if (verdict.validUntil != null) {
        if (!Number.isFinite(verdict.validUntil)) verdict = unavailable;
        else validUntil = Math.min(validUntil ?? Infinity, verdict.validUntil);
      }
    } catch {
      verdict = unavailable;
    }
    if (verdict.effect === 'allow' && verdict.consume) consumers.push(verdict.consume);
    if (priority.indexOf(verdict.effect) > priority.indexOf(decision.effect)) decision = verdict;
    if (decision.effect === 'deny') break;
  }
  return { effect: decision.effect, reason: decision.reason, validUntil, consumers };
}

export function createRunAuthorized({ catalog, authenticate, accessService, loaders }) {
  return async function runAuthorized({ actor, operation, resourceId, proof }, effect) {
    const joined = operation && catalog.registeredDispatchSurface?.(operation);
    const entry = joined === operation ? joined
      : operation && !catalog.contractVariants?.(operation)?.length && catalog.surface(operation);
    if (!entry) return { effect: 'deny', reason: 'unknown_operation' };
    const target = entry.projectionId ?? entry.effectTarget;
    if (!loaders || !Object.hasOwn(loaders, target)) return unavailable;
    const identify = () => authenticate(actor, proof, entry);
    let executing = false;
    try {
      const ctx = await identify();
      if (!ctx?.actor) return { effect: 'deny', reason: 'unauthenticated' };
      const resource = await loaders[target](resourceId, ctx, entry);
      const revalidate = async () => {
        const current = await identify();
        return current?.actor?.id === ctx.actor.id && current.actor.kind === ctx.actor.kind
          && current.householdId === ctx.householdId && current.surface === ctx.surface
          && current.evidence?.find(item => item.kind === 'session')?.ref
            === ctx.evidence?.find(item => item.kind === 'session')?.ref;
      };
      const invoke = value => {
        executing = true;
        return effect(value, target);
      };
      const result = entry.kind === 'data'
        ? await invoke(await accessService.resolveDataContext(ctx, entry.action, resource, target, revalidate))
        : await accessService.runAuthorized({
          ctx, resource, action: entry.action, operationId: await entry.operationIdFor?.(actor, ctx), revalidate,
        }, invoke);
      return { effect: 'allow', reason: 'granted', result };
    } catch (error) {
      if (executing) throw error;
      if (['challenge', 'deny', 'unavailable'].includes(error?.accessDecision?.effect)) return error.accessDecision;
      if (error?.code === 'stale_revision') return { effect: 'deny', reason: error.code };
      return unavailable;
    }
  };
}

// Only a server-selected projection may run under the approver's authority.
export async function runSupportCount({ sessions, requester, supportId, current, runAuthorized, count }) {
  const row = sessions.lookup(supportId, requester);
  if (!row) return sessions.denyUse(supportId, requester);
  const { subject, approver } = row;
  const { householdId, accountId } = subject;
  const self = approver.actor.id === accountId;
  let invoked = false;
  try {
    const result = await runAuthorized({
      ctx: { ...approver, surface: 'browser' },
      action: self ? 'access.sessions.self' : 'access.sessions.manage',
      resource: { type: 'sessions', id: householdId, householdId, ownerId: self ? subject.personId : null },
      revalidate: () => current(row),
    }, ({ decision }) => {
      invoked = true;
      return sessions.perform({
        requester, supportId, householdId, action: 'sessions.count', policyRevision: decision.policyRevision,
      }, () => count({ householdId, accountId }));
    });
    return invoked ? result : sessions.deny(row, result?.policyRevision);
  } catch (error) {
    if (!invoked) sessions.deny(row, error?.accessDecision?.policyRevision);
    throw error;
  }
}
