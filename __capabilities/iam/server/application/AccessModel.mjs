import { contractCoverageFor } from './contractCoverage.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { decideAccess } from '#domains/access/services/AccessPolicy.mjs';
import { resolveGrants } from '../domain/resolveGrants.mjs';
import { builtInPatterns, describeRoles, expandRoleGrants, isPatternReachable, roleAssignmentMatches } from '../domain/roleGrants.mjs';
import { administratorLevel, parsePattern, patternLabel, permissionPath, rolePatterns } from '../domain/permissionPatterns.mjs';
import { harnessRoleList } from '../domain/harnessRoles.mjs';
import { dispatchReference } from './dispatchReference.mjs';
import { createGrouping } from './accessGroups.mjs';
import { covered, notCovered, unknown } from './AccessCoverage.mjs';

/**
 * A read-only picture of who can use what: operations and views, the permission
 * each needs, the roles that grant it, and the people, screens and services
 * that can call it.
 *
 * Three kinds of caller get access in three different ways, and the picture
 * keeps them apart. A person holds permissions through roles and personal
 * exceptions. A shared screen opens the operations of its areas. A background
 * service calls the entries of its list. Those lists do not describe scoped
 * role assignments on individual devices or services.
 *
 * Pure: everything it reads is handed in. __docs/reference/iam/access-model.md
 */
const builtIns = ['owner', 'admin', 'member'];
const actionDefaults = { callerKinds: ['account'], surfaces: ['browser'], proof: ['session'], authority: null, relationship: null };
const text = value => typeof value === 'string' ? value : '';
const tokens = query => text(query).toLowerCase().split(/\s+/).filter(Boolean);
const byId = (a, b) => a.id.localeCompare(b.id);
const emptyCallers = () => ({ people: [], screens: [], services: [] });

function permissionConditions({ callerKinds, surfaces, proof, relationship, authority }) {
  return { callerKinds, surfaces, proof, relationship: relationship ?? null, authority: authority ?? null };
}

function compactConditions(permission) {
  const present = Object.entries(permissionConditions(permission)).filter(([, value]) => value?.length);
  return present.length ? Object.fromEntries(present) : undefined;
}

function memo(compute) {
  const known = new Map();
  return key => {
    if (!known.has(key)) known.set(key, compute(key));
    return known.get(key);
  };
}

export function createAccessModel({
  manifests = [], policy = null, roster = null, screens = null, services = [], mode = 'off', live = 'on', liveState = 'open',
  policySaved = false, rosterSaved = false, installation = null, unchecked = null, alsoNeeds = () => [], reasons = {},
  profileRoles = null, contractCoverage = null,
}) {
  const householdId = policy?.householdId ?? roster?.householdId ?? null;
  const members = (roster?.members ?? []).filter(member => member?.active !== false);
  const paired = (screens?.paired ?? []).filter(screen => screen.paired !== false);

  // Permissions and operations, from every contract that could be read.
  const permissions = new Map();
  const operations = new Map();
  // A variant has one primary action. Its other requirements do not add to any operation count.
  const prerequisites = new Map();
  const secondaryUses = new Map();
  const invalidContracts = [];
  for (const manifest of manifests) {
    if (manifest.invalid) continue;
    for (const permission of manifest.permissions ?? []) {
      if (!permissions.has(permission.id)) permissions.set(permission.id, { ...actionDefaults, ...permission, owner: manifest.owner });
    }
  }
  const grouping = createGrouping(manifests);
  const uncheckedOperations = new Set(unchecked?.operations ?? []);
  // Where each operation sits in the tree, kept beside the rows: the other answers do not carry it.
  const placed = new Map();
  const firstPart = path => /^[\w-]+$/.exec(text(path).replace(/^\/api\/v1(?=\/|$)/, '').split('/').filter(Boolean)[0] ?? '')?.[0] ?? 'root';
  // A UI view is under the app its address opens, when the address names one. Otherwise it follows the permission it
  // needs to that permission's app. A view no app claims is under the first part of its address, or the kind of view
  // it is (`screen-app:...`).
  const viewArea = (row, action, serviceId) => {
    const first = row.operation.startsWith('/') ? firstPart(row.operation) : null;
    if (first && grouping.names(first)) return first;
    if (permissions.has(action) && grouping.names(serviceId)) return serviceId;
    return first ?? (/^([\w-]+):/.exec(row.operation)?.[1] ?? 'root');
  };
  for (const manifest of manifests) {
    const rows = Array.isArray(manifest.operations) ? manifest.operations : [];
    if (manifest.invalid) {
      invalidContracts.push({ owner: text(manifest.owner), operations: Array.isArray(manifest.operations) ? rows.length : null,
        errors: (manifest.errors ?? []).slice(0, 5).map(String) });
    }
    for (const row of rows) {
      if (!row || typeof row.operationId !== 'string' || typeof row.operation !== 'string') continue;
      const id = row.operationId + (row.variant ? '~' + row.variant : '');
      if (operations.has(id)) continue;
      const action = typeof row.action === 'string' ? row.action : null;
      const serviceId = permissions.get(action)?.serviceId ?? text(manifest.owner).split('/').pop();
      // An API that needs no permission is under the first part of its path; anything else that needs none, under its owner.
      const area = row.channel === 'spa' ? viewArea(row, action, serviceId)
        : row.channel === 'http' && !permissions.has(action) ? firstPart(row.operation.split(' ')[1]) : serviceId;
      // Publish reviewed fields on the tree and standalone administrator reads.
      const dispatch = row.registeredDispatch;
      const reference = manifest.invalid ? {} : {
        surfaceId: row.surfaceId, variant: row.variant, installed: row.installed ?? 'required',
        ...(row.reason && { reason: row.reason }),
        ...(row.selector && { selector: row.selector }),
        ...(['job', 'cli', 'ws'].includes(row.channel) && dispatch && {
          dispatch: {
            reference: dispatchReference(row),
            authority: dispatch.socketPolicy ?? dispatch.workloadAuthority,
            ...(dispatch.projectionId && { projectionId: dispatch.projectionId }),
            ...(dispatch.effectTarget && { effectTarget: dispatch.effectTarget }),
            ...(dispatch.source && { source: dispatch.source }),
          },
        }),
      };
      placed.set(id, { owner: text(manifest.owner), group: grouping.groupOf(manifest.owner, area), area, ...reference });
      const operation = {
        id, channel: text(row.channel), operation: row.operation, serviceId,
        action, access: manifest.invalid ? 'invalid' : text(row.access),
        ...(manifest.invalid ? { invalid: true } : {}),
        ...(uncheckedOperations.has(row.operation) ? { unchecked: true } : {}),
      };
      operations.set(id, operation);
      if (operation.access !== 'protected') continue;
      const independent = new Set(alsoNeeds(operation));
      const extra = new Set([...(row.additionalActions ?? []), ...independent]);
      extra.delete(action);
      if (!extra.size) continue;
      const all = [...extra];
      // A separate check, such as Admin entry, takes precedence over a conditional use.
      const conditions = Object.fromEntries(Object.entries(row.additionalActionConditions ?? {})
        .filter(([id]) => extra.has(id) && !independent.has(id)));
      const mandatory = all.filter(id => !Object.hasOwn(conditions, id));
      if (mandatory.length) prerequisites.set(id, mandatory);
      if (mandatory.length !== all.length) {
        operation.alsoNeeds = all;
        operation.additionalActionConditions = conditions;
      }
      for (const required of extra) {
        if (!secondaryUses.has(required)) secondaryUses.set(required, []);
        secondaryUses.get(required).push(operation);
      }
    }
  }
  const rows = [...operations.values()];
  const valid = rows.filter(row => !row.invalid);
  const declared = new Map(valid.filter(row => row.channel === 'http').map(row => [row.operation, row]));
  const operationsOf = memo(action => valid.filter(row => row.action === action));

  // People: the same decision the access rules make, for someone who has signed in
  // and shown every proof the permission asks for.
  const rolePermissions = [...permissions.values()];
  const inherited = memo(member => {
    if (!policy || !member.accountId) return [];
    // A policy the rules would reject gives nobody anything through a role.
    try { return expandRoleGrants(policy, rolePermissions, { householdId, actor: { kind: 'account', id: member.accountId }, membership: member }); }
    catch { return []; }
  });
  function holds(member, permission) {
    if (!member.accountId) return null;
    const system = permission.scope === 'system';
    const snapshot = system ? installation?.policy : policy;
    if (!snapshot) return null;
    const surface = permission.surfaces.includes('browser') ? 'browser' : permission.surfaces[0];
    const ctx = {
      // As the access rules do it: an installation permission is decided without the household membership.
      householdId, surface, actor: { kind: 'account', id: member.accountId }, membership: system ? null : member, now: 1,
      installationRoles: installation?.rolesOf?.(member) ?? [],
      evidence: ['session', ...permission.proof].map(kind => ({ kind, expiresAt: 2 })),
    };
    const resource = { type: permission.resourceType, householdId: system ? null : householdId, ownerId: member.personId };
    let granted = null;
    const decision = decideAccess(ctx, permission, resource, snapshot, 'candidate', (...args) => {
      granted = resolveGrants(...args, system ? [] : inherited(member));
      return granted;
    });
    if (decision.effect !== 'allow' || !granted) return null;
    const source = granted.roleSources?.[0];
    const role = source?.roleId
      ?? snapshot.grants.find(row => granted.sources.includes(row.id) && row.grantee.kind === 'role')?.grantee.id;
    if (role) {
      const path = source?.paths?.[0];
      const through = system ? null : patternFor(role, permission.id, path);
      const from = path?.at(-1) ?? through?.from;
      return { kind: 'role', id: role, ...(through ? { pattern: through.pattern } : {}), ...(from && from !== role ? { from } : {}) };
    }
    const won = snapshot.grants.find(row => granted.sources.includes(row.id));
    return won?.grantee.kind === 'group' ? { kind: 'group', id: won.grantee.id } : { kind: 'exception', id: granted.sources[0] };
  }
  const peopleBySource = memo(action => {
    const permission = permissions.get(action);
    if (!permission) return [];
    return members.flatMap(member => {
      const via = holds(member, permission);
      return via ? [{ id: member.personId, via, ...(permission.scope === 'person' ? { own: true } : {}) }] : [];
    }).sort(byId);
  });

  // The flat caller format has always named a parent only for patterns.
  const peopleHolding = memo(action => peopleBySource(action).map(row => {
    if (!row.via.from || row.via.pattern) return row;
    const { from: _parent, ...via } = row.via;
    return { ...row, via };
  }));

  // Screens and services: by the reviewed lists, never by a role.
  const screensOpening = memo(operation => paired.flatMap(screen => {
    const entry = (screen.opens ?? []).find(row => row.operation === operation);
    return entry ? [{ id: screen.id, via: { area: entry.area ?? 'any', kind: entry.kind } }] : [];
  }).sort(byId));
  const servicesCalling = memo(operation => services.flatMap(service => {
    const call = service.calls.find(row => row.operation === operation);
    return call ? [{ id: service.id, via: { entry: call.entry, ...(call.conditional ? { conditional: true } : {}) } }] : [];
  }).sort(byId));

  const called = row => !row.invalid && row.access === 'protected' && row.channel === 'http';
  function callers(row) {
    if (row.invalid || row.access !== 'protected') return emptyCallers();
    const doors = prerequisites.get(row.id) ?? [];
    const people = (row.action ? peopleHolding(row.action) : [])
      .filter(person => doors.every(action => peopleHolding(action).some(other => other.id === person.id)));
    return { people, screens: called(row) ? screensOpening(row.operation) : [], services: called(row) ? servicesCalling(row.operation) : [] };
  }
  const union = lists => [...new Map(lists.flat().map(entry => [entry.id, entry])).values()].sort(byId);

  // Roles: the built-in three, the household's own, and any a grant or a member names.
  const described = (() => {
    if (!policy) return new Map();
    try { return new Map(describeRoles(policy, rolePermissions, { validatePermissions: false }).map(role => [role.id, role])); }
    catch { return new Map(); }
  })();
  const roleIds = [...new Set([...builtIns, ...described.keys(),
    ...(policy?.grants ?? []).filter(row => row.grantee?.kind === 'role').map(row => row.grantee.id),
    ...members.flatMap(member => member.roles ?? [])])].sort();
  const groups = new Map((policy?.groups ?? []).map(group => [group.id, group]));
  const screenIds = new Set(paired.map(row => row.id));

  const assignedPeople = memo(id => {
    const assignments = (policy?.assignments ?? []).filter(row => row.roleId === id);
    return new Set(members.filter(member => member.householdId === householdId && assignments.some(row =>
      roleAssignmentMatches(row, { kind: 'account', id: member.accountId }, member, groups))).map(member => member.personId));
  });
  const roleHolders = memo(id => {
    const assigned = assignedPeople(id);
    return members.filter(member => member.roles?.includes(id) || assigned.has(member.personId))
      .map(member => ({ kind: 'person', id: member.personId, through: member.roles?.includes(id) ? 'membership' : 'assignment' })).sort(byId);
  });
  // What a role holds, as patterns: its own, then each parent's with the parent named.
  const heldPatterns = memo(id => {
    const own = id => builtIns.includes(id)
      ? builtInPatterns[id].map(entry => ({ ...entry, label: entry.without ? `${entry.pattern} (without ${entry.without} actions)` : entry.pattern }))
      : (() => {
        try { return rolePatterns(policy?.roles?.find(row => row.id === id) ?? {}).map(({ pattern, effects, ordinary }) => ({
          pattern, ...(effects ? { effects } : {}), ...(ordinary ? { ordinary: true } : {}), label: patternLabel({ pattern, effects, ordinary }) })); }
        catch { return []; }
      })();
    const seen = new Set();
    const from = (roleId, top) => {
      if (seen.has(roleId)) return [];
      seen.add(roleId);
      // A parent that is a built-in gives its reviewed defaults, never its `*`.
      const rows = top || !builtIns.includes(roleId) ? own(roleId).map(entry => ({ ...entry, from: roleId, inherited: !top })) : [];
      return [...rows, ...(described.get(roleId)?.parents ?? []).flatMap(parent => from(parent, false))];
    };
    return from(id, true);
  });
  /** The pattern through which a role covers a permission, and the role that holds it. Null when it is named or a default. */
  function patternFor(roleId, action, path) {
    if (builtIns.includes(roleId)) {
      const [entry] = heldPatterns(roleId);
      return entry ? { pattern: entry.label, from: roleId } : null;
    }
    const entry = (described.get(roleId)?.covered ?? []).find(row => row.action === action
      && (!path || (row.path.length === path.length && row.path.every((id, i) => id === path[i]))));
    return entry ? { pattern: entry.pattern, from: entry.path.at(-1) } : null;
  }
  const pathOf = memo(id => permissionPath(permissions.get(id) ?? { id }));
  /** What a role covers today, counted by the app and the service that declare it, with what its patterns leave out. */
  function roleCoverage(row) {
    const ids = [...new Set([...row.direct, ...row.selected, ...row.inherited.map(entry => entry.id)])].filter(id => permissions.has(id));
    const held = new Set(ids);
    const groups = new Map();
    for (const permission of permissions.values()) {
      const key = permission.owner + ' ' + permission.serviceId;
      if (!groups.has(key)) groups.set(key, { app: permission.owner, serviceId: permission.serviceId, count: 0, of: 0 });
      const group = groups.get(key);
      group.of += 1;
      if (held.has(permission.id)) group.count += 1;
    }
    // Under one of the role's blankets by name, and not given by it: the mandatory checks keep these.
    const blankets = heldPatterns(row.id).filter(entry => entry.pattern.endsWith('*')).map(entry => {
      try { return parsePattern(entry.pattern); } catch { return null; }
    }).filter(Boolean);
    const under = permission => blankets.some(parsed => parsed.kind === 'all'
      || parsed.prefix.every((part, index) => pathOf(permission.id).split('.')[index] === part));
    const withheld = { administratorOnly: 0, ownerOnly: 0, personal: 0, installation: 0, other: 0 };
    for (const permission of permissions.values()) {
      if (held.has(permission.id) || !under(permission)) continue;
      const reason = permission.scope === 'system' ? 'installation' : permission.scope === 'person' ? 'personal'
        : permission.authority === 'owner' ? 'ownerOnly'
          : administratorLevel(permission) ? 'administratorOnly' : 'other';
      withheld[reason] += 1;
    }
    return {
      total: ids.length, sensitive: ids.filter(id => permissions.get(id).sensitive).length,
      // Held through the role, and an administrator's alone before a role was given a pattern over it.
      administratorLevel: ids.filter(id => administratorLevel(permissions.get(id))).length,
      apps: [...groups.values()].filter(group => group.count).sort((a, b) => a.app.localeCompare(b.app) || a.serviceId.localeCompare(b.serviceId)),
      withheld,
    };
  }
  const role = memo(id => {
    if (!roleIds.includes(id)) return null;
    const summary = described.get(id);
    const granted = (policy?.grants ?? []).filter(row => row.grantee?.kind === 'role' && row.grantee.id === id);
    // Covered by a pattern of the role's own. What a parent's pattern covers is inherited, with the parent named.
    const selected = new Set(builtIns.includes(id) ? summary?.futureActions ?? []
      : (summary?.covered ?? []).filter(entry => entry.path.length === 1).map(entry => entry.action));
    const direct = new Set([...granted.filter(row => row.effect === 'allow').map(row => row.action),
      ...(summary?.direct ?? []).filter(action => !selected.has(action))]);
    const row = {
      id, name: summary?.name ?? id, builtIn: builtIns.includes(id), parents: summary?.parents ?? [],
      direct: [...direct].sort(),
      inherited: (summary?.inherited ?? []).map(({ action, path }) => ({ id: action, from: path.at(-1) })),
      selected: [...selected].filter(action => !direct.has(action)).sort(),
      denied: [...new Set(granted.filter(row => row.effect === 'deny').map(row => row.action))].sort(),
      holders: roleHolders(id),
    };
    return { ...row, patterns: heldPatterns(id), covers: roleCoverage(row) };
  });
  const rolesGranting = memo(action => roleIds.flatMap(id => {
    const row = role(id);
    const how = row.direct.includes(action) ? 'direct' : row.selected.includes(action) ? 'default'
      : row.inherited.some(entry => entry.id === action) ? 'inherited' : null;
    if (!how) return [];
    const through = how !== 'direct' ? patternFor(id, action) : null;
    // The parent that holds it, by a pattern or by naming it.
    const from = through?.from ?? (how === 'inherited' ? row.inherited.find(entry => entry.id === action).from : id);
    return [{ id, how, ...(through ? { pattern: through.pattern } : {}), ...(from !== id ? { from } : {}) }];
  }));

  // Personal allows and denials, and assignments bound to one target, by the permission they touch.
  const exceptionCounts = new Map();
  for (const { action, effect, grantee } of policy?.grants ?? []) {
    if (!['person', 'account'].includes(grantee?.kind)) continue;
    const count = exceptionCounts.get(action) ?? { allow: 0, deny: 0 };
    count[effect === 'allow' ? 'allow' : 'deny'] += 1;
    exceptionCounts.set(action, count);
  }
  const boundAssignments = (policy?.assignments ?? []).filter(row => row.resource);
  const limitedTo = (permission, granting) => boundAssignments.filter(row => row.resource.type === permission.resourceType
    && granting.some(entry => entry.id === row.roleId) && (!row.workloadActions || row.workloadActions.includes(permission.id))).length;

  const byService = list => {
    const groups = new Map();
    for (const entry of list) {
      if (!groups.has(entry.serviceId)) groups.set(entry.serviceId, []);
      groups.get(entry.serviceId).push(entry);
    }
    return [...groups].sort(([a], [b]) => a.localeCompare(b));
  };
  const screenLabel = screen => screen.label ?? screen.id;

  function branches(list) {
    const groups = new Map();
    for (const { via, id, own } of list) {
      const key = JSON.stringify(via);
      if (!groups.has(key)) groups.set(key, { via, permissions: [] });
      groups.get(key).permissions.push({ id, ...(own ? { own: true } : {}) });
    }
    return [...groups.values()];
  }

  const personalSettings = member => (policy?.grants ?? []).filter(({ grantee }) =>
      (grantee?.kind === 'person' && grantee.id === member.personId)
      || (grantee?.kind === 'account' && member.accountId && grantee.id === member.accountId));

  function person(id, sources) {
    const member = members.find(row => row.personId === id);
    if (!member) return null;
    const signIn = Boolean(member.accountId);
    const holders = sources === 'branch' ? peopleBySource : peopleHolding;
    const held = [...permissions.values()].flatMap(permission => {
      const entry = holders(permission.id).find(row => row.id === id);
      return entry ? [{ id: permission.id, serviceId: permission.serviceId, via: entry.via, ...(entry.own ? { own: true } : {}) }] : [];
    });
    const personal = personalSettings(member);
    return {
      kind: 'person', id, signIn, ...(signIn ? {} : { reason: 'no_account' }), ageClass: member.ageClass ?? null,
      roles: roleIds.flatMap(roleId => roleHolders(roleId).filter(row => row.id === id).map(row => ({ id: roleId, through: row.through }))),
      // The roles on the profile, which today's checks read, beside the policy's own. Null when they could not be read.
      profileRoles: profileRoles?.[id] ?? null,
      decidedBy: mode === 'enforce' ? 'policy' : 'profile',
      exceptions: personal.map(row => ({ id: row.id, permission: row.action, effect: row.effect })),
      services: byService(held).map(([serviceId, list]) => ({
        serviceId,
        ...(sources === 'branch' ? { branches: branches(list) }
          : { permissions: list.map(({ serviceId: _service, ...rest }) => rest) }),
        operations: list.reduce((sum, entry) => sum
          + operationsOf(entry.id).filter(needing => callers(needing).people.some(caller => caller.id === id)).length, 0),
      })),
    };
  }
  function screen(id) {
    const known = (screens?.paired ?? []).find(row => row.id === id);
    if (!known) return null;
    const opened = known.paired === false ? [] : known.opens ?? [];
    const matched = opened.flatMap(entry => declared.has(entry.operation)
      ? [{ ...declared.get(entry.operation), via: { area: entry.area ?? 'any', kind: entry.kind } }] : []);
    return {
      kind: 'screen', id, label: screenLabel(known), paired: known.paired !== false, areas: known.areas ?? [],
      services: byService(matched).map(([serviceId, list]) => ({ serviceId, operations: list })),
      undeclared: opened.filter(entry => !declared.has(entry.operation)).map(entry => entry.operation).sort(),
    };
  }
  function service(id) {
    const known = services.find(row => row.id === id);
    if (!known) return null;
    const matched = known.calls.flatMap(call => declared.has(call.operation)
      ? [{ ...declared.get(call.operation), via: { entry: call.entry, ...(call.conditional ? { conditional: true } : {}) } }] : []);
    return {
      kind: 'service', id, label: known.name ?? id, readOnly: true, source: known.source ?? null,
      calls: known.calls.map(call => ({ entry: call.entry, conditional: Boolean(call.conditional), operation: declared.get(call.operation)?.id ?? null })),
      live: known.live ?? { sends: [], hears: [] },
      services: byService(matched).map(([serviceId, list]) => ({ serviceId, operations: list })),
    };
  }

  const counted = (value, name, missing) => value === null
    ? [null, { [name]: reasons[name] ?? missing }] : [value, {}];
  /**
   * Each app with the path prefixes that make it up, so "the whole app" is the few
   * patterns listed. `alsoIn` names another owner that declares under the same prefix.
   */
  function apps() {
    const byApp = new Map();
    for (const permission of permissions.values()) {
      if (!permission.owner || !permission.serviceId) continue;
      const services = byApp.get(permission.owner) ?? byApp.set(permission.owner, new Map()).get(permission.owner);
      const row = services.get(permission.serviceId) ?? services.set(permission.serviceId, { declared: 0, grantable: 0, administratorLevel: 0 }).get(permission.serviceId);
      row.declared += 1;
      if (isPatternReachable(permission)) {
        row.grantable += 1;
        if (administratorLevel(permission)) row.administratorLevel += 1;
      }
    }
    return [...byApp].sort(([a], [b]) => a.localeCompare(b)).map(([app, services]) => ({
      app,
      prefixes: [...services].sort(([a], [b]) => a.localeCompare(b)).map(([serviceId, counts]) => {
        const alsoIn = [...byApp].filter(([other, rows]) => other !== app && rows.has(serviceId)).map(([other]) => other).sort();
        return { pattern: serviceId + '.*', serviceId, ...counts, ...(alsoIn.length ? { alsoIn } : {}) };
      }),
    })).map(row => ({ ...row, grantable: row.prefixes.reduce((sum, prefix) => sum + prefix.grantable, 0) }));
  }
  function personIndex(member) {
    const place = builtIns.find(id => member.roles?.includes(id)) ?? null;
    const settings = personalSettings(member);
    const assigned = roleIds.filter(id => id !== place && assignedPeople(id).has(member.personId));
    return {
      id: member.personId, signIn: Boolean(member.accountId), place,
      roleCount: policy ? assigned.length : null,
      personalSettingCount: policy ? new Set(settings.map(row => row.action)).size : null,
    };
  }

  const peopleInRole = memo(id => new Set(roleHolders(id).map(row => row.id)));
  const devicesInRole = memo(id => (policy?.assignments ?? []).filter(({ roleId, subject }) =>
    roleId === id && subject.kind === 'device'));
  const screensInRole = memo(id => new Set(devicesInRole(id).map(row => row.subject.id).filter(id => screenIds.has(id))));

  function roleIndex(id) {
    const name = policy?.roles?.find(row => row.id === id)?.name;
    return {
      id, builtIn: builtIns.includes(id), ...(name ? { name } : {}),
      peopleCount: policy && roster ? peopleInRole(id).size : null,
      screenCount: policy && screens?.paired ? screensInRole(id).size : null,
      patternCount: policy || builtIns.includes(id) ? heldPatterns(id).length : null,
    };
  }

  function summary() {
    const [people, peopleWhy] = counted(roster ? members.length : null, 'people', 'member_list_unavailable');
    const [screenCount, screensWhy] = counted(screens?.paired ? paired.length : null, 'screens', 'pairings_unavailable');
    const [roles, rolesWhy] = counted(policy ? roleIds.length : null, 'roles', 'policy_unavailable');
    return {
      mode, live, liveState, policyRevision: policy?.revision ?? null, policySaved: Boolean(policy && policySaved), rosterSaved: Boolean(roster && rosterSaved),
      counts: {
        people, screens: screenCount, services: services.length, roles, permissions: permissions.size,
        apis: valid.filter(row => row.channel !== 'spa').length, views: valid.filter(row => row.channel === 'spa').length,
      },
      reasons: { ...peopleWhy, ...screensWhy, ...rolesWhy },
      unchecked: {
        discrepancyCount: unchecked?.discrepancies?.length ?? null,
        routes: unchecked?.routes ?? null, withoutRule: unchecked?.withoutRule ?? null, undeclared: unchecked?.undeclared ?? null,
        withoutRuleRoutes: unchecked?.withoutRuleRoutes ?? null, undeclaredRoutes: unchecked?.undeclaredRoutes ?? null,
        live: liveState === 'open',
        reasons: { ...(unchecked?.routes == null ? { routes: unchecked?.reason ?? 'routes_not_surveyed' } : {}),
          ...(unchecked?.withoutRule == null ? { withoutRule: unchecked?.reason ?? 'routes_not_surveyed' } : {}),
          ...(unchecked?.undeclared == null ? { undeclared: unchecked?.undeclaredReason ?? unchecked?.reason ?? 'routes_not_surveyed' } : {}) },
      },
      invalid: rows.filter(row => row.invalid).length,
      invalidContracts,
      apps: apps(),
      index: {
        people: members.map(personIndex).sort(byId),
        screens: (screens?.paired ?? []).map(row => ({
          id: row.id, label: screenLabel(row), paired: row.paired !== false,
          areas: (row.areas ?? []).map(({ id, act }) => ({ id, act })),
          lastSeenAt: Number.isFinite(row.lastSeenAt) ? row.lastSeenAt : null,
        })).sort(byId),
        services: services.map(row => ({
          id: row.id, label: row.name ?? row.id,
          apiCount: row.calls ? new Set(row.calls.map(call => call.operation).filter(name => declared.has(name))).size : null,
          lastCalledAt: Number.isFinite(row.lastCalledAt) ? row.lastCalledAt : null,
        })).sort(byId),
        roles: roleIds.map(roleIndex),
      },
    };
  }

  const matches = (words, ...fields) => {
    const haystack = fields.map(text).join(' ').toLowerCase();
    return words.every(word => haystack.includes(word));
  };
  /** Every match, best first: an exact id, then a name that starts with the words, then anything containing them. */
  function found(query, kind) {
    const words = tokens(query);
    if (!words.length && !kind) return [];
    const whole = words.join(' ');
    const candidates = [
      ...members.map(member => ({ kind: 'person', id: member.personId, label: member.personId })),
      ...(screens?.paired ?? []).map(row => ({ kind: 'screen', id: row.id, label: screenLabel(row) })),
      ...services.map(row => ({ kind: 'service', id: row.id, label: row.name ?? row.id })),
      ...roleIds.map(id => ({ kind: 'role', id, label: described.get(id)?.name ?? id })),
      ...[...permissions.values()].map(row => ({ kind: 'permission', id: row.id, label: row.id, also: row.serviceId })),
      ...rows.map(row => ({ kind: row.channel === 'spa' ? 'view' : 'operation', id: row.id, label: row.operation, also: row.action })),
    ];
    const rank = entry => {
      const id = entry.id.toLowerCase(), label = entry.label.toLowerCase();
      return id === whole || label === whole ? 0 : id.startsWith(whole) || label.startsWith(whole) ? 1 : 2;
    };
    return candidates.filter(entry => (!kind || entry.kind === kind) && matches(words, entry.id, entry.label, entry.also))
      .map((entry, order) => ({ entry, order, rank: rank(entry) }))
      .sort((a, b) => a.rank - b.rank || a.order - b.order)
      .map(({ entry: { kind: kindFound, id, label } }) => ({ kind: kindFound, id, label }));
  }
  const search = (query, { kind = null } = {}) => found(query, kind).slice(0, 50);
  /** One page of the matches, with how many there are in all. A page is at most fifty. */
  function searchPage(query, { kind = null, limit = 50, offset = 0 } = {}) {
    const all = found(query, kind);
    const from = Math.max(0, Math.trunc(Number(offset)) || 0);
    const size = Math.min(50, Math.max(1, Math.trunc(Number(limit)) || 50));
    return { results: all.slice(from, from + size), total: all.length };
  }

  /**
   * Every permission once, with the group it is browsed under and the facts a
   * row shows: the roles that give it, and what is unusual about it. A count
   * that cannot be known is null, with the reason.
   */
  function permissionTree() {
    const why = {};
    if (!roster) why.people = reasons.people ?? 'member_list_unavailable';
    else if (!policy) why.people = reasons.roles ?? 'policy_unavailable';
    // An unreadable policy is not a permission no role gives.
    if (!described.size) why.roles = reasons.roles ?? 'policy_unavailable';
    if (!screens?.paired) why.screens = reasons.screens ?? 'pairings_unavailable';
    const distinct = lists => new Set(lists.flat().map(entry => entry.id)).size;
    const list = [...permissions.values()].map(row => {
      const needing = operationsOf(row.id);
      const reached = needing.filter(called);
      const granting = rolesGranting(row.id);
      const conditions = compactConditions(row);
      const conditionalExtra = needing.filter(entry => entry.additionalActionConditions).length;
      return {
        id: row.id, label: row.label ?? null, path: pathOf(row.id), group: grouping.groupOf(row.owner, row.serviceId), serviceId: row.serviceId, effects: row.effects ?? [],
        scope: row.scope, sensitive: row.sensitive === true, defaultRoles: row.defaultRoles ?? [], operations: needing.length,
        ...(conditions && { conditions }),
        roles: why.roles ? null : granting, exceptions: policy ? { allow: 0, deny: 0, ...exceptionCounts.get(row.id) } : null,
        extra: needing.filter(entry => prerequisites.has(entry.id)).length, limited: why.roles ? null : limitedTo(row, granting),
        ...(conditionalExtra && { conditionalExtra }),
        holders: {
          people: why.people ? null : peopleHolding(row.id).length,
          screens: why.screens ? null : distinct(reached.map(entry => screensOpening(entry.operation))),
          services: distinct(reached.map(entry => servicesCalling(entry.operation))),
        },
      };
    }).sort(byId);
    const size = new Map();
    for (const row of list) size.set(row.group, (size.get(row.group) ?? 0) + 1);
    return {
      groups: grouping.groups().filter(group => size.has(group.id)).map(group => ({ ...group, permissions: size.get(group.id) })),
      policyRevision: policy?.revision ?? null, permissions: list, reasons: why,
    };
  }

  /**
   * The operations of one channel as an outline: each group, its services and
   * how many operations each has (a service with one carries it as `item`). With `rows`, the operations themselves, for
   * one group, one service or the words asked for, at most a thousand, each
   * with its `group`, its `area` (the service it is listed under) and what it
   * `alsoNeeds`, if anything.
   */
  function operationTree({ channel = 'http', query = '', group = null, service = null, rows: wanted = false, offset = 0 } = {}) {
    const words = tokens(query);
    // Only what a row of the tree shows: its id, its operation, its permission and the service it is under.
    const found = rows.filter(row => row.channel === channel
      && matches(words, row.id, row.operation, row.action, placed.get(row.id).area));
    if (wanted) {
      const items = found.filter(row => (!group || placed.get(row.id).group === group) && (!service || placed.get(row.id).area === service));
      const start = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
      return { total: items.length, items: items.slice(start, start + 1000).map(row => ({ ...withNeeds(row), ...placed.get(row.id) })) };
    }
    const counts = new Map();
    const last = new Map();
    for (const row of found) {
      const { group: key, area } = placed.get(row.id);
      if (!counts.has(key)) counts.set(key, new Map());
      counts.get(key).set(area, (counts.get(key).get(area) ?? 0) + 1);
      last.set(key + ' ' + area, row);
    }
    return {
      total: found.length,
      groups: grouping.groups().filter(entry => counts.has(entry.id)).map(entry => {
        // A service with one operation carries it, so the outline can show it without a row to open.
        const list = [...counts.get(entry.id)].map(([id, count]) => ({ id, operations: count,
          ...(count === 1 ? { item: { ...withNeeds(last.get(entry.id + ' ' + id)), ...placed.get(last.get(entry.id + ' ' + id).id) } } : {}) })).sort(byId);
        return { ...entry, operations: list.reduce((sum, row) => sum + row.operations, 0), services: list };
      }),
    };
  }

  // Keep potential checks separate from the ordinary caller list. Admin coverage
  // must know when a request fact could change the answer.
  const requirements = valid.filter(row => prerequisites.has(row.id) || row.alsoNeeds).map(row => ({
    id: row.id, needs: [row.action, ...(row.alsoNeeds ?? prerequisites.get(row.id))].filter(Boolean),
    ...(row.additionalActionConditions ? { conditions: row.additionalActionConditions } : {}),
  }));
  const withNeeds = row => !row.alsoNeeds && prerequisites.has(row.id) ? { ...row, alsoNeeds: prerequisites.get(row.id) } : row;
  /** What a screen's areas or a service's list open: by operation, or the reason that cannot be known. */
  function listFor(kind, id) {
    if (kind === 'person') return { opens: new Map() };
    if (kind === 'screen' && !screens?.paired) return { reason: reasons.screens ?? 'pairings_unavailable' };
    const known = (kind === 'screen' ? screens.paired : services).find(row => row.id === id);
    if (!known) return { missing: true, opens: new Map() };
    const list = kind === 'service' ? known.calls : known.paired === false ? [] : known.opens ?? [];
    return { opens: new Map(list.map(row => [row.operation, row])), ...(known.paired === false ? { note: 'not_paired' } : {}) };
  }
  /** Who to ask the policy about, or the reason it cannot be asked. Null when there is nobody by that id. */
  function coverageSubject(kind, id) {
    if (!['person', 'screen', 'service'].includes(kind)) return null;
    if (!policy) return { reason: reasons.roles ?? 'policy_unavailable' };
    if (!roster) return { reason: reasons.people ?? 'member_list_unavailable' };
    if (kind === 'person' && !members.some(row => row.personId === id)) return null;
    return { subject: { kind: kind === 'screen' ? 'device' : kind, id }, requirements };
  }
  /**
   * One caller against every permission, in one answer. `review` is what the
   * policy's evaluator said of the caller (Administration.coverage), or
   * `{ status }` when it could not be asked. Nothing unread counts as "not".
   */
  function coverage(kind, id, { target = null, review }) {
    const list = listFor(kind, id);
    const failed = !review?.status ? null : review.reason ?? { 403: 'review_not_allowed', 404: 'member_not_verified', 409: 'changed_while_reading' }[review.status]
      ?? 'policy_unavailable';
    if (list.missing && !failed && !review.enrolled) return null;
    const given = new Map((failed ? [] : review.permissions).map(({ id: key, ...row }) => [key, row]));
    const joint = new Map((failed ? [] : review.operations).map(({ id: key, ...row }) => [key, row]));
    const byPolicy = action => failed ? unknown(failed) : !review.enrolled ? notCovered() : given.get(action) ?? unknown('not_reviewable');
    // Neither list says anything about what is not an HTTP request.
    const unread = list.reason;
    const openedBy = row => called(row) ? list.opens?.get(row.operation) : undefined;
    // A failed review leaves everything unknown, also what an area or a list would open.
    const operationAnswer = row => {
      if (failed) return unknown(failed);
      const entry = openedBy(row);
      if (entry && !entry.conditional) return covered();
      const answer = joint.get(row.id) ?? byPolicy(row.action);
      if (answer.status === 'covered') return answer;
      if (entry) return { status: 'depends', limits: [{ kind: 'call', entry: entry.entry }] };
      return unread && called(row) ? unknown(unread) : answer;
    };
    const permissionAnswer = memo(action => {
      const answer = byPolicy(action);
      if (failed) return answer;
      const needing = operationsOf(action);
      if (answer.status === 'covered') return answer;
      if (unread && needing.some(called)) return unknown(unread);
      const opened = needing.map(openedBy).filter(Boolean);
      if (!opened.length) return answer;
      if (opened.length === needing.length && !opened.some(entry => entry.conditional)) return covered();
      return answer.status === 'unknown' ? answer
        : { status: 'depends', limits: [{ kind: 'operations', reached: opened.length, of: needing.length }, ...answer.limits ?? []] };
    });
    const answers = [...permissions.keys()].sort((a, b) => a.localeCompare(b)).map(action => ({ id: action, ...permissionAnswer(action) }));
    const counts = { covered: 0, not_covered: 0, depends: 0, unknown: 0 };
    for (const { status } of answers) counts[status] += 1;
    return {
      kind, id, target: target && (review?.target ?? { ...target, verified: false }), policyRevision: review?.revision ?? policy?.revision ?? null,
      reason: failed ?? list.reason ?? list.note ?? (kind === 'person' && !review.enrolled ? 'no_account' : null), counts, permissions: answers,
      // Only where one operation's answer is not its main permission's.
      operations: valid.filter(row => row.access === 'protected' && (row.action || prerequisites.has(row.id))).flatMap(row => {
        const answer = operationAnswer(row);
        const main = permissions.has(row.action) ? permissionAnswer(row.action) : null;
        const same = answer.status === main?.status && (answer.status === 'not_covered' || JSON.stringify(answer) === JSON.stringify(main));
        return same ? [] : [{ id: row.id, ...answer }];
      }),
    };
  }

  return {
    summary,
    surveyPage(offset) {
      const rows = unchecked?.discrepancies ?? [];
      const start = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
      return { total: rows.length, offset: start, discrepancies: rows.slice(start, start + 100) };
    },
    coverageSubject,
    coverage,
    permissionTree,
    operationTree,
    operations({ query = '', channel = null, limit = 100, offset = 0 } = {}) {
      const words = tokens(query);
      const found = rows.filter(row => (!channel || row.channel === channel)
        && matches(words, row.id, row.operation, row.action, row.serviceId, row.channel));
      const from = Math.max(0, Math.trunc(Number(offset)) || 0);
      const size = Math.min(500, Math.max(1, Math.trunc(Number(limit)) || 100));
      return { total: found.length, items: found.slice(from, from + size) };
    },
    operation(id) {
      const row = operations.get(id);
      if (!row) return null;
      const permission = permissions.get(row.action);
      return {
        ...row, ...placed.get(id),
        ...(!row.invalid && contractCoverage && { contractCoverage: contractCoverageFor(contractCoverage, id, placed.get(id).owner) }),
        permission: permission ? { id: permission.id, path: pathOf(permission.id), serviceId: permission.serviceId, sensitive: permission.sensitive } : null,
        alsoNeeds: row.alsoNeeds ?? prerequisites.get(row.id) ?? [],
        callers: callers(row),
      };
    },
    permission(id) {
      const row = permissions.get(id);
      if (!row) return null;
      const needing = operationsOf(id);
      const { serviceId, effects, scope, sensitive, defaultRoles } = row;
      return {
        id, label: row.label ?? null, path: pathOf(id), serviceId, effects, scope, sensitive, defaultRoles,
        conditions: permissionConditions(row),
        operations: needing.map(withNeeds), alsoNeededFor: secondaryUses.get(id) ?? [], roles: rolesGranting(id),
        holders: {
          people: peopleHolding(id),
          screens: union(needing.map(entry => callers(entry).screens)),
          services: union(needing.map(entry => callers(entry).services)),
        },
      };
    },
    role,
    // Events can outlive a membership change. Match today's people and paired screens.
    refusalScope({ group, role }) {
      if (group !== undefined) {
        if (!isAccessIdentifier(group)) return { invalid: 'invalid_group' };
        if (!policy || !roster?.members) throw new Error('Group members unavailable');
        const saved = groups.get(group);
        if (!saved) return null;
        const listed = new Set(saved.personIds);
        const people = new Set(members.filter(member => member.active && member.householdId === householdId && listed.has(member.personId))
          .map(member => member.personId));
        return { matchesCaller: (kind, who) => kind === 'person' && people.has(who) };
      }
      if (typeof role !== 'string' || !role.trim() || role.length > 200) return { invalid: 'invalid_role' };
      if (!policy || !roster?.members) throw new Error('Role holders unavailable');
      if (!roleIds.includes(role)) return null;
      if (!screens?.paired && devicesInRole(role).length) throw new Error('Screen pairings unavailable');
      const people = peopleInRole(role);
      const paired = screensInRole(role);
      return { matchesCaller: (kind, who) => (kind === 'person' && people.has(who)) || (kind === 'screen' && paired.has(who)) };
    },
    /**
     * What runs without a person, and is never given by a role: the background
     * services with their call lists, the jobs, and the test-harness roles, which
     * exist only in a test installation. Read-only.
     */
    system() {
      return {
        readOnly: true,
        services: services.map(row => ({
          id: row.id, label: row.name ?? row.id, source: row.source ?? null,
          calls: row.calls.map(call => ({ entry: call.entry, conditional: Boolean(call.conditional) })),
        })).sort(byId),
        jobs: valid.filter(row => row.channel === 'job')
          .map(row => ({ id: row.id, name: row.operation, serviceId: row.serviceId, permission: row.action })).sort(byId),
        harnessRoles: harnessRoleList.map(entry => ({ ...entry, testInstallationOnly: true, grantable: false })),
      };
    },
    principal(kind, id, { sources } = {}) {
      return kind === 'person' ? person(id, sources) : kind === 'screen' ? screen(id) : kind === 'service' ? service(id) : null;
    },
    search,
    searchPage,
  };
}
