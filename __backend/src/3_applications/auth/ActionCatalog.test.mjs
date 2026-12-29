import { describe, expect, it } from 'vitest';
import { createFoundationActionCatalog } from './ActionCatalog.mjs';

describe('ActionCatalog role permissions', () => {
  it('preserves the public permission source when no supplements are registered', () => {
    const catalog = createFoundationActionCatalog();
    const permissions = Object.freeze([{ id: 'finance.read' }]);
    catalog.permissions = () => permissions;

    expect(catalog.rolePermissions()).toEqual(permissions);
  });

  it('adds only missing Instruct permissions and keeps existing operation metadata', () => {
    const catalog = createFoundationActionCatalog();
    const today = { id: 'instruct.today.read', authority: 'admin', operations: [] };
    const people = { id: 'instruct.people.read', authority: 'admin', operations: [] };
    for (const permission of [today, people]) {
      catalog.registerAction({ id: permission.id, scope: 'household', authority: 'admin',
        callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] });
      catalog.registerRolePermission(permission);
    }
    expect(catalog.rolePermissions()).toEqual([today, people]);
    expect(catalog.permissions()).toEqual([]);

    const permissions = Object.freeze([{ id: 'finance.read' }, { ...today, operations: ['today'] }]);
    catalog.permissions = () => permissions;
    expect(catalog.rolePermissions()).toEqual([...permissions, people]);
  });
});
