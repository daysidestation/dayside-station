// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createMembershipRuntime } from '#composition/access/memberships.mjs';

// L18.5: a membership, its account credential and its person's storage are three
// files in three places. They have to resolve together, or not at all.
const PEOPLE = { a: ['parent-a', 'child-a'], b: ['parent-b'] };
const LOGINS = { 'parent-a': 'digest-a', 'parent-b': 'digest-b' };

function configFor(root) {
  return {
    getDataDir: () => root,
    getDefaultHouseholdId: () => 'a',
    getAllHouseholdIds: () => Object.keys(PEOPLE),
    getHouseholdUsers: id => PEOPLE[id],
    getHeadOfHousehold: id => PEOPLE[id][0],
    householdExists: id => id in PEOPLE,
    getHouseholdPath: (path, id) => join(root, 'home-' + id, path),
  };
}
const dataAt = root => new DataService({ configService: configFor(root) });
const runtimeAt = root => createMembershipRuntime({ configService: configFor(root), dataService: dataAt(root) });

describe('restoring and rolling back the legacy identity import (L18.5)', () => {
  let base, root;
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'identity-restore-'));
    root = join(base, 'data');
    const { user } = dataAt(root);
    for (const [householdId, ids] of Object.entries(PEOPLE)) {
      for (const id of ids) {
        const owner = id.startsWith('parent');
        user.write('profile', { username: id, household_id: householdId, birthyear: owner ? 1980 : 2020, ...(owner ? { type: 'owner' } : {}) }, id);
        user.write('notes/first', { text: `note of ${id}` }, id);
        if (LOGINS[id]) user.write('auth/login', { password_hash: LOGINS[id] }, id);
      }
    }
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  const register = at => {
    const { registry } = runtimeAt(at);
    return registry.commitHomes(registry.previewHomes().digest);
  };
  /** What each person's sign-in and storage answer, from the files under `at` alone. */
  const resolved = at => {
    const { directory, accounts, personData, homeOf } = runtimeAt(at);
    return Object.entries(PEOPLE).flatMap(([householdId, ids]) => ids.map(id => {
      const member = directory.member(householdId, id);
      if (!member) return [id, null];
      const { accountId, storageKey } = member;
      return [id, {
        home: homeOf(id), storageKey,
        login: directory.forLogin(householdId, id)?.personId ?? null,
        password: accountId ? accounts.credentialFor(accountId).passwordDigest : null,
        note: personData.forStorageKey(householdId, storageKey).read('notes/first').text,
      }];
    }));
  };
  const IMPORTED = [
    ['parent-a', { home: 'a', storageKey: 'parent-a', login: 'parent-a', password: 'digest-a', note: 'note of parent-a' }],
    ['child-a', { home: 'a', storageKey: 'child-a', login: null, password: null, note: 'note of child-a' }],
    ['parent-b', { home: 'b', storageKey: 'parent-b', login: 'parent-b', password: 'digest-b', note: 'note of parent-b' }],
  ];
  const NOBODY = IMPORTED.map(([id]) => [id, null]);
  const legacyLogins = at => Object.keys(LOGINS).map(id => runtimeAt(at).accounts.readLegacyIdentity(id).login.password_hash);
  /** Nothing of the import is on disk; the accounts it was made from are. */
  const expectNotImported = at => {
    const { importer, memberships, homeOf } = runtimeAt(at);
    expect(resolved(at)).toEqual(NOBODY);
    expect(legacyLogins(at)).toEqual(Object.values(LOGINS));
    expect(importer.staging.read()).toBeNull();
    for (const id of Object.keys(PEOPLE)) expect(memberships.read(id)).toBeNull();
    for (const row of importer.source.read().flatMap(home => home.people)) {
      if (row.accountId) expect(runtimeAt(at).accounts.credentialFor(row.accountId)).toBeNull();
      expect(homeOf(row.personId)).toBeNull();
    }
  };

  it('resolves membership, credential and storage together after an import, and from a restored copy of it', () => {
    register(root);
    expect(resolved(root)).toEqual(IMPORTED);
    const restored = join(base, 'restored');
    cpSync(root, restored, { recursive: true });
    renameSync(root, join(base, 'lost'));
    expect(resolved(restored)).toEqual(IMPORTED);
    expect(legacyLogins(restored)).toEqual(Object.values(LOGINS));
  });

  it('goes back to the copy from before the import, and imports again to the same references', () => {
    const before = join(base, 'before');
    cpSync(root, before, { recursive: true });
    register(root);
    const accountIds = at => Object.keys(PEOPLE).map(id => runtimeAt(at).memberships.read(id).members.map(member => member.accountId));
    const first = accountIds(root);
    expectNotImported(before);
    register(before);
    expect(resolved(before)).toEqual(IMPORTED);
    expect(accountIds(before)).toEqual(first);
  });

  it('takes everything back when the registration itself cannot be saved, and a retry completes', () => {
    const runtime = runtimeAt(root);
    const store = runtime.importer.registry.store;
    vi.spyOn(store, 'write').mockImplementationOnce(() => { throw new Error('Home registry write failed'); });
    expect(() => runtime.registry.commitHomes(runtime.registry.previewHomes().digest)).toThrow('Home registry write failed');
    expect(store.write).toHaveBeenCalledTimes(1);
    expectNotImported(root);
    register(root);
    expect(resolved(root)).toEqual(IMPORTED);
  });

  // The process dies, so nothing rolls back: what it had written stays on disk.
  it.each([
    ['after the credentials', 'importer.memberships', 'before', { credentials: true, rosters: [] }],
    ['between two rosters', 'importer.memberships', 'after', { credentials: true, rosters: ['a'] }],
    ['before the registration', 'importer.registry.store', 'before', { credentials: true, rosters: ['a', 'b'] }],
  ])('lets nobody in when the process dies %s, and the next run completes the import', (_name, target, when, left) => {
    const digest = runtimeAt(root).registry.previewHomes().digest;
    const died = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { join } from 'node:path';
      import { DataService } from './__backend/src/1_adapters/persistence/files/DataService.mjs';
      import { createMembershipRuntime } from './__backend/src/5_composition/access/memberships.mjs';
      const [root, digest, people, when] = process.argv.slice(1);
      const PEOPLE = JSON.parse(people);
      const configService = {
        getDataDir: () => root, getDefaultHouseholdId: () => 'a', getAllHouseholdIds: () => Object.keys(PEOPLE),
        getHouseholdUsers: id => PEOPLE[id], getHeadOfHousehold: id => PEOPLE[id][0], householdExists: id => id in PEOPLE,
        getHouseholdPath: (path, id) => join(root, 'home-' + id, path),
      };
      const { importer, registry } = createMembershipRuntime({ configService, dataService: new DataService({ configService }) });
      const target = ${target};
      const write = target.write.bind(target);
      target.write = (...args) => {
        if (when === 'after') write(...args);
        process.kill(process.pid, 'SIGKILL');
      };
      registry.commitHomes(digest);
    `, root, digest, JSON.stringify(PEOPLE), when], { encoding: 'utf8', timeout: 30000 });
    expect(died.signal, died.stderr).toBe('SIGKILL');

    const { importer, memberships, accounts, homeOf } = runtimeAt(root);
    const account = importer.source.read()[0].people[0].accountId;
    expect(Boolean(accounts.credentialFor(account))).toBe(left.credentials);
    expect(Object.keys(PEOPLE).filter(id => memberships.read(id))).toEqual(left.rosters);
    expect(homeOf('parent-a')).toBeNull();
    // No home is registered, so no roster opens a sign-in or a storage folder.
    expect(resolved(root)).toEqual(NOBODY);
    expect(legacyLogins(root)).toEqual(Object.values(LOGINS));

    expect(register(root).revision).toBe(1);
    expect(resolved(root)).toEqual(IMPORTED);
    expect(existsSync(dataAt(root).household.resolvePath(`auth/_backups/memberships-before-${importer.staging.read().digest}`, 'b'))).toBe(true);
  }, 60000);
});
