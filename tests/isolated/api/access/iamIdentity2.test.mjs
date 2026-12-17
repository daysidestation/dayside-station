// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createMembershipRuntime } from '#composition/access/memberships.mjs';

describe('Register homes and import people', () => {
  let root, configService, dataService, runtime;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dayside-homes-'));
    configService = {
      getDataDir: () => root,
      getDefaultHouseholdId: () => 'a',
      getAllHouseholdIds: () => ['a', 'b'],
      getHouseholdUsers: id => [id + '-sam'],
      householdExists: id => ['a', 'b'].includes(id),
      getHouseholdPath: (path, id) => join(root, 'home-' + id, path),
    };
    dataService = new DataService({ configService });
    for (const id of ['a', 'b']) {
      dataService.user.write('profile', { username: 'sam', household_id: 'a' }, id + '-sam');
      dataService.user.write('auth/login', { password_hash: 'old' }, id + '-sam');
    }
    dataService.user.write('account/login', { password_hash: 'current' }, 'a-sam');
    runtime = () => createMembershipRuntime({ configService, dataService });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('holds ambiguous links without writes and persists separate homes after relinking', () => {
    const { importer } = runtime();
    const writes = vi.spyOn(dataService.system, 'writeAtomic');
    const preview = importer.previewHomes();
    expect(preview.conflicts).toHaveLength(1);
    expect(() => importer.commitHomes(preview.digest)).toThrow();
    expect(writes).not.toHaveBeenCalled();
    dataService.user.write('profile', { username: 'sam', household_id: 'b' }, 'b-sam');
    const next = importer.previewHomes();
    expect(() => importer.commitHomes(preview.digest)).toThrow();
    const imported = importer.commitHomes(next.digest);
    expect(imported.revision).toBe(1);
    expect(new Set(imported.personIds).size).toBe(2);
    const { directory, homeOf, accounts } = runtime();
    expect(['a-sam', 'b-sam', 'unknown'].map(homeOf)).toEqual(['a', 'b', null]);
    for (const id of ['a', 'b']) {
      const member = directory.forLogin(id, 'sam');
      expect(accounts.credentialFor(member.accountId).passwordDigest).toBe(id === 'a' ? 'current' : 'old');
    }
    expect(() => importer.commitHomes(next.digest)).toThrow();
  });

  it('verifies a completed v1 import before registering homes without reseeding accounts', () => {
    dataService.user.write('profile', { username: 'sam', household_id: 'b' }, 'b-sam');
    const { importer, registry, accounts } = runtime();
    const rows = importer.source.read({ v1: true }).map(({ householdId, people }) => ({ householdId, people }));
    const legacy = new importer.constructor({
      source: { read: () => rows }, staging: importer.staging, memberships: importer.memberships, accounts,
    });
    legacy.apply(legacy.preview().digest);
    const progress = importer.staging.read();
    importer.staging.write({ ...progress, digest: 'f'.repeat(64) });
    expect(() => importer.apply(importer.preview().digest)).toThrow('different identity import');
    expect(registry.homeOf('a-sam')).toBeNull();
    importer.staging.write(progress);
    const seed = vi.spyOn(accounts, 'replaceCredential');
    expect(importer.preview().changes).toEqual([]);
    importer.apply(importer.preview().digest);
    expect(registry.homeOf('b-sam')).toBe('b');
    expect(seed).not.toHaveBeenCalled();
  });

  it('rolls back a source change during publication and accepts a refreshed preview', () => {
    dataService.user.write('profile', { username: 'sam', household_id: 'b' }, 'b-sam');
    const { importer, registry, memberships, accounts } = runtime();
    const accountId = importer.source.read()[0].people[0].accountId;
    const existing = importer.source.read()[1].people[0].accountId;
    accounts.seedCredential(existing, 'preserved');
    const write = memberships.write.bind(memberships);
    vi.spyOn(memberships, 'write').mockImplementationOnce((...args) => {
      write(...args);
      dataService.user.write('account/login', { password_hash: 'updated' }, 'a-sam');
    });
    expect(() => registry.commitHomes(registry.previewHomes().digest)).toThrow();
    expect(memberships.read('a')).toBeNull();
    expect(memberships.read('b')).toBeNull();
    expect(accounts.credentialFor(accountId)).toBeNull();
    expect(accounts.credentialFor(existing).passwordDigest).toBe('preserved');
    expect(importer.staging.read()).toBeNull();
    expect(registry.homeOf('a-sam')).toBeNull();
    registry.commitHomes(registry.previewHomes().digest);
    expect(accounts.credentialFor(accountId).passwordDigest).toBe('updated');
  });

  it('excludes a second process after publication until registration completes', () => {
    dataService.user.write('profile', { username: 'sam', household_id: 'b' }, 'b-sam');
    const { importer, registry, accounts, directory } = runtime();
    const digest = registry.previewHomes().digest;
    const commit = importer.registry.commitHomes.bind(importer.registry);
    let competing;
    vi.spyOn(importer.registry, 'commitHomes').mockImplementationOnce(value => {
      competing = spawnSync(process.execPath, ['--input-type=module', '-e', `
        import { join } from 'node:path';
        import { DataService } from './__backend/src/1_adapters/persistence/files/DataService.mjs';
        import { createMembershipRuntime } from './__backend/src/5_composition/access/memberships.mjs';
        const configService = {
          getDataDir: () => process.argv[1],
          getDefaultHouseholdId: () => 'a',
          getAllHouseholdIds: () => ['a', 'b'],
          getHouseholdUsers: id => [id + '-sam'],
          getHouseholdPath: (path, id) => join(process.argv[1], 'home-' + id, path),
        };
        const dataService = new DataService({ configService });
        const { registry } = createMembershipRuntime({ configService, dataService });
        try { registry.commitHomes(process.argv[2]); }
        catch (error) {
          if (error.code !== 'identity_import_busy') throw error;
          process.exitCode = 42;
        }
      `, root, digest], { encoding: 'utf8', timeout: 10000 });
      return commit(value);
    });
    expect(registry.commitHomes(digest).revision).toBe(1);
    expect(competing.status, competing.stderr).toBe(42);
    expect(importer.staging.read().applied).toEqual(['a', 'b']);
    expect(accounts.credentialFor(directory.forLogin('a', 'sam').accountId).passwordDigest).toBe('current');
    expect(registry.homeOf('b-sam')).toBe('b');
  });

  it('checks the live snapshot at the registry boundary', () => {
    dataService.user.write('profile', { username: 'sam', household_id: 'b' }, 'b-sam');
    const { registry } = runtime();
    const preview = registry.previewHomes();
    dataService.user.write('account/login', { password_hash: 'changed' }, 'a-sam');
    expect(() => registry.commitHomes(preview.digest)).toThrow();
    expect(registry.homeOf('a-sam')).toBeNull();
  });

  it('rejects repeated primary rows, missing primary and duplicate people', () => {
    const { importer } = runtime();
    configService.getHouseholdUsers = () => ['a-sam'];
    for (const ids of [['a','a'], ['b'], ['a','b']]) {
      configService.getAllHouseholdIds = () => ids;
      const preview = importer.previewHomes();
      expect(preview.conflicts.length).toBeGreaterThan(0);
      expect(() => importer.commitHomes(preview.digest)).toThrow();
    }
  });
});
