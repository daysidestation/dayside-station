import { createHash } from 'node:crypto';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { isResourceId } from '#domains/access/value-objects/ResourceRef.mjs';
import { ValidationError } from '#domains/core/errors/index.mjs';
import { harnessRoles } from './harnessRoles.mjs';
import { effectiveContentRules, validateContentRules } from './contentRules.mjs';
import { administratorLevel, parsePattern, patternCovers, patternKey, patternLabel, rolePatterns, selectorPattern } from './permissionPatterns.mjs';

const builtIns = ['owner', 'admin', 'member'];
const ordinaryEffects = ['read', 'write', 'execute'];
const subjectKinds = ['account', 'person', 'group', 'device', 'service'];
const invalid = message => { throw new ValidationError(message, { code: 'invalid_binding' }); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) => object(value) && Object.keys(value).every(key => keys.includes(key));
const uniqueIds = values => Array.isArray(values) && values.every(isAccessIdentifier) && new Set(values).size === values.length;

// The compiler reviews ordinary household defaults. Independent action authority
// is retained even when an action is included in the built-in catalog bundle.
const household = p => p?.scope === 'household'
  && p.effects?.length > 0 && p.effects.every(effect => ordinaryEffects.includes(effect));
const ordinary = p => household(p) && p.sensitive === false;
const accessActions = ['grants.change', 'household.assign', 'installation.assign', 'access.invite.manage', 'access.sessions.manage', 'explorer.assume'];
const authority = p => p.authority || p.id.startsWith('admin.') || accessActions.includes(p.id);
// An administrator may place a sensitive household permission in a role by
// naming it. Reviewed defaults and legacy selectors exclude sensitive actions.
// Membership and wide patterns can include them, including later additions.
export const isDelegableRolePermission = p => household(p) && !authority(p) && !p.id.startsWith('harness.');

// What `*` never reaches, even for the owner: the harness's own powers, and acting as
// another person, which stays a grant made by name.
const neverByPattern = p => p.id.startsWith('harness.') || p.id === 'explorer.assume';
const accountCallable = p => p.callerKinds === undefined || p.callerKinds.includes('account');
const reviewedDefault = (p, role) => ordinary(p) && p.defaultRoles?.includes(role) === true;

/**
 * What a built-in role holds, by rule, for somebody who is that by verified
 * membership. The owner holds `*`: every household permission a person can use.
 * An administrator holds the same without the owner-only ones. A member holds
 * the defaults the contracts declare. Nothing is stored for any of them.
 */
export function builtInRolePermissions(role, permissions) {
  return permissions.filter(p => reviewedDefault(p, role) || (role !== 'member' && p.scope === 'household'
    && accountCallable(p) && !neverByPattern(p) && (role === 'owner' || p.authority !== 'owner')));
}

/** The built-in roles as patterns, for display. */
export const builtInPatterns = Object.freeze({
  owner: Object.freeze([Object.freeze({ pattern: '*' })]),
  admin: Object.freeze([Object.freeze({ pattern: '*', without: 'owner-only' })]),
  member: Object.freeze([]),
});

// Entering Admin and changing the access policy stay with administrators by membership:
// a role that could rewrite the policy would hold whatever it chose to write.
const accessAdministration = p => (p.serviceId === 'iam' && administratorLevel(p)) || accessActions.includes(p.id);

/**
 * What a pattern on a household's role may hand over: everything on its path that a
 * person of the household can call, sensitive and administrator-level permissions
 * included. Kept back from every pattern: the harness's powers, acting as another
 * person, the owner's own actions, the administration of access itself, the Admin
 * console's own operations (`admin.…`: they sit behind the door into Admin, which
 * no role opens), and effects that are not a read, a write or a run.
 */
export const isPatternReachable = p => household(p) && accountCallable(p) && !neverByPattern(p)
  && p.authority !== 'owner' && !accessAdministration(p) && !p.id.startsWith('admin.');

// Explain the boundaries separately. A role may carry an action through a
// pattern even when it cannot take that action in its direct list.
export function roleSelectionLimits(p) {
  const scope = p.scope !== 'household' ? p.scope + '-scope' : null;
  const effects = scope || (!household(p) ? 'restricted-effect' : null);
  const member = scope || (!accountCallable(p) ? 'no-account-caller'
    : neverByPattern(p) ? 'reserved' : null);
  return {
    defaults: effects || (p.sensitive ? 'sensitive' : !accountCallable(p) ? 'no-account-caller'
      : !p.defaultRoles?.length ? 'none-declared' : null),
    membership: member,
    direct: effects || (authority(p) ? 'reserved-authority' : p.id.startsWith('harness.') ? 'harness' : null),
    pattern: effects || member || (p.authority === 'owner' ? 'owner-only'
      : accessAdministration(p) ? 'access-administration' : p.id.startsWith('admin.') ? 'admin-console' : null),
  };
}

/**
 * What one pattern of a custom role covers today. A pattern is for people: what only
 * a device or a service calls is given to that device or service by name. A selection
 * saved before patterns keeps the coverage it had: reviewed ordinary defaults.
 */
export function patternPermissions(pattern, permissions) {
  const parsed = pattern.kind ? pattern : parsePattern(pattern);
  return permissions.filter(p => patternCovers(parsed, p) && (parsed.ordinary
    ? isDelegableRolePermission(p) && accountCallable(p) && ordinary(p) && p.defaultRoles?.includes('admin')
    : isPatternReachable(p)));
}

// A custom role takes only a built-in parent's reviewed ordinary defaults.
// The rest of the built-in comes from verified membership.
export function builtInParentPermissions(role, permissions) {
  return permissions.filter(p => reviewedDefault(p, role) && !authority(p) && p.defaultRoles.includes('admin'));
}

// Resolve a single source with its actual inheritance path. The authorization
// preview uses the same selection as runtime expansion.
export function futureRolePermissions(source, permissions) {
  if (source.defaultRole) {
    return source.path.length === 1 ? builtInRolePermissions(source.defaultRole, permissions)
      : builtInParentPermissions(source.defaultRole, permissions);
  }
  if (source.pattern) {
    const { pattern, effects, ordinary: ordinaryOnly } = source;
    return patternPermissions({ pattern, ...(effects ? { effects } : {}), ...(ordinaryOnly ? { ordinary: true } : {}) }, permissions);
  }
  return patternPermissions(selectorPattern({ ...source, includeFuture: true }), permissions);
}

// Keep the existing permission DTO; internal callers enrich it using the
// authoritative action descriptor when validating and expanding household roles.
export function rolePermissions(catalog) {
  return (catalog.rolePermissions?.() ?? catalog.permissions?.() ?? []).map(p => {
    const action = catalog.action(p.id);
    return { ...p, authority: action?.authority === undefined ? p.authority : action.authority,
      ...(action?.callerKinds && p.callerKinds === undefined ? { callerKinds: action.callerKinds } : {}) };
  });
}

function roleModel(policy, permissions, validatePermissions) {
  const { roles = [], assignments = [], groups = [] } = policy;
  if (policy.grants?.some(row => row.grantee?.kind === 'role' && harnessRoles.includes(row.grantee.id))) {
    invalid('Harness role is unavailable in household policy');
  }
  if (![roles, assignments, groups].every(Array.isArray)
      || (policy.householdId === null && [roles, assignments, groups].some(rows => rows.length))) {
    invalid('Invalid household role policy');
  }
  const byAction = new Map(permissions.map(p => [p.id, p]));
  const services = new Set(permissions.map(p => p.serviceId));
  const definitions = new Map(builtIns.map(id => [id, { id, name: id, direct: [], parents: [] }]));
  const patternsOf = new Map();
  for (const role of roles) {
    if (!only(role, ['id', 'name', 'direct', 'parents', 'patterns', 'selectors', 'content']) || !isAccessIdentifier(role.id)
        || definitions.has(role.id) || harnessRoles.includes(role.id)
        || typeof role.name !== 'string' || !role.name.trim()
        || !uniqueIds(role.direct) || !uniqueIds(role.parents)
        || !Array.isArray(role.selectors ?? []) || !Array.isArray(role.patterns ?? [])) invalid('Invalid role definition');
    for (const id of role.direct) {
      if (validatePermissions && !isDelegableRolePermission(byAction.get(id))) invalid('Unknown or restricted role action');
    }
    for (const entry of role.selectors ?? []) {
      if (!only(entry, ['serviceId', 'effects', 'includeFuture']) || !isAccessIdentifier(entry.serviceId)
          || (validatePermissions && !services.has(entry.serviceId))
          || typeof entry.includeFuture !== 'boolean'
          || (entry.effects !== '*' && (!uniqueIds(entry.effects) || !entry.effects.length
            || entry.effects.some(effect => !ordinaryEffects.includes(effect))))) invalid('Invalid service selector');
    }
    const held = rolePatterns(role);
    if (new Set((role.patterns ?? []).map(entry => patternKey(parsePattern(entry)))).size !== (role.patterns ?? []).length) invalid('Invalid permission pattern');
    for (const parsed of held) {
      // A blanket names a service that exists. One permission is named as in `direct`.
      if (validatePermissions && (parsed.kind === 'prefix' ? !services.has(parsed.prefix[0])
        : parsed.kind === 'exact' && !patternPermissions(parsed, permissions).length)) invalid('Unknown or restricted permission pattern');
    }
    patternsOf.set(role.id, held);
    if (role.content !== undefined) validateContentRules(role.content);
    definitions.set(role.id, role);
  }
  const groupMap = new Map();
  for (const group of groups) {
    if (!only(group, ['id', 'personIds']) || !isAccessIdentifier(group.id) || groupMap.has(group.id)
        || !uniqueIds(group.personIds)) invalid('Invalid role group');
    groupMap.set(group.id, group);
  }
  const assignmentIds = new Set();
  for (const assignment of assignments) {
    if (!only(assignment, ['id', 'roleId', 'subject', 'resource', 'targetBinding', 'subjectAccountId', 'subjectHomeId', 'subjectPersonId', 'subjectMembers', 'workloadBinding', 'workloadActions']) || !isAccessIdentifier(assignment.id)
        || (assignment.targetBinding !== undefined && (!assignment.resource || !isResourceId(assignment.targetBinding)))
        || (assignment.subjectAccountId !== undefined && (assignment.subject?.kind !== 'person' || !isAccessIdentifier(assignment.subjectAccountId)))
        || (assignment.subjectHomeId !== undefined && (assignment.subject?.kind !== 'account' || !isAccessIdentifier(assignment.subjectHomeId)))
        || (assignment.subjectPersonId !== undefined && (assignment.subject?.kind !== 'account' || !isAccessIdentifier(assignment.subjectPersonId)))
        || assignmentIds.has(assignment.id) || !definitions.has(assignment.roleId)
        || !only(assignment.subject, ['kind', 'id']) || !subjectKinds.includes(assignment.subject.kind)
        || !isAccessIdentifier(assignment.subject.id)
        || (assignment.subject.kind === 'group' && !groupMap.has(assignment.subject.id))
        || (assignment.resource !== null && (!only(assignment.resource, ['type', 'id'])
          || !isAccessIdentifier(assignment.resource.type) || !isResourceId(assignment.resource.id)))) {
      invalid('Invalid role assignment');
    }
    if (assignment.workloadBinding !== undefined || assignment.workloadActions !== undefined) {
      if (!['device', 'service'].includes(assignment.subject.kind) || !assignment.resource
          || !isResourceId(assignment.workloadBinding) || !uniqueIds(assignment.workloadActions)
          || !assignment.workloadActions.length) invalid('Invalid workload assignment evidence');
    }
    if (assignment.subjectMembers !== undefined) {
      const pins = assignment.subjectMembers;
      if (assignment.subject.kind !== 'group' || !Array.isArray(pins)
          || pins.some(pin => !only(pin, ['personId', 'accountId']) || !isAccessIdentifier(pin.personId) || !isAccessIdentifier(pin.accountId))
          || !uniqueIds(pins.map(pin => pin.personId)) || !uniqueIds(pins.map(pin => pin.accountId))
          || pins.length !== groupMap.get(assignment.subject.id).personIds.length
          || pins.some(pin => !groupMap.get(assignment.subject.id).personIds.includes(pin.personId))) {
        invalid('Invalid assigned group members');
      }
    }
    assignmentIds.add(assignment.id);
  }

  function walk(id, ancestors = []) {
    if (ancestors.includes(id) || !definitions.has(id)) invalid('Invalid role inheritance');
    const role = definitions.get(id);
    const path = [...ancestors, id];
    const builtIn = builtIns.includes(id);
    const future = builtIn ? [{ path, defaultRole: id }] : [];
    const leaves = builtIn ? futureRolePermissions(future[0], permissions)
      : role.direct.map(action => byAction.get(action)).filter(isDelegableRolePermission);
    const futureActions = new Set(builtIn ? leaves.map(p => p.id) : []);
    const covered = [];
    for (const parsed of patternsOf.get(id) ?? []) {
      const { pattern, effects, ordinary: ordinaryOnly } = parsed;
      const source = { path, pattern, ...(effects ? { effects } : {}), ...(ordinaryOnly ? { ordinary: true } : {}) };
      future.push(source);
      // Read against the catalog as it is now, so a permission added under a held prefix is covered.
      const selected = patternPermissions(parsed, permissions);
      leaves.push(...selected);
      for (const permission of selected) {
        futureActions.add(permission.id);
        covered.push({ action: permission.id, path, pattern: patternLabel(parsed), ...(ordinaryOnly ? {} : { wide: true }) });
      }
    }
    const entries = [...new Set(leaves.map(p => p.id))].map(action => ({ action, path }));
    for (const parent of role.parents) {
      const inherited = walk(parent, path);
      entries.push(...inherited.entries);
      future.push(...inherited.future);
      covered.push(...inherited.covered);
      for (const action of inherited.futureActions) futureActions.add(action);
    }
    return { entries, future, futureActions: [...futureActions], covered };
  }

  return {
    assignments, groupMap, byAction, definitions,
    summaries: [...definitions.values()].map(role => {
      const { entries, future, futureActions, covered } = walk(role.id);
      const content = effectiveContentRules(role.id, [...definitions.values()]);
      return { id: role.id, name: role.name, parents: [...role.parents], covered,
        direct: [...new Set(entries.filter(entry => entry.path.length === 1).map(entry => entry.action))],
        inherited: entries.filter(entry => entry.path.length > 1), future, futureActions,
        ...(content ? { content } : {}) };
    }),
  };
}

export function describeRoles(policy, permissions, { validatePermissions = true } = {}) {
  return roleModel(policy, permissions, validatePermissions).summaries;
}

export function validateRolePolicy(policy, permissions, { validatePermissions = true } = {}) {
  roleModel(policy, permissions, validatePermissions);
}

function eligibleMembership(ctx, actor) {
  const member = ctx.membership;
  return actor.kind === 'account' && member?.active && member.accountId === actor.id
    && member.householdId === ctx.householdId ? member : null;
}

function assignedTo(subject, actor, member, groupMap) {
  if (subject.kind === actor.kind) return subject.id === actor.id;
  if (!member) return false;
  if (subject.kind === 'person') return member.personId === subject.id;
  return subject.kind === 'group' && groupMap.get(subject.id)?.personIds.includes(member.personId);
}

function membershipRoles(member) {
  return (member?.roles ?? []).filter(id => builtIns.includes(id) && (id === 'member' || member.ageClass === 'adult'));
}

/** The index and grant expansion must agree on which assignments still belong to this caller. */
export function roleAssignmentMatches(assignment, actor, member, groupMap) {
  if (!assignedTo(assignment.subject, actor, member, groupMap)) return false;
  if (assignment.subject.kind === 'group' && assignment.targetBinding && !assignment.subjectMembers) return false;
  if (assignment.subjectMembers && !assignment.subjectMembers.some(pin =>
    pin.personId === member?.personId && pin.accountId === member?.accountId)) return false;
  if (assignment.subjectPersonId && assignment.subjectPersonId !== member?.personId) return false;
  if (assignment.subjectHomeId && assignment.subjectHomeId !== member?.householdId) return false;
  if (assignment.subjectAccountId && member?.accountId !== assignment.subjectAccountId) return false;
  // Reviewed bundles contain ordinary permissions only. Keep the behavior
  // of legacy unpinned built-in rows and require adults for verified grants.
  const pinned = assignment.subjectAccountId || assignment.subjectPersonId || assignment.subjectMembers;
  if (pinned) return member?.ageClass === 'adult';
  return !builtIns.includes(assignment.roleId) || membershipRoles(member).includes(assignment.roleId);
}

const sourceId = (source, action) => 'role.' + createHash('sha256').update(JSON.stringify([source, action])).digest('hex');

export function expandRoleGrants(policy, permissions, ctx, simulatedRole = null) {
  if (!ctx.actor?.id || !ctx.householdId || policy.householdId !== ctx.householdId) return [];
  const { assignments, groupMap, byAction, summaries, definitions } = roleModel(policy, permissions, false);
  const roles = new Map(summaries.map(row => [row.id, row]));
  const grants = [];
  function add(roleId, source, actor, resource, membershipRole = false, targetBinding, groupId, assignment) {
    const role = roles.get(roleId);
    const paths = new Map();
    const key = (action, path) => action + ' ' + path.join('>');
    const byPattern = new Set((role.covered ?? []).filter(entry => entry.wide).map(entry => key(entry.action, entry.path)));
    const delegated = new Set();
    for (const leaf of [...role.direct.map(action => ({ action, path: [roleId] })), ...role.inherited]) {
      const permission = byAction.get(leaf.action);
      // Built-in authority comes from independently verified household membership.
      // A custom role carries an administrator-level permission only through a
      // pattern that covers it, and only to a person: never by naming a built-in.
      const handed = !membershipRole && actor.kind === 'account' && byPattern.has(key(leaf.action, leaf.path)) && isPatternReachable(permission);
      if (!membershipRole && !isDelegableRolePermission(permission) && !handed) continue;
      if (handed && administratorLevel(permission)) delegated.add(leaf.action);
      // The whole of a built-in role belongs to its verified members. Given by an
      // assignment, it is the role's reviewed ordinary defaults and no more.
      if (!membershipRole && leaf.path.length === 1 && builtIns.includes(roleId) && !reviewedDefault(permission, roleId)) continue;
      // Workload assignments remain fixed. Their credential must independently
      // name each permitted action and target.
      if (actor.kind !== 'account' && !definitions.get(leaf.path.at(-1)).direct.includes(leaf.action)) continue;
      if (assignment?.workloadBinding && (!assignment.workloadActions.includes(leaf.action)
          || !ctx.credentialGrants?.some(grant => grant.workloadBinding === assignment.workloadBinding
            && grant.grantee?.kind === actor.kind && grant.grantee.id === actor.id
            && grant.action === leaf.action && grant.scope === 'resource'
            && grant.resource?.type === resource.type && grant.resource.id === resource.id))) continue;
      if (resource && resource.type !== permission.resourceType) continue;
      const entries = paths.get(leaf.action) ?? [];
      if (!entries.some(path => JSON.stringify(path) === JSON.stringify(leaf.path))) entries.push(leaf.path);
      paths.set(leaf.action, entries);
    }
    for (const [action, entries] of paths) {
      // Retain the original source for identical foundation role grants.
      if (membershipRole && policy.grants?.some(g => g.action === action && g.effect === 'allow'
          && g.scope === 'household' && !g.resource && g.grantee.kind === 'role' && g.grantee.id === roleId)) continue;
      grants.push({
        id: sourceId(source, action), action, grantee: { kind: actor.kind, id: actor.id },
        scope: resource ? 'resource' : 'household', resource, resourceType: byAction.get(action).resourceType,
        effect: 'allow', mandatory: false, roleId, paths: entries, source: groupId ? { ...source, groupId } : source,
        ...(targetBinding ? { targetBinding } : {}), ...(delegated.has(action) ? { delegated: true } : {}),
      });
    }
  }
  function expandFor(actor) {
    const member = eligibleMembership(ctx, actor);
    if (actor.kind === 'account' && !member) return;
    // A read-only role selection replaces membership bundles and assigned roles.
    // Actual membership remains available to the independent authority checks.
    if (simulatedRole !== null) {
      if (member?.ageClass === 'adult' && roles.has(simulatedRole)) {
        add(simulatedRole, { kind: 'simulation', id: simulatedRole }, actor, null, builtIns.includes(simulatedRole));
      }
      return;
    }
    for (const id of membershipRoles(member)) add(id, { kind: 'membership', id }, actor, null, true);
    for (const assignment of assignments) {
      if (!roleAssignmentMatches(assignment, actor, member, groupMap)) continue;
      add(assignment.roleId, { kind: 'assignment', id: assignment.id }, actor, assignment.resource, false, assignment.targetBinding,
        assignment.subject.kind === 'group' ? assignment.subject.id : undefined, assignment);
    }
  }

  expandFor(ctx.actor);
  // Device-owner evaluation resolves these two principals independently.
  if (ctx.actor.kind === 'device' && ctx.deviceOwner?.accountId
      && ctx.deviceOwner.personId === ctx.membership?.personId) {
    expandFor({ kind: 'account', id: ctx.deviceOwner.accountId });
  }
  return grants;
}

/**
 * The content limits on one caller: one set for each assigned role that has
 * them. Roles without limits add nothing, so an ordinary extra role never lifts
 * a limit. Only an explicit `unrestricted` does.
 */
export function contentRulesFor(policy, permissions, ctx) {
  if (!ctx.actor?.id || !ctx.householdId || policy.householdId !== ctx.householdId) return [];
  const { assignments, groupMap, summaries } = roleModel(policy, permissions, false);
  const member = eligibleMembership(ctx, ctx.actor);
  const held = new Set(assignments.filter(row => assignedTo(row.subject, ctx.actor, member, groupMap)).map(row => row.roleId));
  return summaries.filter(role => role.content && held.has(role.id)).map(role => role.content);
}
