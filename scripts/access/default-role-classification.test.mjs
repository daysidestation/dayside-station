import { expect, it } from 'vitest';
import { futureRolePermissions, describeRoles } from '../../__capabilities/iam/server/domain/roleGrants.mjs';
import { readBaseline } from './contract-baseline.mjs';

const permissions = readBaseline().permissions;
const defaults = permissions.filter(p => p.defaultRoles?.length);

// These services hold money, health, children's records, cameras, whereabouts,
// approvals, credentials or paid outside calls. An administrator places their
// permissions in a role by name; a new one never arrives by default.
const namedOnly = ['ai', 'approvals', 'camera', 'device-trust', 'finance', 'health', 'household-identity',
  'location', 'nutrition', 'otp', 'share', 'speech', 'state-gates', 'supervision', 'tablet'];

it('keeps guarded services out of automatic administrator defaults', () => {
  expect(defaults.filter(p => namedOnly.includes(p.serviceId)).map(p => p.id)).toEqual([]);
});

it('gives defaults only to ordinary household permissions', () => {
  expect(defaults.filter(p => p.scope !== 'household' || p.sensitive).map(p => p.id)).toEqual([]);
});

it('makes a service row select its reviewed permissions, and a read selection exclude writes', () => {
  const row = futureRolePermissions({ path: ['x'], serviceId: 'gratitude', effects: '*' }, permissions).map(p => p.id);
  expect(row).toEqual(expect.arrayContaining(['gratitude.board.read', 'gratitude.board.write']));
  const reads = futureRolePermissions({ path: ['x'], serviceId: 'printer', effects: ['read'] }, permissions);
  expect(reads.map(p => p.id)).toEqual(['printer.read']);
});

it('passes a parent role\'s service selection to its child and names the path', () => {
  const policy = { roles: [
    { id: 'helper', name: 'Helper', direct: [], parents: [], selectors: [{ serviceId: 'printer', effects: ['read'], includeFuture: true }] },
    { id: 'teen', name: 'Teen', direct: [], parents: ['helper'], selectors: [] },
  ] };
  const teen = describeRoles(policy, permissions).find(role => role.id === 'teen');
  expect(teen.direct).toEqual([]);
  expect(teen.inherited).toEqual([{ action: 'printer.read', path: ['teen', 'helper'] }]);
});
