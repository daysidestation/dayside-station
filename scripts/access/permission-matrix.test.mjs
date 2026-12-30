import { expect, it } from 'vitest';
import { readContractManifests } from '#composition/access/accessModelSources.mjs';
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
  expect(report.counts).toMatchObject({ permissions: 520, protected: 3240, emptyDefaults: 446,
    inheritedProof: 1, inheritedPrimaryProof: 102, owner: 310, admin: 308, member: 1,
    wildcard: 272, read: 104, write: 14, ordinary: 70, sensitiveWildcard: 185 });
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
  expect(report.operations.filter(op => op.primary === 'admin.enter')).toHaveLength(102);
  expect(report.operations.filter(op => op.secondary.some(s => s.id === 'admin.enter'))).toHaveLength(347);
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
