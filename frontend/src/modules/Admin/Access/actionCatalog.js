import { API_TYPES } from './accessLinks.js';
import { catalogGroups } from './catalogGroups.js';
import { httpRequest } from './endpoints.js';
import { pathOf } from './rolePatterns.js';
import { wordsOf } from './treeShapes.js';

const protectedEntry = row => row?.access === 'protected' && !row.invalid;
const needs = row => row.alsoNeeds ?? [];

export function buildActionCatalog({ permissions = [], groups = [], operations = [] } = {}) {
  const byPermission = new Map(permissions.map(row => [row.id, row]));
  const byOperation = new Map(operations.map(row => [row.id, row]));
  const uses = new Map(permissions.map(row => [row.id, []]));
  const alsoNeededFor = new Map(permissions.map(row => [row.id, []]));
  for (const row of byOperation.values()) {
    if (!protectedEntry(row)) continue;
    uses.get(row.action)?.push(row);
    for (const id of new Set(needs(row))) {
      if (id !== row.action) alsoNeededFor.get(id)?.push(row);
    }
  }
  return {
    groups: catalogGroups(groups), permissions: [...byPermission.values()], operations: [...byOperation.values()],
    byPermission, byOperation, uses, alsoNeededFor,
  };
}

function inBranch(row, at, permission) {
  if (!at) return true;
  const [group, branch] = at.split('/');
  if (row.group !== group) return false;
  if (!branch) return true;
  if (!permission) return (row.area ?? row.serviceId) === branch;
  const path = pathOf(row);
  return path === branch || path.startsWith(branch + '.');
}

function matchesState(row, show) {
  if (show === 'open') return row.access === 'public';
  if (show === 'refused') return row.access === 'refused';
  if (show === 'uncovered') return Boolean(row.unchecked);
  return true;
}

function hasWords(words, ...fields) {
  const text = fields.join(' ').toLowerCase();
  return words.every(word => text.includes(word));
}

/** A selected group controls the outline. Only an explicit branch narrows results. */
export function selectActionRows(catalog, { mode = 'all', type = 'http', q = '', at, show, extra, scope } = {}) {
  const { byPermission, byOperation, uses } = catalog;
  const words = wordsOf(q);
  const exact = q.trim();
  const exactPermission = byPermission.has(exact);
  const exactOperation = byOperation.has(exact) && !(mode === 'all' && exactPermission);
  const channel = API_TYPES.find(entry => entry.type === type)?.channel ?? 'http';
  const labels = new Map(catalog.groups.map(group => [group.id, group.label]));
  const matchesPermission = row => row && hasWords(words, row.id, row.label, row.name, row.serviceId, labels.get(row.group),
    ...(row.effects ?? []), row.sensitive ? 'sensitive' : '');
  const actions = [];
  const pages = [];
  const operations = [];
  const matchingActions = new Set();
  const matchingUses = new Set();

  for (const row of catalog.operations) {
    const page = row.channel === 'spa';
    if (mode === 'pages' && !page) continue;
    if (mode === 'apis' && row.channel !== channel) continue;
    if (!matchesState(row, show)) continue;
    const primary = protectedEntry(row) ? byPermission.get(row.action) : undefined;
    const additional = protectedEntry(row) ? needs(row) : [];
    if (extra && !additional.length) continue;
    if (scope && primary?.id !== scope && !additional.includes(scope)) continue;
    if (!inBranch(row, at, false) && !(mode === 'all' && primary && inBranch(primary, at, true))) continue;
    if (exactOperation && row.id !== exact) continue;
    if (exactPermission && mode === 'all') {
      if (primary?.id === exact || additional.includes(exact)) matchingUses.add(row);
      continue;
    }
    if (!hasWords(words, row.id, row.name, row.label, row.operation, httpRequest(row)?.path,
      row.area, labels.get(row.group), primary?.id, primary?.label, ...additional)) {
      // A permission-only match can still expose its eligible uses. Keep
      // those links out of the result list and preserve the exact-ID test.
      if (mode === 'all' && primary && (matchesPermission(primary)
        || additional.some(id => matchesPermission(byPermission.get(id))))) matchingUses.add(row);
      continue;
    }

    if (primary) matchingUses.add(row);
    if (page) {
      if (mode === 'pages' || words.length || show || scope) pages.push(row);
    } else if (mode === 'apis' || !primary) {
      operations.push(row);
    } else {
      matchingActions.add(primary.id);
    }
  }

  if (mode === 'all') {
    for (const row of catalog.permissions) {
      if (exactPermission && row.id !== exact) continue;
      if (matchingActions.has(row.id)) {
        actions.push(row);
        continue;
      }
      if (!inBranch(row, at, true)) continue;
      if (exactOperation || show || (scope && row.id !== scope)) continue;
      if (extra && !(row.extra > 0 || row.conditionalExtra > 0 || uses.get(row.id).some(entry => needs(entry).length))) continue;
      if (matchesPermission(row)) actions.push(row);
    }
  }
  return { actions, pages, operations, matchingUses };
}

const statuses = ['covered', 'not_covered', 'depends', 'unknown'];
const named = value => typeof value === 'string' && Boolean(value.trim());
const unknown = () => ({ status: 'unknown' });

function sameTarget(actual, requested) {
  if (requested == null) return actual === null;
  return named(requested.type) && requested.type.length <= 512 && named(requested.id) && requested.id.length <= 512
    && actual?.type === requested.type && actual.id === requested.id && typeof actual.verified === 'boolean';
}

function validOutcome(row) {
  if (!named(row?.id) || !statuses.includes(row.status)) return false;
  if (row.reason !== undefined && !named(row.reason)) return false;
  if (row.missing !== undefined && (row.status !== 'not_covered' || !Array.isArray(row.missing)
    || !row.missing.every(named))) return false;
  if (row.status === 'depends') {
    return Array.isArray(row.limits) && row.limits.length > 0
      && row.limits.every(limit => ['target', 'owner', 'proof', 'check', 'operations', 'call'].includes(limit?.kind));
  }
  if (row.limits !== undefined) return false;
  return row.status !== 'unknown' || named(row.reason);
}

function indexOutcomes(rows, counts) {
  if (!Array.isArray(rows)) return null;
  const index = new Map();
  const totals = { covered: 0, not_covered: 0, depends: 0, unknown: 0 };
  for (const row of rows) {
    if (!validOutcome(row) || index.has(row.id)) return null;
    index.set(row.id, row);
    totals[row.status] += 1;
  }
  if (counts !== undefined && !statuses.every(status => counts?.[status] === totals[status])) return null;
  return index;
}

/** The server sends only operations whose result differs from their primary permission. */
export function projectCoverage(answer, selection, revision) {
  if (!answer || !['person', 'screen', 'service'].includes(selection?.kind) || !named(selection.id)
    || answer.kind !== selection.kind || answer.id !== selection.id
    || !Number.isSafeInteger(revision) || revision < 0 || answer.policyRevision !== revision
    || !sameTarget(answer.target, selection.target)) {
    return { permission: unknown, operation: unknown };
  }
  const permissions = indexOutcomes(answer.permissions, answer.counts);
  const operations = indexOutcomes(answer.operations);
  if (!permissions || !operations) return { permission: unknown, operation: unknown };

  const permission = id => permissions.get(id) ?? unknown();
  const operation = row => protectedEntry(row) && named(row.id)
    ? operations.get(row.id) ?? permission(row.action) : unknown();
  return { permission, operation };
}

export function summarizeGroup(items, { rolesOf, statusOf, extraOf, conditionalOf }) {
  const counts = new Map();
  const seen = new Set();
  const stats = { total: 0, roles: null, unknownRoles: 0, extra: 0, covered: 0, depends: 0, unknown: 0, notCovered: 0 };
  for (const row of items) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    stats.total += 1;
    const roles = rolesOf(row);
    if (roles == null) stats.unknownRoles += 1;
    else {
      for (const id of new Set(roles.map(role => role.id))) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    if (extraOf(row) === true) stats.extra += 1;
    if (conditionalOf?.(row)) stats.conditionalExtra = (stats.conditionalExtra ?? 0) + 1;
    const status = statusOf(row);
    if (status === 'not_covered') stats.notCovered += 1;
    else if (status === 'covered' || status === 'depends') stats[status] += 1;
    else stats.unknown += 1;
  }
  if (!stats.unknownRoles) {
    stats.roles = [...counts].map(([id, count]) => ({ id, count }))
      .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
  }
  return stats;
}
