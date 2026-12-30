import { operationKey } from '#composition/access/operationInventory.mjs';
import { expect } from 'vitest';

export function registeredDocuments({ contracts, actions, manifests, policy, members, effectiveSubjects }) {
  const running = contracts.filter(row => row.channel === 'http');
  expect(running.length).toBeGreaterThan(0);
  expect(manifests.some(row => row.invalid)).toBe(false);
  const declarations = new Map(manifests.flatMap(({ owner, operations }) =>
    operations.map(row => [operationKey(row), { ...row, owner }])));
  const permissions = new Map(manifests.flatMap(row => row.permissions).map(row => [row.id, row]));
  const browser = new Set(actions.filter(row => row.callerKinds.includes('account') && row.surfaces.includes('browser')).map(row => row.id));
  // This fixture installs the starter grants for an owner and has no personal
  // exceptions at this point. Use the policy before the mandatory limit below.
  const owner = members.find(row => row.accountId === 'admin');
  expect(owner?.active && owner.personId === 'admin' && owner.roles.includes('owner')).toBe(true);
  const subject = effectiveSubjects.find(row => row.kind === 'person' && row.id === owner.personId);
  if (!subject) throw new Error('No effective access review for the trace owner');
  const { grants, assignments, installationLimits } = policy;
  if (assignments?.length || installationLimits?.length || grants.some(row =>
    row.effect !== 'allow' || row.grantee.kind !== 'role' || !['owner', 'admin', 'member'].includes(row.grantee.id)
    || !['household', 'self'].includes(row.scope) || row.resource)) {
    throw new Error('The trace requires starter role grants without exceptions or resource limits');
  }
  if (subject.actions.some(row => permissions.get(row.id)?.relationship === 'device-owner'
    && row.resources.some(target => target.type === 'device' && target.id))) {
    throw new Error('The trace requires an owner without a reviewed device target');
  }
  const held = new Set(grants.filter(row => row.grantee.kind === 'role' && row.grantee.id === 'owner'
    && row.effect === 'allow').map(row => row.action));
  const special = row => row?.scope === 'system' || row?.effects?.some(effect => ['impersonate', 'inject', 'clock', 'provision'].includes(effect));
  const eligible = running.filter(row => {
    const permission = permissions.get(row.action);
    // An incorrect registration must not hide a declared household action
    // from both sides of this comparison.
    if (permission && Boolean(special(row)) !== Boolean(special(permission))) {
      throw new Error('Explorer registration disagrees with the declared permission');
    }
    if (special(permission ?? row)) return false;
    if (row.access === 'public') return true;
    if (row.access !== 'protected' || !browser.has(row.action)) return false;
    // The empty fleet has no target grants. A starter household grant can
    // still describe a template to an account, pending device verification.
    if (permission?.relationship === 'device-owner' && permission.resourceType === 'device') {
      if (permission.scope !== 'household' || !permission.defaultRoles?.includes('owner')
          || !permission.callerKinds?.includes('account') || !permission.surfaces?.includes('browser')) return false;
    }
    return held.has(row.action);
  });
  return eligible.flatMap(row => {
    const declared = declarations.get(operationKey(row));
    expect(declared).toMatchObject({ operationId: row.operationId, access: row.access, action: row.action });
    expect(declared.owner).toBe(row.owner);
    const [method, address] = row.operation.split(' ');
    const path = address.replace(/\{\/[:*](\w+)\}$/, '/{$1}').replace(/\/\{?\*(\w+)\}?$/, '/{$1}').replace(/:(\w+)/g, '{$1}');
    const primary = [method, path, row.variant, row.operationId, null, row.access, row.action];
    if (declared.selector) primary.push([declared.selector.in, declared.selector.name, declared.selector.value]);
    const alias = declared.http.optionalPath;
    if (!alias) return [primary];
    const empty = path.replace(/\/\{\w+\}$/, '') || '/';
    return [primary, [method, empty, row.variant, alias.operationId, row.operationId, ...primary.slice(5)]];
  });
}

const standardMethods = new Set(['get', 'head', 'post', 'put', 'patch', 'delete', 'options', 'trace', 'query']);
const anyMethod = 'x-dayside-any-method';

export function listedDocuments(paths) {
  return Object.entries(paths).flatMap(([path, item]) => {
    const { additionalOperations = {}, ...fields } = item;
    const operations = Object.entries(fields).filter(([key]) =>
      !['summary', 'description', 'parameters', 'servers', '$ref'].includes(key));
    // The compiler reserves additionalOperations for unsupported methods.
    // None of those are eligible for publication in this catalog.
    if (Object.keys(additionalOperations).length) throw new Error('Explorer returned a nested operation');
    return operations.flatMap(([key, document]) => {
      if (!standardMethods.has(key) && key !== anyMethod) {
        throw new Error('Explorer returned an invalid path item key');
      }
      const method = key === anyMethod ? '*' : key.toUpperCase();
      const iam = document?.['x-dayside-iam'];
      if (!iam || !Object.keys(iam.variants).length) throw new Error('Explorer returned an operation without variants');
      return Object.entries(iam.variants).map(([variant, metadata]) => {
        const row = [method, path, variant, document.operationId, iam.registeredOperationId ?? null, metadata.access, metadata.action];
        const { selector } = metadata;
        if (variant && selector?.value !== variant) throw new Error('Missing or inconsistent Explorer selector');
        if (selector) row.push([selector.in, selector.name, selector.value]);
        return row;
      });
    });
  });
}

export function checkDocuments(expected, listed) {
  for (const rows of [expected, listed]) {
    const addresses = rows.map(row => JSON.stringify(row.slice(0, 3)));
    expect(new Set(addresses).size, 'duplicate Explorer selector').toBe(addresses.length);
  }
  const required = new Set(expected.map(row => JSON.stringify(row)));
  const actual = new Set(listed.map(row => JSON.stringify(row)));
  expect([...required].filter(row => !actual.has(row)), 'missing Explorer documents').toEqual([]);
  expect([...actual].filter(row => !required.has(row)), 'unexpected Explorer documents').toEqual([]);
}

export function checkHistoryExamples(paths) {
  const operation = paths['/api/v1/admin/access/history']?.get;
  if (!operation) return;
  const action = operation['x-dayside-iam'].variants[''].action;
  expect(action).toBe('access.policy.read');
  const examples = operation.responses[200].content['application/json'].examples;
  for (const { value } of Object.values(examples)) {
    for (const row of value.history) {
      if (row.kind !== 'published' && row.actions === undefined) continue;
      expect(Array.isArray(row.actions)).toBe(true);
      for (const id of row.actions) expect(id).toBe(action);
    }
  }
}
