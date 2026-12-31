#!/usr/bin/env node
import { inventoryRevision } from './preflight/provenance.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { describeRoles, rolePermissions } from '../../__capabilities/iam/server/domain/roleGrants.mjs';
import { accessCallerKinds } from '../../shared/contracts/access.mjs';
import { ActionCatalog, stationBootstrapPolicy } from '#apps/auth/ActionCatalog.mjs';
import { isContractOwnerPath, loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { operationKey } from '#composition/access/operationInventory.mjs';
import { matchesPermissionReference, matchesRegisteredDispatch, matchesStationObservation, matchesSocketObservation, matchesWorkloadObservation, registeredResolver } from '#composition/access/registeredDispatch.mjs';
import { matchesBrowserRegistration, browserPermissionReference } from '#composition/access/browserEntryContract.mjs';
import { installedContracts } from '#composition/access/foundation.mjs';
import { validateApiDocument } from '#composition/access/openApiValidation.mjs';
import { resolveApiReference } from '#system/http/apiDocumentTraversal.mjs';
import { BASELINE_DIR, readBaseline } from './contract-baseline.mjs';
import { previousContractsAt } from './contract-tree.mjs';

const sort = values => [...values].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'));
const tuple = row => [row.owner ?? null, row.surfaceId ?? null, row.channel ?? null, row.operation ?? row.mountedOperation ?? row.parentPath ?? null,
  row.variant ?? '', row.action ?? row.inheritedPolicy?.action ?? null, row.source ?? null];
// Worth naming, never a reason to stop a build or to enter the baseline.
const advisoryCodes = new Set(['missing-example', 'previous-role-comparison-unavailable']);
export const historicalRoleWarning = 'Previous role comparison unavailable. Review the destination baseline, declarations and action catalog.';
export const gapKey = issue => JSON.stringify([issue.code, ...tuple(issue), issue.reason ?? null]);
const roles = ['admin', 'member', 'owner'];
const effects = ['read', 'write', 'execute', 'impersonate', 'inject', 'clock', 'provision'];
const authorities = [null, 'admin', 'owner'];
// Baselines predating the authority field cannot establish that an action
// was previously ordinary. Keep them restricted for historical role diffs.
const authorityOf = permission => authorities.includes(permission.authority) ? permission.authority : 'unknown';
const identity = permission => ({ id: permission.id, serviceId: permission.serviceId, resourceType: permission.resourceType,
  scope: permission.scope, effects: sort(permission.effects ?? []), sensitive: permission.sensitive, authority: authorityOf(permission), operations: sort(permission.operations ?? []),
  ...(permission.sharedWith ? { owner: permission.owner, sharedWith: sort(permission.sharedWith) } : {}),
  ...(permission.browserEntryOwners ? { owner: permission.owner, browserEntryOwners: sort(permission.browserEntryOwners) } : {}) });

// The writer must update every field the reviewer compares, including a change
// to the owner of a permission shared with a browser entry or another service.
export function changedPermissionFields(previous, current) {
  const record = p => p ? { ...identity(p), defaultRoles: sort(p.defaultRoles ?? []) } : {};
  const before = record(previous), after = record(current);
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
}

const pureReads = permissions => sort(permissions.filter(p => p.effects?.length === 1 && p.effects[0] === 'read')
  .flatMap(p => p.operations.map(operation => ({ serviceId: p.serviceId, id: p.id, ...operation }))));

function roleChanges(before, after, syntheticRoles) {
  const policy = { roles: syntheticRoles };
  function effective(permissions, validatePermissions) {
    const byAction = new Map(permissions.map(p => [p.id, p]));
    return new Map(describeRoles(policy, permissions, { validatePermissions }).map(role => [
      role.id, sort([...new Set([...role.direct, ...role.inherited.map(row => row.action)])]
        .map(action => identity(byAction.get(action)))),
    ]));
  }
  const current = effective(after, true);
  if (!before) return [];
  const previous = effective(before, false);
  return [...current.keys()].sort().flatMap(role => {
    const old = previous.get(role) ?? [], next = current.get(role);
    if (JSON.stringify(old) === JSON.stringify(next)) return [];
    const reviewRequired = next.some(item => !old.some(row => JSON.stringify(row) === JSON.stringify(item)));
    return [{ role, before: old, after: next, reviewRequired }];
  });
}

const gapAllowances = baseline => new Map((baseline.gaps ?? []).map(entry => [JSON.stringify(entry.key), entry.count]));

// The baseline owns authority and operation membership. Only the role model
// needs the caller list, which belongs to the action at this revision.
function roleInput(permissions, actions, report) {
  if (!Array.isArray(actions)) {
    report?.('role-comparison-unavailable', { source: 'current actions' }, 'Missing or invalid action descriptors');
    return null;
  }
  const descriptors = new Map();
  for (const action of actions) {
    const { id, callerKinds } = action ?? {};
    descriptors.set(id, descriptors.has(id) ? null : callerKinds);
  }
  const rows = permissions.map(({ callerKinds: _ignored, ...p }) => ({ ...p, authority: authorityOf(p) }));
  let valid = true;
  for (const { id } of rows) {
    const kinds = descriptors.get(id);
    if (!Array.isArray(kinds) || !kinds.length || !kinds.every(kind => accessCallerKinds.includes(kind))) {
      valid = false;
      report?.('role-comparison-unavailable', { source: 'current actions', action: id }, 'Missing or invalid caller kinds');
    }
  }
  if (!valid) return null;
  return rolePermissions({
    permissions: () => rows,
    action: id => ({ callerKinds: descriptors.get(id) }),
  });
}

/** Only an installed inventory can establish whether an allowance has been retired. */
export function checkReviewedBaseline({ permissions, actions, baseline = {}, previousBaseline = baseline, previousActions, syntheticRoles = [], counts }) {
  const issues = [];
  const legacy = gapAllowances(baseline);
  const report = (code, row, detail) => issues.push({ code, ...row, detail });
  const previousGaps = gapAllowances(previousBaseline ?? {});
  for (const [key, count] of legacy) {
    if (count > (previousGaps.get(key) ?? 0)) report('baseline-expanded', { source: BASELINE_DIR }, { key, count });
  }
  const retiredGaps = !counts ? [] : [...legacy].filter(([key, count]) => (counts.get(key) ?? 0) < count)
    .map(([key, count]) => ({ key: JSON.parse(key), before: count, after: counts.get(key) ?? 0 }));
  for (const gap of retiredGaps) {
    report('baseline-retired', { source: BASELINE_DIR }, gap);
  }
  let roleDeltas = [];
  let roleComparisonUnavailable = false;
  try {
    const before = previousBaseline?.permissions ?? [];
    if (actions === undefined && previousActions === undefined) {
      // Standalone synthetic comparisons already supply their own role inputs.
      const withAuthority = rows => rows.map(p => ({ ...p, authority: authorityOf(p) }));
      roleDeltas = roleChanges(withAuthority(before), withAuthority(permissions), syntheticRoles);
    } else {
      const current = roleInput(permissions, actions, report);
      // Null denotes a first push. Missing historical descriptors mean the
      // destination exists but its eligibility could not be established.
      const previous = previousActions === null ? null : roleInput(before, previousActions);
      roleComparisonUnavailable = previousActions !== null && !previous;
      if (current) roleDeltas = roleChanges(previous, current, syntheticRoles);
    }
  } catch (error) {
    report('invalid-role', { source: 'synthetic role definitions' }, error.message);
  }
  const reviewed = new Map((baseline.permissions ?? []).map(permission => [permission.id, permission]));
  const current = new Map(permissions.map(permission => [permission.id, permission]));
  for (const permission of current.values()) {
    const previous = reviewed.get(permission.id);
    if (!previous || changedPermissionFields(previous, permission).some(field => field !== 'defaultRoles')
        || (permission.defaultRoles ?? []).some(role => !previous.defaultRoles?.includes(role))) {
      report('unreviewed-permission-change', { source: BASELINE_DIR, action: permission.id },
        { before: previous ?? null, after: permission, reviewRequired: true });
    }
  }
  const reviewRequired = roleComparisonUnavailable || roleDeltas.some(row => row.reviewRequired);
  return { issues, retiredGaps, roleDeltas, roleComparisonUnavailable, reviewRequired };
}

export function checkApiContracts({ inventory, compiled, baseline = {}, previousBaseline = baseline, previousActions, mode = 'local', tests = {}, syntheticRoles = [], inventoryPath = null }) {
  if (!Array.isArray(inventory?.rows) || !inventory.rows.length) throw new Error('Empty API inventory');
  if (!['local', 'ci'].includes(mode)) throw new Error('Mode must be local or ci');
  const issues = [];
  const rows = inventory.rows.filter(row => row.observed === true);
  if (!rows.length) throw new Error('No mounted operations in API inventory');
  const observed = new Map(rows.map(row => [operationKey(row), row]));
  const declarations = new Map((compiled.operations ?? compiled.declarations ?? []).map(row => [operationKey(row), row]));
  const bindings = new Map();
  const bindingFields = ['action', 'owner', 'access', 'operationId', 'selector', 'registeredDispatch', 'permissionRef', 'browserEntry'];
  const registered = new Map();
  for (const surface of inventory.registeredSurfaces ?? []) {
    const id = operationKey(surface);
    registered.set(id, registered.has(id) ? null : surface);
  }
  if (!compiled.issues?.length) bindingFields.push('resourceType', 'scope', 'resolver', 'effects', 'serviceId', 'additionalPermissions');
  const permissions = new Map((compiled.permissions ?? []).map(row => [row.id, row]));
  const legacy = gapAllowances(baseline);
  const counts = new Map();
  // A new selector on a URL belongs with that URL's other selectors, not with the router that mounts it.
  const declaringOwner = row => {
    const owners = new Set([...declarations.values()].filter(one => one.surfaceId === row.surfaceId && one.channel === row.channel && one.operation === row.operation).map(one => one.owner));
    return owners.size === 1 ? [...owners][0] : null;
  };
  function report(code, row, legacyEligible = false, detail = undefined) {
    const [owner, surfaceId, channel, operation, variant, action, source] = tuple(row);
    const location = source ?? (owner?.includes('/') ? `${owner}/api.contract.yml` : 'installed surface inventory');
    const issue = { code, owner, surfaceId, channel, operation, variant, action, source, ...(row.reason ? { reason: row.reason } : {}),
      ...(detail === undefined ? {} : { detail }) };
    const key = gapKey(issue);
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    const known = legacyEligible && count <= (legacy.get(key) ?? 0);
    issues.push({ ...issue, location, legacyEligible, legacy: known, severity: known || mode === 'local' || advisoryCodes.has(code) ? 'warning' : 'error',
      remediation: code === 'missing-declaration' && owner ? `npm run api:scaffold -- --owner ${JSON.stringify(declaringOwner(row) ?? owner)}${inventoryPath ? ` --inventory ${inventoryPath}` : ''} --dry-run`
        : code === 'orphan-declaration' ? `Remove this operation from ${location}, or restore its route; npm run api:contracts:check`
        : code === 'unreviewed-permission-change' ? `Review ${action} in ${row.declaredIn ?? 'its manifest'}, then node scripts/access/update-api-contract-baseline.mjs ${inventoryPath ?? 'INVENTORY.json'}`
        : code === 'missing-example' ? `Add a request body example with invented values in ${owner}/api.contract.yml`
        : code === 'previous-role-comparison-unavailable' ? historicalRoleWarning
        : code === 'baseline-retired' ? `Remove or reduce the resolved allowance in ${location}; npm run api:contracts:check`
          : `Review ${location}; npm run api:contracts:check` });
  }
  for (const binding of inventory.bindings ?? []) {
    const id = operationKey(binding);
    if (bindings.has(id)) report('duplicate', { ...binding, source: observed.get(id)?.source });
    else bindings.set(id, binding);
  }
  for (const row of rows) {
    const id = operationKey(row);
    const declaration = declarations.get(id);
    if (!declaration) { report('missing-declaration', row, true); continue; }
    const binding = bindings.get(id);
    if (!binding || bindingFields.some(field => !isDeepStrictEqual(binding[field], declaration[field]))
        || JSON.stringify(sort(binding.additionalActions ?? [])) !== JSON.stringify(sort(declaration.additionalActions ?? []))) {
      report('missing-binding', { ...declaration, source: row.source });
    }
    if ((declaration.registeredDispatch || stationBootstrapPolicy(declaration.operation))
        && (!matchesRegisteredDispatch(declaration, registered.get(id))
        || !isDeepStrictEqual(row.registeredBinding, registered.get(id))
        || !isDeepStrictEqual(row.mountedBinding, registered.get(id))
        || stationBootstrapPolicy(declaration.operation) && !matchesStationObservation(declaration, row)
        || row.channel === 'ws' && !matchesSocketObservation(declaration, row)
        || ['cli', 'job'].includes(row.channel) && !matchesWorkloadObservation(declaration, row))) {
      report('invalid_registered_dispatch', { ...declaration, source: row.source });
    }
    if (declaration.browserEntry?.retainRegistration && (!matchesBrowserRegistration(declaration, registered.get(id))
        || !isDeepStrictEqual(row.registeredBinding, registered.get(id)))) {
      report('invalid_browser_entry', { ...declaration, source: row.source });
    }
    if (row.unavailable === true && declaration.access !== 'refused') report('invalid_refusal', { ...declaration, source: row.source });
    if (!['protected', 'public', 'refused'].includes(declaration.access)) report('unresolved', { ...declaration, source: row.source });
    if (declaration.access === 'protected' && !compiled.issues?.length) {
      if (declaration.permissionRef && !permissions.get(declaration.action)?.sharedWith && !browserPermissionReference(declaration, permissions.get(declaration.action))) {
        report('invalid_permission_reference', { ...declaration, source: row.source });
      }
      for (const action of [declaration.action, ...declaration.additionalActions ?? []]) {
        const permission = permissions.get(action);
        if (!permission || !permission.operations.some(operation => operationKey(operation) === id)) {
          report('missing-permission', { ...declaration, action, source: row.source });
        }
      }
    }
  }
  for (const [id, declaration] of declarations) {
    if (!observed.has(id)) report('orphan-declaration', declaration);
  }
  for (const [id, binding] of bindings) {
    if (!declarations.has(id)) report('orphan-binding', { ...binding, source: observed.get(id)?.source });
  }
  if (permissions.size !== (compiled.permissions ?? []).length) report('duplicate', { source: 'compiled permissions' });
  for (const permission of permissions.values()) {
    const row = { action: permission.id, owner: permission.owner ?? declarations.get(operationKey(permission.operations?.[0] ?? {}))?.owner };
    const shared = permission.sharedWith;
    if (shared && (!isContractOwnerPath(permission.owner) || !Array.isArray(shared) || !shared.length
        || new Set(shared).size !== shared.length || shared.some(owner => !isContractOwnerPath(owner) || owner === permission.owner)
        || permission.defaultRoles?.length)) report('invalid_permission_reference', row);
    if (!['person', 'household', 'system'].includes(permission.scope)) report('invalid-scope', row);
    if (!authorities.includes(permission.authority)) report('invalid-authority', row);
    if (!Array.isArray(permission.defaultRoles) || permission.defaultRoles.some(role => !roles.includes(role))) report('invalid-role', row);
    if (!permission.effects?.length || permission.effects.some(effect => !effects.includes(effect))) report('invalid-effects', row);
    const used = new Set();
    const listed = new Set();
    for (const operation of permission.operations ?? []) {
      const id = operationKey(operation);
      const declaration = declarations.get(id);
      if (listed.has(id)) report('duplicate', { ...operation, ...row });
      listed.add(id);
      if (!declaration || ![declaration.action, ...declaration.additionalActions ?? []].includes(permission.id)) {
        report('orphan-permission', { ...operation, ...row });
        continue;
      }
      used.add(declaration.owner);
      if (shared) {
        const observation = observed.get(id);
        if (operation.owner !== declaration.owner || declaration.resolver !== registeredResolver
            || !matchesPermissionReference(declaration, { ...permission, resolver: declaration.resolver })
            || !matchesRegisteredDispatch(declaration, registered.get(id))
            || observation?.sourceOwner !== declaration.owner || !observation?.source?.startsWith(declaration.owner + '/')) {
          report('invalid_permission_reference', { ...declaration, source: observation?.source });
        }
      } else if (declaration.owner !== row.owner && (!browserPermissionReference(declaration, permission) || operation.owner !== declaration.owner)) {
        report('invalid_permission_reference', declaration);
      }
    }
    if (Array.isArray(shared)) {
      for (const owner of [permission.owner, ...shared]) {
        if (!used.has(owner)) report('unused_permission_reference', { owner, action: permission.id });
      }
    }
  }
  // The capture sets every feature up, so a declaration it never saw is either
  // for a route that is gone or for a feature the capture cannot turn on.
  for (const row of compiled.absent ?? []) report('uncaptured-declaration', row);
  for (const issue of compiled.issues ?? []) {
    const row = rows.find(row => row.operation === issue.operation && row.variant === (issue.variant ?? ''));
    report(issue.code === 'unobserved_operation' ? 'orphan-declaration' : issue.code,
      { ...row, ...issue, source: row?.source ?? (issue.owner ? `${issue.owner}/api.contract.yml` : null) }, false, issue.detail);
  }
  if (compiled.openApi) {
    for (const issue of validateApiDocument(compiled.openApi)) report(issue.code, { source: 'OpenAPI', operation: issue.location }, false, issue.detail);
  }
  for (const issue of inventory.issues ?? []) {
    // The inventory's exact legacy registrations may be relative aliases of
    // mounted paths. Keep those diagnostics visible with their original keys.
    report(issue.code, issue, ['unmapped', 'unmounted', 'opaque'].includes(issue.code), issue.count);
  }
  for (const [code, entries] of Object.entries(inventory.coverage ?? {})) {
    if (!Array.isArray(entries) || code === 'opaque') continue;
    for (const entry of entries) report(code, entry, code === 'pendingEnforcement');
  }
  for (const [owner, result] of Object.entries(tests)) {
    if (result.failed || result.pending || !result.passed) report('integration-tests', { owner, source: result.files.join(', ') }, false, result);
  }
  const review = checkReviewedBaseline({ permissions: compiled.permissions ?? [], actions: inventory.actions,
    baseline, previousBaseline, previousActions, syntheticRoles, counts });
  const { retiredGaps, roleDeltas, roleComparisonUnavailable } = review;
  if (roleComparisonUnavailable) {
    report('previous-role-comparison-unavailable', { source: 'previous actions' }, false, historicalRoleWarning);
  }
  for (const issue of review.issues) {
    if (issue.code === 'unreviewed-permission-change') {
      const permission = issue.detail.after;
      const owner = permission.owner ?? declarations.get(operationKey(permission.operations?.[0] ?? {}))?.owner;
      issue.declaredIn = owner && `${owner}/api.contract.yml`;
    }
    report(issue.code, issue, false, issue.detail);
  }
  const previousPermissions = new Map((previousBaseline?.permissions ?? []).map(p => [p.id, p]));
  const permissionDeltas = sort([...new Set([...previousPermissions.keys(), ...permissions.keys()])]).flatMap(id => {
    const old = previousPermissions.get(id), current = permissions.get(id);
    const before = old ? identity(old) : null, after = current ? identity(current) : null;
    if (JSON.stringify(before) === JSON.stringify(after)) return [];
    const reviewRequired = Boolean(after && (!before || ['scope', 'resourceType', 'effects', 'operations', 'sensitive', 'authority', 'owner', 'sharedWith', 'browserEntryOwners']
      .some(field => JSON.stringify(before[field]) !== JSON.stringify(after[field]))));
    return [{ id, before, after, reviewRequired }];
  });
  const before = pureReads(previousBaseline?.permissions ?? []), after = pureReads(compiled.permissions ?? []);
  const pureReadChanges = { added: after.filter(row => !before.some(old => JSON.stringify(old) === JSON.stringify(row))),
    removed: before.filter(row => !after.some(current => JSON.stringify(current) === JSON.stringify(row))) };
  const services = {};
  const ownerSummary = owner => services[owner ?? '(unattributed)'] ??= { mounted: 0, contracts: 0, unknowns: 0, authentication: {}, securitySchemes: [], serviceIds: [], scopes: {}, examples: 0, tests: tests[owner] ?? null };
  for (const row of rows) {
    const declared = declarations.get(operationKey(row));
    const summary = ownerSummary(permissions.get(declared?.action)?.sharedWith ? declared.owner : row.owner);
    summary.mounted++;
    if (!declared) { summary.unknowns++; continue; }
    if (!compiled.issues?.length) summary.contracts++;
    summary.authentication[declared.access] = (summary.authentication[declared.access] ?? 0) + 1;
    const permission = permissions.get(declared.action);
    if (permission && !summary.serviceIds.includes(permission.serviceId)) summary.serviceIds.push(permission.serviceId);
    const scope = permission?.scope;
    if (scope) summary.scopes[scope] = (summary.scopes[scope] ?? 0) + 1;
  }
  function dereference(item) {
    const seen = new Set();
    while (item?.$ref) {
      if (seen.has(item.$ref)) return null;
      seen.add(item.$ref);
      item = resolveApiReference(item.$ref, compiled.openApi);
    }
    return item;
  }
  const withoutExample = new Set();
  for (const path of Object.values(compiled.openApi?.paths ?? {})) {
    const operations = [...Object.entries(path).filter(([method]) => ['get', 'head', 'post', 'put', 'patch', 'delete', 'options', 'trace', 'query'].includes(method))
      .map(([, operation]) => operation), ...Object.values(path.additionalOperations ?? {})];
    for (const op of operations) {
      const operationId = op['x-dayside-iam']?.registeredOperationId ?? op.operationId;
      const declaration = [...declarations.values()].find(row => row.operationId === operationId);
      if (!declaration) continue;
      const summary = ownerSummary(declaration.owner);
      const items = [op.requestBody, ...Object.values(op.responses ?? {}), ...op.parameters ?? []].map(dereference);
      const content = items.flatMap(item => Object.values(item?.content ?? {}).map(dereference));
      for (const row of declarations.values()) {
        const id = operationKey(row);
        if (row.channel !== declaration.channel || row.surfaceId !== declaration.surfaceId || row.operation !== declaration.operation
            || row.access === 'refused' || withoutExample.has(id) || !lacksBodyExample(op.requestBody, row.selector, dereference)) continue;
        // An optional path is a second address of the same operation: name it once.
        withoutExample.add(id);
        report('missing-example', { ...row, source: observed.get(id)?.source });
      }
      summary.examples += [...content, ...items].reduce((n, item) => n + Object.keys(item?.examples ?? {}).length
        + Number(Boolean(item && Object.hasOwn(item, 'example'))), 0);
      summary.securitySchemes = sort(new Set([...summary.securitySchemes, ...op.security?.flatMap(requirement => Object.keys(requirement)) ?? []]));
    }
  }
  const reviewRequired = review.reviewRequired || permissionDeltas.some(row => row.reviewRequired);
  return { exitCode: issues.some(issue => issue.severity === 'error') ? 1 : 0, reviewRequired, roleComparisonUnavailable, roleDeltas, permissionDeltas, pureReadChanges, retiredGaps,
    services: Object.fromEntries(Object.entries(services).sort(([a], [b]) => a.localeCompare(b))), issues: sort(issues) };
}

/**
 * A JSON, form or text body that shows no example. An upload has nothing useful to show. Where the body
 * itself chooses the variant, only an example that chooses this one counts.
 */
export function lacksBodyExample(requestBody, selector, dereference) {
  const media = Object.entries(dereference(requestBody)?.content ?? {}).map(([type, value]) => [type, dereference(value) ?? {}]);
  const values = item => [...(Object.hasOwn(item, 'example') ? [item.example] : []),
    ...Object.values(item.examples ?? {}).map(example => dereference(example)?.value)];
  const shows = value => selector?.in !== 'body' || value?.[selector.name] === selector.value;
  return media.some(([type, value]) => !/^(audio|image|video|multipart)\/|octet-stream/.test(type) && dereference(value.schema)?.format !== 'binary')
    && !media.some(([, item]) => values(item).some(shows));
}

export function compileInventory(inventory) {
  const declaredOwners = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ':(glob)**/api.contract.yml'], { encoding: 'utf8' })
    .split('\n').filter(path => path && existsSync(path)).map(path => path.slice(0, -'/api.contract.yml'.length));
  const owners = sort(new Set([...installedContracts.owners, ...declaredOwners]));
  const manifests = loadContractManifests(owners);
  const catalog = new ActionCatalog(inventory.actions ?? []);
  for (const projection of inventory.projections ?? []) catalog.registerProjection(projection);
  for (const surface of inventory.registeredSurfaces ?? []) catalog.registerSurface(surface);
  return compileContracts({ catalog, manifests, rows: inventory.rows, resolvers: installedContracts.resolvers,
    httpAdapters: installedContracts.httpAdapters });
}

const registeredTests = {
  // The page of one note is declared by the frontend; the read it makes proves who may open it.
  'frontend': ['tests/isolated/composition/backendContract.household.test.mjs'],
  '__app_modules/household/homebot': ['tests/isolated/api/access/intakeDispatch.test.mjs'],
  '__app_modules/household/supervision': ['__app_modules/household/supervision/api.contract.installed.test.mjs'],
  '__app_modules/learning/school': ['__app_modules/learning/school/api.contract.installed.test.mjs'],
  '__backend': ['tests/isolated/composition/accessAdministrationContract.test.mjs', 'tests/isolated/composition/backendContract.director.test.mjs', 'tests/isolated/composition/backendContract.hardware.test.mjs', 'tests/isolated/composition/backendContract.household.test.mjs', 'tests/isolated/composition/backendContract.installation.test.mjs', 'tests/isolated/composition/backendContract.signIn.test.mjs', 'tests/isolated/composition/platformContract.test.mjs', '__backend/src/5_composition/access/workloadPolicies.test.mjs', 'tests/isolated/api/access/iamRollout3.test.mjs', 'tests/isolated/api/access/scopedDelivery.test.mjs'],
  'tools': ['tests/isolated/api/access/scopedCli.test.mjs', 'tests/isolated/api/access/lifeCli.test.mjs',
    '__app_modules/personal/life/cli/life.test.mjs', '__app_modules/personal/life/portable/interviewFiles.test.mjs'],
  '__capabilities/iam': ['tests/isolated/api/access/membershipChanges.test.mjs', 'tests/isolated/composition/iamCatalog.test.mjs', 'tests/isolated/composition/accessAdministrationContract.test.mjs',
    '__backend/src/5_composition/access/accessWarningMode.test.mjs', '__backend/src/5_composition/access/nativeWarningRules.test.mjs',
    '__backend/src/3_applications/auth/AccessWarnings.test.mjs', 'scripts/access/iam-health.test.mjs',
    '__backend/src/3_applications/auth/AccessTelemetry.test.mjs', 'tests/isolated/composition/iamAdministration.test.mjs'],
  '__capabilities/device-dispatch': ['tests/isolated/composition/zoomJoin.test.mjs', 'tests/isolated/composition/otpEnrollment.test.mjs', 'tests/isolated/composition/nfcContract.test.mjs', 'tests/isolated/composition/phoneNfcAdmin.test.mjs', 'tests/isolated/composition/phoneNfcTaps.test.mjs',
    '__backend/src/5_composition/access/deviceWarningGuards.test.mjs'],
};
function runIntegrationTests(operations) {
  const owners = sort(new Set(operations.map(row => row.owner)));
  const directory = mkdtempSync(join(tmpdir(), 'api-contract-tests-'));
  try {
    return Object.fromEntries(owners.map((owner, index) => {
      const local = `${owner}/api.contract.test.mjs`;
      const files = [...registeredTests[owner] ?? [], ...(existsSync(local) ? [local] : [])];
      const out = join(directory, `${index}.json`);
      if (!files.length) return [owner, { files, passed: 0, failed: 1 }];
      const run = spawnSync('npm', ['run', 'test:file', '--', ...files, '--reporter=json', `--outputFile=${out}`], { encoding: 'utf8', timeout: 180000 });
      const result = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {};
      const failed = Math.max(result.numFailedTests ?? 0, run.status === 0 ? 0 : 1);
      // Name what failed: "review the file" is no help when it passes on the author's machine.
      const failures = failed ? [
        ...(result.testResults ?? []).flatMap(file => [
          ...(file.assertionResults ?? []).filter(test => test.status === 'failed')
            .map(test => `${test.fullName ?? test.title}: ${String(test.failureMessages?.[0] ?? '').split('\n').slice(0, 6).join(' | ')}`),
          ...(file.status === 'failed' && file.message ? [`${file.name}: ${String(file.message).split('\n').slice(0, 6).join(' | ')}`] : []),
        ]),
        ...(run.error ? [`runner: ${run.error.message}`] : []),
        ...(run.signal ? [`runner: stopped by ${run.signal} (180 s limit)`] : []),
      ] : [];
      if (failed && !failures.length) failures.push(`runner exit ${run.status}: ${String(run.stderr ?? '').trim().split('\n').slice(-12).join(' | ')}`);
      const assertions = (result.testResults ?? []).flatMap(file =>
        (file.assertionResults ?? []).map(({ fullName, status, meta }) => ({
          file: relative(process.cwd(), file.name), fullName, status, verifiedSelectors: meta?.verifiedSelectors, outcomes: meta?.apiOutcomes,
        })));
      return [owner, { files, assertions, passed: result.numPassedTests ?? 0, failed, pending: (result.numPendingTests ?? 0) + (result.numTodoTests ?? 0), ...(failures.length ? { failures } : {}) }];
    }));
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

if (existsSync(process.argv[1] ?? '') && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  if (process.argv[2] === '--docs-evidence') {
    const directory = process.argv[3];
    if (!directory || process.argv.length !== 4) throw new Error('Expected one evidence directory');
    // The existing HTTP evidence producer imports compileInventory from
    // this module. Let it finish linking before loading the evidence gate.
    process.exitCode = 1;
    import('./docs/compliance.mjs').then(({ runCompliance }) => runCompliance(directory)).then(digest => {
      if (digest && process.env.GITHUB_OUTPUT) {
        writeFileSync(process.env.GITHUB_OUTPUT, 'digest=' + digest + '\n', { flag: 'a' });
      }
      process.exitCode = 0;
    }).catch(error => {
      writeFileSync(join(directory, 'api-docs-failure.json'), JSON.stringify({ revision: process.env.GITHUB_SHA, error: error.message }));
      console.error(error.message);
    });
  } else {
    runContracts();
  }
}

function runContracts() {
  let outputPath;
  try {
    const { values } = parseArgs({ options: { mode: { type: 'string', default: 'local' }, inventory: { type: 'string', default: '/tmp/api-inventory.json' }, out: { type: 'string' } } });
    outputPath = values.out;
    const inventory = JSON.parse(readFileSync(values.inventory, 'utf8'));
    if (values.mode === 'ci') inventoryRevision(inventory);
    if (!inventory.rows?.length || !Array.isArray(inventory.bindings) || !Array.isArray(inventory.actions)) throw new Error('Missing or empty installed API inventory');
    const baseline = readBaseline();
    const ref = process.env.API_CONTRACT_BASELINE_REF;
    let previous = { previousActions: null };
    if (ref && !/^0+$/.test(ref)) {
      if (!/^[a-f0-9]{40}$/.test(ref)) throw new Error('Invalid API contract baseline commit');
      previous = previousContractsAt(ref);
    }
    const compiled = compileInventory(inventory);
    const result = checkApiContracts({ inventory, compiled, baseline, ...previous, mode: values.mode, inventoryPath: values.inventory === '/tmp/api-inventory.json' ? null : values.inventory, tests: runIntegrationTests(compiled.operations ?? []) });
    if (values.out) writeFileSync(values.out, JSON.stringify({
      revision: values.mode === 'ci' ? inventoryRevision(inventory) : null,
      assembly: 'inventory union', ...result,
    }, null, 2) + '\n');
    for (const issue of result.issues) process.stderr.write(`${issue.severity} ${issue.code} ${issue.owner ?? '(unknown)'} ${issue.operation ?? ''} ${issue.variant}${issue.action ? ` [${issue.action}]` : ''} ${issue.location} — ${issue.remediation}\n${(issue.detail?.failures ?? []).map(line => `  failed: ${line}\n`).join('')}`);
    process.stdout.write(JSON.stringify({ exitCode: result.exitCode, reviewRequired: result.reviewRequired, roleComparisonUnavailable: result.roleComparisonUnavailable, pureReadChanges: result.pureReadChanges, roleDeltas: result.roleDeltas, permissionDeltas: result.permissionDeltas, services: result.services }, null, 2) + '\n');
    process.exitCode = result.exitCode;
  } catch (error) {
    if (outputPath) writeFileSync(outputPath, JSON.stringify({ exitCode: 1, issues: [{ code: 'checker-failed', detail: error.message }] }, null, 2) + '\n');
    process.stderr.write(`check-api-contracts: ${error.message}\n`);
    process.exitCode = 1;
  }
}
