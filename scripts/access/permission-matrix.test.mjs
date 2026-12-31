import { expect, it } from 'vitest';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { matchingAction } from '#composition/access/contractCatalog.mjs';
import { builtInParentPermissions, builtInRolePermissions, isDelegableRolePermission,
  patternPermissions } from '../../__capabilities/iam/server/domain/roleGrants.mjs';
import { adminPrerequisites, readContractManifests } from '#composition/access/accessModelSources.mjs';
import { matrixDeltas, permissionMatrix } from './permission-matrix.mjs';

const permission = { id: 'demo.read', serviceId: 'demo', scope: 'household', resourceType: 'record',
  sensitive: true, effects: ['read'], defaultRoles: [], callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };
const entry = { operationId: 'demo.show', channel: 'http', operation: 'GET /api/v1/demo', access: 'protected',
  action: permission.id, variant: 'short', surfaceId: 'http.demo' };
const fixture = (permissions, operations) => [{ owner: '__backend', permissions, operations }];

it('reconciles every declared permission and protected variant with role selection and proof', () => {
  const manifests = readContractManifests();
  const report = permissionMatrix(manifests);
  expect(report.issues).toEqual([]);
  const catalog = createFoundationActionCatalog();
  const declared = manifests.flatMap(m => m.permissions);
  const resolved = declared.map(p => ({ ...p, ...matchingAction(catalog, p) }));
  const protectedRows = manifests.flatMap(m => m.operations).filter(row => row.access === 'protected');
  const variantId = row => [row.operationId, row.variant].filter(Boolean).join('~');
  const permissionIds = rows => rows.map(p => p.id).sort();
  const inherited = new Set(declared.filter(p => !p.proof && catalog.action(p.id)?.proof).map(p => p.id));
  const wildcard = patternPermissions('*', resolved);
  expect(report.counts).toMatchObject({ permissions: declared.length, protected: protectedRows.length,
    emptyDefaults: declared.filter(p => !p.defaultRoles.length).length,
    inheritedProof: inherited.size, inheritedPrimaryProof: protectedRows.filter(r => inherited.has(r.action)).length,
    sensitiveWildcard: wildcard.filter(p => p.sensitive).length });
  expect(permissionIds(report.permissions)).toEqual(permissionIds(declared));
  expect(permissionIds(report.operations)).toEqual(protectedRows.map(variantId).sort());
  const expected = { direct: resolved.filter(isDelegableRolePermission), wildcard,
    ordinary: patternPermissions({ pattern: '*', ordinary: true }, resolved) };
  for (const role of ['owner', 'admin', 'member']) {
    expected[role] = builtInRolePermissions(role, resolved);
    expected['inherit-' + role] = builtInParentPermissions(role, resolved);
  }
  for (const effect of ['read', 'write']) expected[effect] = patternPermissions({ pattern: '*', effects: [effect] }, resolved);
  for (const [key, rows] of Object.entries(expected)) {
    expect(report.counts[key]).toBe(rows.length);
    expect(permissionIds(report.permissions.filter(p => p.selected[key]))).toEqual(permissionIds(rows));
  }
  const ids = new Set(report.permissions.map(p => p.id));
  for (const p of report.permissions) {
    expect(Boolean(p.defaultLimit)).toBe(!p.defaultRoles.length);
    expect(Object.keys(p.excluded).sort()).toEqual(Object.keys(p.selected).filter(key => !p.selected[key]).sort());
    expect(Object.values(p.excluded).every(Boolean)).toBe(true);
  }
  expect(report.operations.every(op => ids.has(op.primary) && op.secondary.every(s => ids.has(s.id)))).toBe(true);
  expect(report.permissions.find(p => p.id === 'admin.enter')).toMatchObject({
    proof: ['session'], provenance: { proof: 'catalog' }, selected: { admin: true, wildcard: false },
  });
  const alsoNeeds = adminPrerequisites();
  expect(permissionIds(report.operations.filter(op => op.secondary.some(s => s.id === 'admin.enter'))))
    .toEqual(protectedRows.filter(row => row.action !== 'admin.enter'
      && (alsoNeeds(row).includes('admin.enter') || row.additionalActions?.includes('admin.enter'))).map(variantId).sort());
});

it('keeps primary selection independent of a conditional or mandatory secondary permission', () => {
  const extra = { ...permission, id: 'demo.other', authority: 'owner' };
  const report = permissionMatrix(fixture([permission, extra], [entry, { ...entry, variant: 'long',
    additionalActions: [extra.id], additionalActionConditions: { [extra.id]: 'tag_lookup' } }]));
  expect(report.issues).toEqual([]);
  expect(report.operations).toMatchObject([{ id: 'demo.show~short', secondary: [] }, { id: 'demo.show~long',
    primary: permission.id, secondary: [{ id: extra.id, condition: 'tag_lookup' }] }]);
  expect(report.permissions.map(p => p.selected.read)).toEqual([true, false]);
});

it('includes later sensitive reads in wide patterns only and rejects mixed effects from both filters', () => {
  const before = permissionMatrix(fixture([permission], [entry]));
  const next = { ...permission, id: 'demo.new', authority: 'admin' };
  const mixed = { ...permission, id: 'demo.mixed', effects: ['read', 'write'] };
  const after = permissionMatrix(fixture([permission, next, mixed], [entry, ...[next, mixed].map(p => ({
    ...entry, variant: p.id, action: p.id,
  }))]));
  expect(after.issues).toEqual([]);
  expect(after.permissions[1].selected).toMatchObject({ read: true, ordinary: false, direct: false, 'inherit-admin': false });
  expect(after.permissions[2].selected).toMatchObject({ read: false, write: false, wildcard: true });
  expect(matrixDeltas(before, after).map(d => d.id)).toEqual(['demo.new', 'demo.mixed', 'demo.show~demo.new', 'demo.show~demo.mixed']);
});

it('flags broken joins, conflicts and unused definitions by owner without inferring a selection', () => {
  const conflict = { ...permission, id: 'admin.enter', proof: ['device'] };
  const report = permissionMatrix(fixture([permission, conflict], [{ ...entry, action: 'bad', additionalActions: ['missing'] }]));
  expect(report.issues.map(i => i.code)).toEqual(['conflicting-or-invalid-constraints', 'unknown_action',
    'unknown_additional_action', 'unused-permission']);
  expect(report.issues.every(i => i.owner === '__backend')).toBe(true);
  expect(report.permissions.map(p => p.id)).toEqual([permission.id]);
  expect(() => matrixDeltas(report, report)).toThrow('Incomplete');
});

it('reports every variant that references a conflicting primary, secondary or Admin permission', () => {
  const conflict = { ...permission, id: 'admin.enter', proof: ['device'] };
  const report = permissionMatrix(fixture([permission, conflict], [
    { ...entry, action: conflict.id },
    { ...entry, variant: 'long', additionalActions: [conflict.id] },
    { ...entry, variant: 'admin', operation: 'GET /api/v1/admin/demo' },
  ]));
  expect(report.issues).toMatchObject([
    { code: 'conflicting-or-invalid-constraints', id: conflict.id },
    { code: 'unknown_action', id: 'demo.show~short', permission: conflict.id },
    { code: 'unknown_additional_action', id: 'demo.show~long', permission: conflict.id },
    { code: 'missing-entry', id: 'demo.show~admin', permission: conflict.id },
  ]);
});
