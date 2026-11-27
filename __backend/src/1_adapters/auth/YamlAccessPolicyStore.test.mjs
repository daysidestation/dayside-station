import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DataService } from '../persistence/files/DataService.mjs';
import { YamlAccessPolicyStore } from './YamlAccessPolicyStore.mjs';
import { createFoundationActionCatalog, foundationGrants } from '#apps/auth/ActionCatalog.mjs';

describe('YamlAccessPolicyStore', () => {
  it('separates absent, invalid and revision-conflicting household policy records', () => {
    const root = mkdtempSync(join(tmpdir(), 'daylight-policy-'));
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
