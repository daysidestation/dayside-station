/**
 * Roles for test harnesses. They exist only inside a synthetic installation: the fence
 * decides that, before any policy is read. Household policy refuses these names.
 *
 * Each role is one capability. opusDei is a bundle of the seven and has none of its own,
 * so the audit always names the capability that was used.
 */
const capabilities = Object.freeze({
  oculusDei: 'read',
  spiritusDei: 'write',
  manusDei: 'execute',
  incarnatioDei: 'impersonate',
  angelusDei: 'inject',
  tempusDei: 'clock',
  verbumDei: 'provision',
});

export const harnessCapabilities = Object.freeze(Object.keys(capabilities));
export const harnessRoles = Object.freeze([...harnessCapabilities, 'opusDei']);

/** The capabilities these roles stand for, or null when one of them is unknown. */
export function expandHarnessRoles(roles) {
  if (!Array.isArray(roles) || !roles.length || !roles.every(role => harnessRoles.includes(role))) return null;
  return harnessCapabilities.filter(id => roles.includes(id) || roles.includes('opusDei'));
}

export const harnessActionOf = id => 'harness.' + capabilities[id];

/** The harness's own operations. They are registered only when the fence is open. */
export const harnessActions = Object.freeze(harnessCapabilities.map(id => Object.freeze({
  id: harnessActionOf(id), scope: 'household', callerKinds: ['service'], surfaces: ['service'], proof: ['service'],
})));

/**
 * Grants for one action, in the shape the ordinary evaluator reads. Every effect of the
 * action must be covered, so a read that also writes needs both roles.
 */
export function harnessGrants({ held, action, permissions, actor }) {
  if (action.scope === 'system') return [];
  const effects = action.id.startsWith('harness.') ? [action.id.slice('harness.'.length)]
    : permissions.find(row => row.id === action.id)?.effects ?? [];
  const used = held.filter(id => effects.includes(capabilities[id]));
  if (!effects.length || !effects.every(effect => used.some(id => capabilities[id] === effect))) return [];
  return used.map(id => ({ id: 'harness:' + id, roleId: id, paths: [[id]], source: 'harness', action: action.id,
    grantee: { kind: actor.kind, id: actor.id }, scope: 'household', effect: 'allow' }));
}

/** The capabilities behind a grant result, as one audit value. */
export function usedCapabilities(sources) {
  const ids = (sources ?? []).filter(id => id.startsWith('harness:')).map(id => id.slice('harness:'.length));
  return ids.length ? ids.join('-') : null;
}
