import { isDeepStrictEqual } from 'node:util';
import { readContractManifests } from '#composition/access/accessModelSources.mjs';
import { permissionMatrix } from '../permission-matrix.mjs';
import { comparisonContexts, comparisonStatus, scenarios } from '../decision-parity.mjs';

const roles = ['admin', 'member', 'owner'];
function requireEvidence(valid, id) {
  if (!valid) throw new Error('Missing or contradictory IAM evidence for ' + id);
}

function index(rows, key = 'id') {
  const entries = new Map(rows.map(row => [row[key], row]));
  requireEvidence(entries.size === rows.length, 'duplicate ' + key);
  return entries;
}

// Authority and inheritance are not repeated in the decision CLI. Bind them
// to the current owner declarations and shipped policy, never station roles.
let declared;
function declarations() {
  if (!declared) {
    const manifests = readContractManifests();
    const matrix = permissionMatrix(manifests);
    requireEvidence(!matrix.issues.length, 'declared permissions');
    const wire = index(manifests.flatMap(m => m.operations.map(row => ({
      id: row.operationId + (row.variant ? '~' + row.variant : ''),
      security: row.http?.security, selector: row.selector, access: row.access,
    }))));
    declared = { wire, permissions: index(matrix.permissions), operations: index(matrix.operations) };
  }
  return declared;
}

function comparePrimary(id, p, comparison, revision) {
  requireEvidence(comparison?.primary === p.id, id);
  const contexts = [...comparisonContexts(p)];
  requireEvidence(contexts.length && contexts.length === comparison.observations.length, id);
  comparison.observations.forEach((observation, i) => {
    requireEvidence(isDeepStrictEqual(observation.context, contexts[i])
      && observation.status === 'agreement' && comparisonStatus(observation) === 'agreement'
      && observation.enforcement.policyRevision === revision, id);
  });
}

function compareScenario(spec, result, needs, permissions, revision) {
  const { id, expected } = spec;
  requireEvidence(result && Object.entries(spec).every(([key, value]) => isDeepStrictEqual(result[key], value))
    && result.actual === expected && result.explanation === expected && result.joint?.id === id
    && result.joint.status === { deny: 'not_covered', allow: 'covered', challenge: 'depends', indeterminate: 'unknown' }[expected]
    && result.checks.length === needs.length, id);
  const selectedRole = spec.kind ? null : spec.role === 'inherited' ? 'inherit-admin' : spec.role ?? 'member';
  for (const [i, need] of needs.entries()) {
    const check = result.checks[i];
    const p = permissions.get(need.id);
    requireEvidence(check.id === p.id && check.source === need.source && check.condition === need.condition
      && check.selectedRole === selectedRole && check.selection === (selectedRole && p.selected[selectedRole])
      && isDeepStrictEqual(check.effects, p.effects), id);
    if (need.condition && spec[need.condition] !== true) {
      requireEvidence(check.rule === need.condition && check.actual === (spec[need.condition] === false ? 'skipped' : 'indeterminate'), id);
      continue;
    }
    const target = spec.noTarget ? null : { type: p.resourceType, id: p.id === 'admin.enter' ? 'admin' : 'target',
      householdId: p.scope === 'system' ? null : spec.foreign ? 'foreign' : 'fixture',
      ownerId: p.relationship || p.scope === 'person' ? spec.owner ?? 'self' : null };
    const decision = check.enforcement;
    requireEvidence(isDeepStrictEqual(check.resource, target) && check.actual === check.explanation, id);
    // A relationship check can still deny a selected inherited grant.
    if (spec.role === 'inherited') {
      requireEvidence(check.selection && isDeepStrictEqual(check.roles, [spec.role]), id);
    }
    if (spec.noTarget || spec.noContext) {
      requireEvidence(decision === null && check.actual === 'indeterminate', id);
    } else {
      requireEvidence(decision && decision.reason === check.rule && decision.policyRevision === check.policyRevision
        && decision.effect === (spec.enforcement ?? check.actual)
        // AccessService rejects a foreign household before reading policy.
        && (spec.foreign ? decision.reason === 'foreign_resource' && decision.policyRevision === null
          : decision.policyRevision === revision), id);
    }
  }
  const blocked = result.checks.filter(c => c.actual === 'deny').map(c => c.id);
  requireEvidence(isDeepStrictEqual(result.joint.missing ?? [], blocked)
    && result.blocker === (expected === 'allow' ? null : result.checks.find(c => c.actual === expected)?.id)
    && (spec.name !== 'wildcard-member' || result.blocker === 'admin.enter')
    && (expected !== 'allow' || result.checks.every(c => ['allow', 'skipped'].includes(c.actual))), id);
}

function summary(p) {
  return { caller: p.callerKinds, surfaces: p.surfaces, scope: p.scope, proof: p.proof, authority: p.authority,
    target: p.resourceType, relationship: p.relationship, effects: p.effects, checks: p.checks };
}

function link(node, key, id) {
  if (!node[key].includes(id)) node[key].push(id);
}

export function iamGraph(rows, matrix, parity) {
  requireEvidence([matrix, parity].every(r => r.assembly === 'declared' && r.issues?.length === 0)
    && matrix.revision === parity.revision, 'reports');
  const permissions = index(matrix.permissions);
  const operations = index(matrix.operations);
  const comparisons = index(parity.comparisons);
  const results = index(parity.results, 'testId');
  const bySubject = Map.groupBy(parity.results, result => result.id);
  const cases = Map.groupBy(scenarios(matrix, permissions), spec => spec.id);
  const byOperation = Object.create(null);
  const byResource = Object.create(null);
  const byAction = Object.create(null);
  const byRole = Object.create(null);
  index(rows);
  for (const row of rows.toSorted((a, b) => a.id < b.id ? -1 : 1)) {
    const { id, access, action, owner, channel, operation } = row;
    requireEvidence(row.publication?.visibility === 'published'
      && id === row.operationId + (row.variant ? '~' + row.variant : ''), id);
    const wire = declarations().wire.get(id);
    requireEvidence(wire?.access === access && isDeepStrictEqual(wire.security, row.http?.security)
      && isDeepStrictEqual(wire.selector, row.selector), id);
    const op = operations.get(id);
    if (access !== 'protected') {
      requireEvidence(['public', 'refused'].includes(access) && !op && !action, id);
      continue;
    }
    requireEvidence(op && isDeepStrictEqual(op, declarations().operations.get(id)) && op.primary === action
      && op.owner === owner && op.channel === channel && op.operation === operation, id);
    const entryGates = op.secondary.filter(s => s.source === 'admin-entry').map(s => s.id);
    const prerequisites = op.secondary.filter(s => s.source === 'manifest').map(s => s.id);
    const conditions = Object.fromEntries(op.secondary.filter(s => s.condition).map(s => [s.id, s.condition]));
    requireEvidence(isDeepStrictEqual(row.additionalActions ?? [], prerequisites)
      && isDeepStrictEqual(row.additionalActionConditions ?? {}, conditions), id);
    const needs = [{ id: action, source: 'primary' }, ...op.secondary];
    for (const need of needs) {
      const p = permissions.get(need.id);
      const source = declarations().permissions.get(need.id);
      requireEvidence(p && source && Object.keys(source).every(key => isDeepStrictEqual(p[key], source[key])), need.id);
    }
    const primary = permissions.get(action);
    comparePrimary(id, primary, comparisons.get(id), parity.policyRevision);
    const specs = cases.get(id) ?? [];
    for (const spec of specs) compareScenario(spec, results.get(id + '/' + spec.name), needs, permissions, parity.policyRevision);
    requireEvidence((bySubject.get(id)?.length ?? 0) === specs.length, id);

    const resource = row.documentation.resource;
    const roleDefaults = roles.filter(role => needs.every(need => permissions.get(need.id).selected[role]));
    byOperation[id] = { actions: [action, ...prerequisites], entryGates, conditions, resource,
      ...summary(primary), roleDefaults };
    const group = byResource[resource] ??= { operations: [], actions: [] };
    group.operations.push(id);
    for (const need of needs) {
      const p = permissions.get(need.id);
      const node = byAction[p.id] ??= { ...summary(p), operations: [], resources: [],
        roleDefaults: roles.filter(role => p.selected[role]),
        inheritedBy: roles.filter(role => p.selected['inherit-' + role]),
        configuration: 'In Admin, review the permission ' + p.path + ' and check the caller’s access.' };
      node.operations.push(id);
      link(node, 'resources', resource);
      link(group, 'actions', p.id);
      for (const role of node.roleDefaults) {
        const defaults = byRole[role] ??= { label: 'Shipped default', actions: [], operations: [] };
        link(defaults, 'actions', p.id);
        if (roleDefaults.includes(role)) link(defaults, 'operations', id);
      }
    }
  }
  return structuredClone({ byOperation, byAction, byResource, byRole });
}
