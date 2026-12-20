import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DataService } from '../persistence/files/DataService.mjs';
import { YamlAccessPolicyStore } from './YamlAccessPolicyStore.mjs';
import { validateRolePolicy, rolePermissions } from '../../../../__capabilities/iam/server/public.mjs';
import { createFoundationActionCatalog, foundationGrants } from '#apps/auth/ActionCatalog.mjs';

describe('YamlAccessPolicyStore', () => {
  it('separates absent, invalid and revision-conflicting household policy records', () => {
    const root = mkdtempSync(join(tmpdir(), 'dayside-policy-'));
    const configService = {
      getDataDir: () => root,
      getHouseholdPath: (path, id) => join(root, id, path),
    };
    const dataService = new DataService({ configService });
    const catalog = createFoundationActionCatalog();
    const makeStore = () => new YamlAccessPolicyStore({ dataService, catalog });
    try {
      const store = makeStore();
      expect(store.read('a')).toMatchObject({ revision: 0, grants: [] });
      const grants = foundationGrants();
      const applied = store.activate('a', 0, { grants });
      expect(applied.revision).toBe(1);
      expect(Object.isFrozen(applied.grants[0].grantee)).toBe(true);
      const restarted = makeStore();
      expect(restarted.read('a')).toEqual(applied);
      expect(restarted.read('b')).toMatchObject({ revision: 0, grants: [] });
      expect(() => restarted.activate('a', 0, { grants: [] })).toThrow(expect.objectContaining({ code: 'stale_revision' }));
      expect(() => restarted.activate('a', 1, { grants: [...grants, { ...grants[0] }] }))
        .toThrow(expect.objectContaining({ code: 'invalid_binding' }));
      expect(() => restarted.activate('a', 1, { grants: [{ ...grants[0], scope: 'system' }] }))
        .toThrow(expect.objectContaining({ code: 'invalid_binding' }));
      expect(restarted.read('a')).toEqual(applied);
      writeFileSync(dataService.household.resolvePath('auth/access', 'a'), 'revision: [');
      expect(() => restarted.read('a')).toThrow(expect.objectContaining({ code: 'store_unreadable' }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

it('reopens a v1 policy and persists immutable household role definitions without synthesizing grants', () => {
  const root = mkdtempSync(join(tmpdir(), 'dayside-role-policy-'));
  try {
    const dataService = new DataService({ configService: { getDataDir: () => root,
      getHouseholdPath: (path, id) => join(root, id, path) } });
    const catalog = createFoundationActionCatalog();
    catalog.registerAction({ id: 'nfc.tags.map', scope: 'household', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] });
    const permissions = [{ id: 'nfc.tags.map', scope: 'household', defaultRoles: ['admin', 'owner'],
      resourceType: 'device', serviceId: 'nfc', sensitive: false, effects: ['write'] }];
    catalog.permissions = () => permissions;
    const reopen = () => new YamlAccessPolicyStore({ dataService, catalog,
      validateRoles: (candidate, options) => validateRolePolicy(candidate, rolePermissions(catalog), options) });
    const original = { schema: 'household-access/v1', revision: 2, grants: foundationGrants(), bindings: [], groupProfiles: [] };
    dataService.household.writeAtomic('auth/access', original, 'home');
    const store = reopen();
    const first = store.read('home');
    expect(first.grants).toEqual(original.grants.map(row => expect.objectContaining(row)));
    expect(first).toMatchObject({ roles: [], assignments: [], groups: [] });
    expect(reopen().read('home').grants).toEqual(first.grants);

    const role = { id: 'teacher', name: 'Teacher', direct: ['nfc.tags.map'], parents: [] };
    const assignment = { id: 'staff-role', roleId: 'teacher', subject: { kind: 'group', id: 'staff' },
      resource: { type: 'device', id: 'A' } };
    const updated = store.activate('home', 2, { ...first, roles: [role], assignments: [assignment],
      groups: [{ id: 'staff', personIds: ['pat'] }] });
    expect(reopen().read('home')).toEqual(updated);
    expect(updated.grants).toEqual(first.grants);
    expect(Object.isFrozen(updated.roles[0].direct)).toBe(true);
    expect(Object.isFrozen(updated.assignments[0].resource)).toBe(true);
    expect(Object.isFrozen(updated.groups[0].personIds)).toBe(true);
    expect(() => store.activate('home', 3, { ...updated, roles: [] })).toThrow(expect.objectContaining({ code: 'invalid_binding' }));
    expect(() => store.activate('home', 3, { ...updated, groups: [] })).toThrow(expect.objectContaining({ code: 'invalid_binding' }));
    expect(() => store.activate('home', 3, { ...updated, roles: [{ ...role, direct: ['missing'] }] })).toThrow(expect.objectContaining({ code: 'invalid_binding' }));
    expect(() => store.activate(null, 0, { grants: [], roles: [role] })).toThrow(expect.objectContaining({ code: 'invalid_binding' }));
    expect(reopen().read('home')).toEqual(updated);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
