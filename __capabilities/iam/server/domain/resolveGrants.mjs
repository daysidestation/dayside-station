function matches(grant, ctx, action, resource) {
  if (grant.action !== action.id || (grant.resourceType && grant.resourceType !== resource.type)) return false;
  if (grant.resource && (grant.resource.type !== resource.type || grant.resource.id !== resource.id)) return false;
  if (grant.targetBinding && grant.targetBinding !== resource.binding) return false;
  const { actor, membership } = ctx;
  if (grant.scope === 'self' && (!resource.ownerId || resource.ownerId !== membership?.personId)) return false;
  const { kind, id } = grant.grantee;
  if (kind === actor.kind) return actor.id === id;
  if (actor.kind !== 'account') return false;
  switch (kind) {
    case 'role': return (action.scope === 'system' ? ctx.installationRoles : membership?.roles)?.includes(id);
    case 'group': return membership?.groups?.includes(id);
    case 'age': return membership?.ageClass === id;
    case 'person': return membership?.personId === id;
    default: return false;
  }
}

// The caller verifies proof, membership and action authority before consulting grants.
export function resolveGrants(ctx, action, resource, policy, evaluator = 'candidate', roleGrants = [], simulatedRole = null) {
  const revision = policy?.revision;
  let handedOver = false;
  const result = (effect, reason, rows = []) => {
    const roleSources = rows.filter(row => row.paths).map(({ id, roleId, paths, source }) => ({ id, roleId, paths, source }));
    const mandatoryLimits = rows.filter(row => row.effect === 'deny' && row.mandatory !== false)
      .map(({ id, effect }) => ({ id, effect }));
    const exceptions = rows.filter(row => !row.source && row.mandatory === false
      && ['person', 'account', 'device', 'service'].includes(row.grantee.kind)).map(({ id, effect }) => ({ id, effect }));
    return { effect, reason, revision, sources: [...new Set(rows.map(row => row.id))].sort(),
      // A household role's pattern hands this administrator-level permission to the caller.
      ...(effect === 'allow' && handedOver ? { delegated: true } : {}),
      ...(roleSources.length ? { roleSources } : {}),
      ...(exceptions.length ? { exceptions } : {}),
      ...(mandatoryLimits.length ? { mandatoryLimits } : {}) };
  };
  const system = action.scope === 'system';
  if (!Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(policy.grants)
      || (policy.householdId !== undefined && policy.householdId !== resource.householdId)
      || resource.householdId !== (system ? null : ctx.householdId)) return result('deny', 'foreign_resource');

  // An enrolled device needs both its standing device grant and its owner's
  // assigned access. Resolve owner grants as policy metadata, without a session.
  if (action.relationship === 'device-owner' && ctx.actor.kind === 'device') {
    if (!ctx.membership?.active || ctx.membership.personId !== resource.ownerId
        || ctx.membership.accountId !== ctx.deviceOwner?.accountId) return result('deny', 'forbidden');
    const descriptor = { ...action, relationship: null };
    const device = resolveGrants(ctx, descriptor, resource, policy, evaluator, roleGrants, simulatedRole);
    if (device.effect !== 'allow') return device;
    const owner = resolveGrants({ ...ctx, actor: { kind: 'account', id: ctx.membership.accountId } },
      descriptor, resource, policy, evaluator, roleGrants, simulatedRole);
    if (owner.effect !== 'allow') return owner;
    const roleSources = [...device.roleSources ?? [], ...owner.roleSources ?? []];
    const exceptions = [...device.exceptions ?? [], ...owner.exceptions ?? []];
    return { ...owner, sources: [...new Set([...device.sources, ...owner.sources])].sort(),
      ...(roleSources.length ? { roleSources } : {}), ...(exceptions.length ? { exceptions } : {}) };
  }
  const selectedContext = simulatedRole !== null && ctx.membership
    ? { ...ctx, membership: { ...ctx.membership, roles: [simulatedRole] } } : null;
  const applicable = row => {
    if (!selectedContext || system || row.grantee.kind !== 'role') return matches(row, ctx, action, resource);
    // Preserve restrictions attached to the actual roles as well as the
    // selected role. Only role-derived allows are replaced.
    return matches(row, selectedContext, action, resource)
      || (row.effect === 'deny' && matches(row, ctx, action, resource));
  };
  const mandatory = row => row.effect === 'deny' && row.mandatory !== false;
  const limits = (policy.installationLimits ?? []).filter(row => mandatory(row) && applicable(row));
  if (limits.length) return result('deny', 'explicit_denial', limits);
  const rows = policy.grants.filter(row => (row.scope === 'system') === system && applicable(row));
  const restrictions = rows.filter(mandatory);
  if (restrictions.length) return result('deny', 'explicit_denial', restrictions);
  const inherited = system ? [] : roleGrants.filter(applicable);
  handedOver = inherited.some(row => row.delegated === true);
  // Both evaluators receive only current matching grants after mandatory limits.
  // The baseline selects the highest priority rows in a single pass.
  if (evaluator === 'baseline') {
    const rank = { person: 3, account: 3, device: 3, service: 3, anonymous: 3, group: 2, role: 1 };
    let priority = 0;
    let winners = [];
    for (const row of [...rows, ...inherited]) {
      const value = inherited.includes(row) ? 1 : rank[row.grantee.kind];
      if (!Number.isInteger(value) || value < priority) continue;
      if (value > priority) winners = [];
      priority = value;
      winners.push(row);
    }
    if (!winners.length) return result('deny', 'forbidden');
    return winners.some(row => row.effect !== 'allow')
      ? result('deny', 'explicit_denial', winners) : result('allow', 'granted', winners);
  }
  for (const kinds of [['person', 'account', 'device', 'service', 'anonymous'], ['group'], ['role']]) {
    const tier = rows.filter(row => kinds.includes(row.grantee.kind));
    if (kinds.includes('role')) tier.push(...inherited);
    if (!tier.length) continue;
    return tier.every(row => row.effect === 'allow')
      ? result('allow', 'granted', tier) : result('deny', 'explicit_denial', tier);
  }
  return result('deny', 'forbidden');
}
