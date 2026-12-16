import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlMembershipRepository } from '#adapters/auth/YamlMembershipRepository.mjs';
import { YamlLegacyIdentityImportStore } from '#adapters/auth/YamlLegacyIdentityImportStore.mjs';
import { makeTwoHouseholds } from '../../../../tests/_fixtures/access/twoHouseholds.mjs';
import { LegacyIdentityImport } from './LegacyIdentityImport.mjs';
import { MembershipDirectory } from './MembershipDirectory.mjs';

function setup(legacy) {
  const rosters = new Map();
  let pending = null;
  const memberships = {
    read: id => rosters.get(id) ?? null,
    write: (id, next) => rosters.set(id, next),
  };
  const staging = {
    read: () => pending,
    write: next => { pending = next; },
    backup: () => {},
    digest: input => createHash('sha256').update(JSON.stringify(input)).digest('hex'),
  };
  return {
    importer: new LegacyIdentityImport({ source: { read: () => legacy }, memberships, staging }),
    directory: new MembershipDirectory({ memberships }),
  };
}

describe('LegacyIdentityImport', () => {
  it('imports each household with distinct identities and stable legacy data references', () => {
    const { households, shared } = makeTwoHouseholds();
    const { directory, importer } = setup(households);
    const preview = importer.preview();
    expect(preview.conflicts).toEqual([]);
    expect(preview.readyForAdminCutover).toBe(false);
    expect(importer.apply(preview.digest).changes).toHaveLength(2);
    expect(directory.member('a', 'sam').storageKey).toBe('sam');
    expect(directory.member('a', 'sam').storageKey).not.toBe(directory.member('b', 'sam').storageKey);
    expect(directory.forAccount('a', shared.id).roles).toEqual(['owner']);
    expect(directory.forAccount('b', shared.id).roles).toEqual(['member']);
    expect(directory.forLogin('a', ' SAM ').accountId).toBe('sam-a');
    expect(directory.forLogin('b', 'SAM').accountId).toBe('sam-b');
    expect(directory.forLogin('other', 'sam')).toBeNull();
    expect(importer.apply(preview.digest).changes).toEqual([]);
  });

  it('reports conflicting legacy identity rather than opening one storage path in two households', () => {
    const { importer } = setup(['a', 'b'].map(householdId => ({
      householdId, people: [{ personId: 'sam', storageKey: 'sam', ageClass: 'unknown', roles: ['owner'] }],
    })));
    const preview = importer.preview();
    expect(preview.conflicts).toContainEqual(expect.objectContaining({ code: 'ambiguous_legacy_owner' }));
    expect(preview.readyForAdminCutover).toBe(false);
    expect(() => importer.apply(preview.digest)).toThrow();
  });

  it('resumes a YAML import after the roster write and refuses corrupt stored state', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'daylight-memberships-'));
    const configService = {
      getDataDir: () => dataDir,
      getDefaultHouseholdId: () => 'a',
      getHouseholdPath: (relativePath, householdId) => join(dataDir, 'household-' + householdId, relativePath),
    };
    const dataService = new DataService({ configService });
    const memberships = new YamlMembershipRepository({ dataService });
    const staging = new YamlLegacyIdentityImportStore({ dataService });
    const source = {
      read: () => [{ householdId: 'a', people: [{
        personId: 'owner', accountId: 'owner-a', alias: 'owner', ageClass: 'adult', roles: ['owner'],
      }] }],
    };
    try {
      const failed = new LegacyIdentityImport({
        memberships, source, staging: {
          read: () => staging.read(),
          write: progress => {
            if (progress.applied.length) throw new Error('interrupted');
            staging.write(progress);
          },
          backup: (...args) => staging.backup(...args),
          digest: document => staging.digest(document),
        },
      });
      const { digest } = failed.preview();
      expect(() => failed.apply(digest)).toThrow('interrupted');

      const importer = new LegacyIdentityImport({ source, memberships, staging });
      expect(importer.apply(digest).changes).toHaveLength(1);
      expect(importer.apply(digest).changes).toEqual([]);
      const directory = new MembershipDirectory({ memberships });
      expect(directory.forLogin('a', 'owner').roles).toEqual(['owner']);
      writeFileSync(dataService.household.resolvePath('auth/memberships', 'a'), 'members: [');
      expect(() => directory.member('a', 'owner')).toThrow(expect.objectContaining({ code: 'store_unreadable' }));
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
