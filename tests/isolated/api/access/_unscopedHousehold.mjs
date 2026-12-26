import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';

/**
 * An invented household on disk, as an installation without scoped sign-in keeps
 * it: profiles and logins, a switch record, and no member list or policy.
 */
export const profiles = {
  'adult-a': { household_id: 'home', birthyear: 1980, type: 'owner', roles: ['sysadmin'] },
  'adult-b': { household_id: 'home', birthyear: 1982, type: 'family_member', roles: ['parent', 'member'] },
  'child-c': { household_id: 'home', birthyear: new Date().getUTCFullYear() - 9, type: 'family_member' },
};
export const legacyRoles = { sysadmin: { apps: ['*'] }, parent: { apps: ['fitness'] }, member: { apps: ['fitness'] } };

const defaultProfiles = profiles;

export function unscopedHousehold(record = { enabled: true, warn: true }, profiles = defaultProfiles) {
  const root = mkdtempSync(join(tmpdir(), 'dayside-saved-policy-'));
  // As the running server keeps it: read at start, and told when a handover moves it.
  let head = 'adult-a';
  const configService = {
    noteHeadOfHousehold: (_id, next) => { head = next; }, reloadUserProfile() {},
    getDataDir: () => root, getHouseholdPath: path => join(root, 'household', path ?? ''),
    getAllHouseholdIds: () => ['home'], householdExists: id => id === 'home', getDefaultHouseholdId: () => 'home',
    getHouseholdUsers: () => Object.keys(profiles), getHeadOfHousehold: () => head,
    getHouseholdDevices: () => ({ devices: {} }), getHouseholdAuth: () => null, getAllUserProfiles: () => new Map(Object.entries(profiles)),
  };
  const dataService = new DataService({ configService });
  for (const [id, profile] of Object.entries(profiles)) {
    dataService.user.writeAtomic('profile', profile, id);
    if (!id.startsWith('child-')) dataService.user.writeAtomic('account/login', { password_hash: 'digest-' + id }, id);
  }
  dataService.household.writeAtomic('household', { household_id: 'home', head: 'adult-a', users: Object.keys(profiles) }, 'home');
  if (record) dataService.system.writeAtomic('auth/iam-rollout', record);
  const file = path => join(root, path);
  return {
    root, configService, dataService,
    switchFile: () => readFileSync(file('system/auth/iam-rollout.yml'), 'utf8'),
    policyFile: () => { try { return readFileSync(file('household/auth/access.yml'), 'utf8'); } catch { return null; } },
    rosterFile: () => { try { return readFileSync(file('household/auth/memberships.yml'), 'utf8'); } catch { return null; } },
    setSwitch: value => dataService.system.writeAtomic('auth/iam-rollout', value),
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}
