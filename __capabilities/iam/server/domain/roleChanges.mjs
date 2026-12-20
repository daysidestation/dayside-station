import { DomainInvariantError, ValidationError } from '#domains/core/errors/index.mjs';
import { describeRoles, futureRolePermissions } from './roleGrants.mjs';

const invalid = () => new ValidationError('Invalid role change', { code: 'invalid_binding' });
const only = (value, keys) => value && Object.keys(value).every(key => keys.includes(key));
const builtIn = id => ['owner', 'admin', 'member'].includes(id);

export function applyRoleChange(policy, candidate, permissions) {
  const roles = policy.roles ?? [];
  let next;
  if (candidate.householdId !== policy.householdId) throw invalid();
  if (candidate.kind === 'saveRole' && only(candidate, ['householdId', 'kind', 'role'])) {
    const role = candidate.role;
    if (!role || builtIn(role.id)) throw invalid();
    next = { ...policy, roles: roles.some(row => row.id === role.id)
      ? roles.map(row => row.id === role.id ? role : row) : [...roles, role] };
  } else if (candidate.kind === 'retireRole' && only(candidate, ['householdId', 'kind', 'roleId'])) {
    const { roleId } = candidate;
    if (builtIn(roleId) || !roles.some(role => role.id === roleId)) throw invalid();
    if (policy.assignments?.some(row => row.roleId === roleId) || roles.some(row => row.parents.includes(roleId))) {
      throw new DomainInvariantError('Role is still referenced', { code: 'stale_revision' });
    }
    next = { ...policy, roles: roles.filter(row => row.id !== roleId) };
  } else throw invalid();
  describeRoles(next, permissions);
  return next;
}

const difference = (left, right, key = JSON.stringify) => left.filter(entry => !right.some(other => key(other) === key(entry)));
const futureKey = source => JSON.stringify([source.path, source.defaultRole, source.serviceId,
  Array.isArray(source.effects) ? [...source.effects].sort() : source.effects]);
const leaves = role => role ? [...role.direct.map(action => ({ action, path: [role.id] })), ...role.inherited] : [];
const fixed = (policy, entries) => entries.filter(entry => policy.roles?.find(role => role.id === entry.path.at(-1))?.direct.includes(entry.action));
const actions = rows => [...new Set(rows.map(entry => entry.action))];

// Compare sources as well as leaves: adding a future path or a second path to
// an existing permission is an authority change even when effective access is unchanged.
export function describeRoleChanges(policy, next, permissions) {
  const prior = describeRoles(policy, permissions, { validatePermissions: false });
  const proposed = describeRoles(next, permissions);
  return [...new Set([...prior.map(r => r.id), ...proposed.map(r => r.id)])].filter(id => !builtIn(id)).flatMap(roleId => {
    const before = prior.find(r => r.id === roleId) ?? null;
    const after = proposed.find(r => r.id === roleId) ?? null;
    const beforeDefinition = policy.roles?.find(r => r.id === roleId) ?? null;
    const afterDefinition = next.roles?.find(r => r.id === roleId) ?? null;
    if (JSON.stringify([before, beforeDefinition]) === JSON.stringify([after, afterDefinition])) return [];
    const beforeLeaves = leaves(before), afterLeaves = leaves(after);
    const addedFixed = difference(fixed(next, afterLeaves), fixed(policy, beforeLeaves));
    const removedFixed = difference(fixed(policy, beforeLeaves), fixed(next, afterLeaves));
    const newPaths = difference(afterLeaves, beforeLeaves);
    const retiredPaths = difference(beforeLeaves, afterLeaves);
    const addedSources = [...newPaths, ...difference(addedFixed, newPaths)];
    const removedSources = [...retiredPaths, ...difference(removedFixed, retiredPaths)];
    const withActions = source => ({ ...source, actions: futureRolePermissions(source, permissions).map(p => p.id) });
    const addedFuture = difference(after?.future ?? [], before?.future ?? [], futureKey).map(withActions);
    const removedFuture = difference(before?.future ?? [], after?.future ?? [], futureKey).map(withActions);
    return [{ roleId, before, after, added: difference(actions(afterLeaves), actions(beforeLeaves)),
      removed: difference(actions(beforeLeaves), actions(afterLeaves)), addedSources, removedSources, addedFuture, removedFuture }];
  });
}
