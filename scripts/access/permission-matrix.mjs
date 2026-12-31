import { execFileSync } from 'node:child_process';
import { contractTree, declarationsAt } from './contract-tree.mjs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { adminPrerequisites, readContractManifests } from '#composition/access/accessModelSources.mjs';
import { attachPermissionOperations, matchingAction } from '#composition/access/contractCatalog.mjs';
import { createAccessModel } from '../../__capabilities/iam/server/public.mjs';
import { builtInParentPermissions, builtInRolePermissions, isDelegableRolePermission,
  patternPermissions, roleSelectionLimits } from '../../__capabilities/iam/server/domain/roleGrants.mjs';

const builtIns = ['owner', 'admin', 'member'];
const patterns = { wildcard: '*', read: { pattern: '*', effects: ['read'] },
  write: { pattern: '*', effects: ['write'] }, ordinary: { pattern: '*', ordinary: true } };
const roles = Object.entries(patterns).map(([id, pattern]) => ({ id, name: id, patterns: [pattern], direct: [], parents: [] }));
const fields = ['scope', 'callerKinds', 'surfaces', 'authority', 'relationship', 'policyDomain', 'checks', 'proof'];
const idOf = row => row.operationId + (row.variant ? '~' + row.variant : '');

function selections(p) {
  const limits = roleSelectionLimits(p);
  const selected = { direct: isDelegableRolePermission(p) };
  const excluded = {};
  if (!selected.direct) excluded.direct = limits.direct;
  for (const role of builtIns) {
    selected[role] = builtInRolePermissions(role, [p]).length > 0;
    if (!selected[role]) excluded[role] = role === 'member' ? limits.defaults ?? 'not-declared-for-member'
      : limits.membership ?? 'owner-only';
    const key = 'inherit-' + role;
    selected[key] = builtInParentPermissions(role, [p]).length > 0;
    if (!selected[key]) excluded[key] = limits.defaults ?? limits.direct ?? 'requires-role-and-admin-default';
  }
  for (const [id, pattern] of Object.entries(patterns)) {
    selected[id] = patternPermissions(pattern, [p]).length > 0;
    if (!selected[id]) excluded[id] = limits.pattern ?? (id === 'ordinary'
      ? limits.defaults ?? limits.direct ?? 'requires-admin-default' : 'effect-outside-filter');
  }
  return { selected, excluded, defaultLimit: limits.defaults };
}

export function permissionMatrix(manifests, catalog = createFoundationActionCatalog()) {
  const issues = [];
  const definitions = new Map();
  const declaredIds = new Set();
  const permissions = [];
  const operations = [];
  const seen = new Set();
  const alsoNeeds = adminPrerequisites();
  const issue = (code, owner, id, permission) => issues.push({ code, owner, id, permission });
  if (!manifests.length) issue('missing-contracts', 'platform');
  const resolved = manifests.filter(m => {
    if (m.invalid) issue('invalid-contract', m.owner);
    return !m.invalid;
  }).map(({ owner, permissions: declared, operations }) => ({
    owner, operations, permissions: declared.flatMap(p => {
      const { id, resourceType, serviceId, sensitive, effects, defaultRoles } = p;
      if (declaredIds.has(id)) {
        issue('duplicate-permission', owner, id);
        return [];
      }
      declaredIds.add(id);
      const foundation = catalog.action(id);
      let action;
      try { action = matchingAction(catalog, p); } catch { /* Invalid declarations stay unresolved. */ }
      if (!action) {
        issue('conflicting-or-invalid-constraints', owner, id);
        return [];
      }
      // Only resolved definitions can satisfy primary, secondary or Admin references.
      definitions.set(id, { ...p, owner, operations: [] });
      const provenance = Object.fromEntries(fields.map(key => [key, Object.hasOwn(p, key)
        ? foundation ? 'manifest+catalog' : 'manifest' : foundation ? 'catalog' : 'implicit']));
      const permission = { ...p, ...action };
      permissions.push({ owner, id, serviceId, resourceType, sensitive, effects, defaultRoles,
        ...action, provenance, ...selections(permission) });
      return [permission];
    }),
  }));
  for (const { owner, operations: entries } of resolved) {
    for (const row of entries.filter(r => r.access === 'protected')) {
      const id = idOf(row);
      if (seen.has(id)) issue('duplicate-operation', owner, id);
      seen.add(id);
      attachPermissionOperations(definitions, { ...row, owner }, null,
        (code, _, permission) => issue(code, owner, id, permission));
      const independent = alsoNeeds(row);
      const secondary = [...new Set([...(row.additionalActions ?? []), ...independent])].filter(key => key !== row.action)
        .map(key => ({ id: key, source: independent.includes(key) ? 'admin-entry' : 'manifest',
          condition: independent.includes(key) ? null : row.additionalActionConditions?.[key] ?? null }));
      for (const key of independent) if (!definitions.has(key)) issue('missing-entry', owner, id, key);
      operations.push({ owner, id, channel: row.channel, operation: row.operation, primary: row.action, secondary });
    }
  }
  if (!operations.length || !permissions.length) issue('missing-coverage', 'platform');
  const tree = createAccessModel({ manifests: resolved, policy: { roles }, alsoNeeds }).permissionTree();
  const admin = new Map(tree.permissions.map(row => [row.id, row]));
  const counts = { permissions: permissions.length, protected: operations.length, emptyDefaults: 0, inheritedProof: 0, inheritedPrimaryProof: 0,
    sensitiveWildcard: 0 };
  for (const p of permissions) {
    const row = admin.get(p.id);
    p.path = row?.path;
    if (!definitions.get(p.id).operations.length && !operations.some(op => op.secondary.some(s => s.id === p.id))) {
      issue('unused-permission', p.owner, p.id);
    }
    if (!p.defaultRoles.length) counts.emptyDefaults++;
    if (p.provenance.proof === 'catalog') {
      counts.inheritedProof++;
      counts.inheritedPrimaryProof += operations.filter(op => op.primary === p.id).length;
    }
    if (p.sensitive && p.selected.wildcard) counts.sensitiveWildcard++;
    for (const [key, value] of Object.entries(p.selected)) counts[key] = (counts[key] ?? 0) + Number(value);
    for (const key of [...builtIns, ...Object.keys(patterns)]) {
      if (row?.roles?.some(r => r.id === key) !== p.selected[key]) issue('tree-selection-' + key, p.owner, p.id);
    }
  }
  return { assembly: 'declared', counts, issues, permissions, operations };
}

export function matrixDeltas(previous, current) {
  if (previous.assembly !== 'declared' || previous.issues.length || !previous.permissions.length
      || !previous.operations.length) throw new Error('Incomplete comparison matrix');
  return ['permissions', 'operations'].flatMap(kind => {
    const before = new Map(previous[kind].map(p => [p.id, p]));
    const after = new Map(current[kind].map(p => [p.id, p]));
    return [...new Set([...before.keys(), ...after.keys()])].filter(id => !isDeepStrictEqual(before.get(id), after.get(id)))
      .map(id => ({ kind, id, owner: (after.get(id) ?? before.get(id)).owner, before: before.get(id), after: after.get(id) }));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const revision = git('rev-parse', 'HEAD');
  const dirty = Boolean(git('status', '--porcelain'));
  const report = permissionMatrix(readContractManifests());
  // Read only data from the audit tree. Both sides use the current compiler and domain.
  const ref = process.argv[2];
  const comparedDeclarations = ref ? git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}') : null;
  const historical = comparedDeclarations && contractTree(comparedDeclarations);
  const previous = historical && permissionMatrix(declarationsAt(historical.paths, historical.read));
  const deltas = previous ? matrixDeltas(previous, report) : null;
  const changedSelections = deltas?.filter(d => d.kind === 'permissions').flatMap(({ owner, id, before, after }) =>
    Object.keys((after ?? before).selected).filter(key => Boolean(before?.selected[key]) !== Boolean(after?.selected[key]))
      .map(key => ({ owner, id, key, selected: Boolean(after?.selected[key]) }))) ?? null;
  console.log(JSON.stringify({ revision, dirty, ...report, comparedDeclarations, changedSelections, deltas }, null, 2));
  if (report.issues.length || deltas?.length || dirty) process.exitCode = 1;
}
