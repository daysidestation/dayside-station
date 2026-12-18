import { isAccessIdentifier } from '../value-objects/Membership.mjs';
import { isResourceId } from '../value-objects/ResourceRef.mjs';

const targetRank = { system: 0, household: 1, room: 2, device: 3, group: 4, role: 4, age: 4, guestKind: 4, person: 5 };
const ambientTargets = new Set(['system', 'household']);
const ageClasses = new Set(['adult', 'teen', 'child', 'unknown']);
const guestKinds = new Set(['named', 'unnamed']);
const valueKeys = ['profileId', 'floorProfileId', 'requiredEntitlement'];
const bindingKeys = new Set(['id', 'action', 'target', 'resource', 'overridable', 'period', ...valueKeys]);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) => object(value) && Object.keys(value).every(key => keys.includes(key));
const profileSetKey = profiles => JSON.stringify([...new Set(profiles)].sort());
const resourceRank = resource => resource?.id !== undefined ? 2 : resource ? 1 : 0;
const rank = row => targetRank[row.target.kind] * 3 + resourceRank(row.resource);
const fieldError = (field, code = 'invalid_binding', details = {}) => ({ field, code, ...details });

function matchesAudience(target, participant) {
  switch (target.kind) {
    case 'group': return participant.groups?.includes(target.id) === true;
    case 'role': return participant.roles?.includes(target.id) === true;
    case 'age': return participant.ageClass === target.id;
    case 'guestKind': return participant.guestKind === target.id;
    case 'person': return participant.personId === target.id;
    default: return false;
  }
}

function matchesTarget(target, ctx, participant) {
  switch (target.kind) {
    case 'household': return ctx.householdId !== null;
    case 'system': return true;
    case 'room': return ctx.roomId === target.id;
    case 'device': return ctx.deviceId === target.id;
    default: return matchesAudience(target, participant);
  }
}

function matchesResource(selector, resource) {
  return !selector || (resource?.type === selector.type && (selector.id === undefined || resource.id === selector.id));
}

function overlap(first, second, members) {
  if (first.kind === second.kind && first.id === second.id) return true;
  if (targetRank[first.kind] !== targetRank.role || first.kind === 'guestKind' || second.kind === 'guestKind') return false;
  if (first.kind === 'age' && second.kind === 'age') return false;
  return members.some(member => member.active !== false && matchesAudience(first, member) && matchesAudience(second, member));
}

function validTarget(target, householdId) {
  if (!only(target, ['kind', 'id']) || !Object.hasOwn(targetRank, target.kind)) return false;
  if (householdId === null) return target.kind === 'system' && target.id === undefined;
  if (ambientTargets.has(target.kind)) return target.kind === 'household' && target.id === undefined;
  if (target.kind === 'age') return ageClasses.has(target.id);
  if (target.kind === 'guestKind') return guestKinds.has(target.id);
  return isAccessIdentifier(target.id);
}

function validateBinding(row, field, householdId, catalog, seen) {
  if (!object(row) || Object.keys(row).some(key => !bindingKeys.has(key))) return [fieldError(field)];
  const errors = [];
  if (!isAccessIdentifier(row.id) || seen.has(row.id)) errors.push(fieldError(field + '.id'));
  seen.add(row.id);
  if (!isAccessIdentifier(row.action) || (catalog && !catalog.action?.(row.action))) errors.push(fieldError(field + '.action'));
  const target = row.target;
  if (!validTarget(target, householdId) || (catalog && ['room', 'device', 'group', 'role', 'person'].includes(target.kind)
      && !catalog.target?.(target))) errors.push(fieldError(field + '.target'));
  if (Object.hasOwn(row, 'resource')) {
    const valid = only(row.resource, ['type', 'id']) && isAccessIdentifier(row.resource.type)
      && (row.resource.id === undefined || isResourceId(row.resource.id));
    if (!valid || (catalog && !catalog.resource?.(row.resource, row.action))) errors.push(fieldError(field + '.resource'));
  }
  const keys = valueKeys.filter(key => Object.hasOwn(row, key));
  if (keys.length !== 1) errors.push(fieldError(field));
  for (const key of keys) {
    const validReference = key === 'requiredEntitlement' ? catalog?.entitlement : catalog?.profile;
    if (!isAccessIdentifier(row[key]) || (catalog && !validReference?.(row[key], row.action))) {
      errors.push(fieldError(field + '.' + key));
    }
  }
  if (Object.hasOwn(row, 'overridable') && (keys[0] !== 'requiredEntitlement' || !isAccessIdentifier(row.overridable)
      || (catalog && !catalog.override?.(row.action, row.overridable, row.requiredEntitlement)))) {
    errors.push(fieldError(field + '.overridable'));
  }
  if (Object.hasOwn(row, 'period') && (keys[0] !== 'requiredEntitlement'
      || !only(row.period, ['kind', 'id']) || !['instant', 'interval', 'occurrence', 'local_day', 'local_week'].includes(row.period.kind)
      || typeof row.period.id !== 'string' || !row.period.id.length || row.period.id.length > 128)) {
    errors.push(fieldError(field + '.period'));
  }
  return errors;
}

function validateGroups(groups, householdId, catalog) {
  if (!Array.isArray(groups) || (householdId === null && groups.length > 0)) return [fieldError('groupProfiles')];
  const errors = [];
  const seen = new Set();
  for (const [index, group] of groups.entries()) {
    const field = 'groupProfiles[' + index + ']';
    if (!only(group, ['profiles', 'use']) || !Array.isArray(group.profiles) || group.profiles.length < 2
        || new Set(group.profiles).size !== group.profiles.length || !group.profiles.every(isAccessIdentifier)
        || !isAccessIdentifier(group.use) || seen.has(profileSetKey(group.profiles))) {
      errors.push(fieldError(field));
      continue;
    }
    seen.add(profileSetKey(group.profiles));
    if (catalog && (!group.profiles.every(id => catalog.profile?.(id)) || !catalog.profile?.(group.use))) {
      errors.push(fieldError(field));
    }
  }
  return errors;
}

/** With a catalog, validate tenant-owned references and overlap in the proposed roster. */
export function validateBindings({ householdId, bindings, groupProfiles }, catalog = null) {
  if (householdId !== null && !isAccessIdentifier(householdId)) return [fieldError('householdId')];
  if (!Array.isArray(bindings)) return [fieldError('bindings')];
  const errors = validateGroups(groupProfiles, householdId, catalog);
  const seen = new Set();
  const defaults = new Map();
  const members = (catalog?.members ?? []).filter(member => member.householdId === householdId);
  for (const [index, row] of bindings.entries()) {
    const field = 'bindings[' + index + ']';
    const invalid = validateBinding(row, field, householdId, catalog, seen);
    errors.push(...invalid);
    if (invalid.length || !row.profileId) continue;
    const key = JSON.stringify([row.action, rank(row), row.resource?.type ?? null, row.resource?.id ?? null]);
    const peers = defaults.get(key) ?? [];
    for (const peer of peers) {
      if (row.profileId !== peer.profileId && overlap(peer.target, row.target, members)) {
        errors.push(fieldError(field, 'ambiguous_binding', { bindingIds: [peer.id, row.id] }));
      }
    }
    peers.push(row);
    defaults.set(key, peers);
  }
  return errors;
}

function selectDefault(rules) {
  let highest = -1;
  let profiles = new Set();
  for (const rule of rules) {
    if (!rule.profileId) continue;
    const priority = rank(rule);
    if (priority > highest) {
      highest = priority;
      profiles = new Set([rule.profileId]);
    } else if (priority === highest) {
      profiles.add(rule.profileId);
    }
  }
  return profiles;
}

function denial(reason, policy, installationPolicy, matched = []) {
  return Object.freeze({ effect: 'deny', reason, matchedBindingIds: Object.freeze([...matched].sort()), revision: policy.revision, installationRevision: installationPolicy?.revision ?? 0 });
}

function approvedOverrides(rows) {
  const overrides = new Map();
  for (const { requiredEntitlement, overridable } of rows) {
    const operation = overridable ?? null;
    if (!overrides.has(requiredEntitlement)) overrides.set(requiredEntitlement, operation);
    else if (overrides.get(requiredEntitlement) !== operation) overrides.set(requiredEntitlement, null);
  }
  return Object.freeze(Object.fromEntries([...overrides].filter(([, operation]) => operation !== null)));
}

export function resolveBindings({ ctx, action, resource = null, audience, policy, installationPolicy = null }) {
  if (policy.householdId !== ctx.householdId || (resource && resource.householdId !== ctx.householdId)
      || (installationPolicy && installationPolicy.householdId !== null)) {
    return denial('foreign_resource', policy, installationPolicy);
  }
  const applicable = [...(installationPolicy?.bindings ?? []), ...policy.bindings].filter(row => (
    row.action === action && matchesResource(row.resource, resource)
  ));
  const requiredProfiles = new Set();
  const matched = new Set();
  const requirements = [];
  for (const participant of audience.length ? audience : [{}]) {
    const bindings = applicable.filter(row => matchesTarget(row.target, ctx, participant));
    const defaults = selectDefault(bindings);
    if (defaults.size > 1) return denial('ambiguous_binding', policy, installationPolicy, bindings.map(row => row.id));
    for (const profile of defaults) requiredProfiles.add(profile);
    for (const row of bindings) {
      matched.add(row.id);
      if (row.floorProfileId) requiredProfiles.add(row.floorProfileId);
      if (row.requiredEntitlement) requirements.push(Object.freeze({
        bindingId: row.id, requiredEntitlement: row.requiredEntitlement, overridable: row.overridable ?? null,
        period: row.period ?? null,
        targetKind: row.target.kind, personId: participant.personId ?? null, guestKind: participant.guestKind ?? null,
      }));
    }
  }

  let [profileId = null] = requiredProfiles;
  if (requiredProfiles.size > 1) {
    const requiredKey = profileSetKey(requiredProfiles);
    const group = policy.groupProfiles.find(entry => profileSetKey(entry.profiles) === requiredKey);
    if (!group) return denial('audience_profile_conflict', policy, installationPolicy, matched);
    profileId = group.use;
  }
  return Object.freeze({
    effect: 'allow', profileId, matchedBindingIds: Object.freeze([...matched].sort()),
    requiredEntitlements: Object.freeze([...new Set(requirements.map(row => row.requiredEntitlement))].sort()),
    requirements: Object.freeze(requirements), overridable: approvedOverrides(requirements),
    revision: policy.revision, installationRevision: installationPolicy?.revision ?? 0,
  });
}
