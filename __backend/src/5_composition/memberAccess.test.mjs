import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import yaml from 'js-yaml';
import { DataServiceAuthAccountRepository } from '#adapters/auth/DataServiceAuthAccountRepository.mjs';
import { DataServiceAuthSessionStore } from '#adapters/auth/DataServiceAuthSessionStore.mjs';
import { NodeAuthenticationPrimitives } from '#adapters/auth/NodeAuthenticationPrimitives.mjs';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlAdminConfigStore } from '#adapters/persistence/yaml/YamlAdminConfigStore.mjs';
import { HouseholdAdminService } from '#apps/admin/HouseholdAdminService.mjs';
import { AuthService } from '#apps/auth/AuthService.mjs';
import { createMemberAccess } from './memberAccess.mjs';

const logger = { info() {}, warn() {}, error() {}, debug() {} };
let root, auth, sessions, accounts, household;
const write = (path, value) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), yaml.dump(value)); };

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'member-access-'));
  const authentication = new NodeAuthenticationPrimitives();
  write('household/household.yml', { household_id: 'default', head: 'owner', users: ['owner', 'leaving', 'invited'] });
  for (const username of ['owner', 'leaving', 'invited']) write(`users/${username}/profile.yml`, { username, roles: ['sysadmin'], ...(username === 'owner' ? { type: 'owner' } : {}) });
  write('users/plain/profile.yml', { username: 'plain', roles: ['member'] });
  write('users/owner/account/login.yml', { password_hash: await authentication.hashSecret('owner password') });
  // An older station keeps this file in the previous place.
  write('users/leaving/auth/login.yml', { password_hash: await authentication.hashSecret('leaving password') });
  write('users/invited/account/login.yml', { invite_token: 'unused-invite', invited_by: 'owner' });

  const configService = {
    getDataDir: () => root, getUserDir: name => join(root, 'users', name), getDefaultHouseholdId: () => 'default', getHeadOfHousehold: () => 'owner',
    getAllUserProfiles: () => new Map(['owner', 'leaving', 'invited'].map(username => [username, { username, roles: ['sysadmin'] }])),
  };
  const dataService = new DataService({ configService });
  accounts = new DataServiceAuthAccountRepository({ dataService, configService });
  sessions = new DataServiceAuthSessionStore({ dataService, logger });
  auth = new AuthService({ accounts, authentication, logger });
  household = new HouseholdAdminService({
    configStore: new YamlAdminConfigStore({ dataRoot: root }), ...createMemberAccess({ accounts, sessions }), logger,
  });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('signs a removed person out everywhere and refuses their password, leaving everyone else alone', async () => {
  expect(await auth.login('leaving', 'leaving password')).toBeTruthy();
  const phone = sessions.create({ username: 'leaving' }), laptop = sessions.create({ username: 'leaving' });
  const other = sessions.create({ username: 'owner' });

  household.deleteMember('leaving');

  expect([phone, laptop, other].map(({ id }) => sessions.isActive(id))).toEqual([false, false, true]);
  expect(await auth.login('leaving', 'leaving password')).toBeNull();
  expect(await auth.login('owner', 'owner password')).toBeTruthy();
});

it('signs a person out when their roles change, so the old roles stop applying', async () => {
  const { id } = sessions.create({ username: 'leaving' });
  household.updateMember('leaving', { display_name: 'New name', roles: ['sysadmin'] });
  expect(sessions.isActive(id)).toBe(true);
  // A profile edit never makes or unmakes an administrator: that is the owner's, on the Access page.
  expect(() => household.updateMember('leaving', { roles: ['member'] })).toThrow(/Owner and Administrator/);
  expect(sessions.isActive(id)).toBe(true);
  household.updateMember('leaving', { roles: ['sysadmin', 'member'] });
  expect(sessions.isActive(id)).toBe(false);
  expect(await auth.login('leaving', 'leaving password')).toMatchObject({ roles: ['sysadmin', 'member'] });
});

it('retires an invitation the removed person never used', () => {
  expect(accounts.findInvite('unused-invite')).toBeTruthy();
  household.deleteMember('invited');
  expect(accounts.findInvite('unused-invite')).toBeFalsy();
});

it('lets only the owner invite the owner or an administrator, since an invite sets that account’s password', async () => {
  for (const [target, by] of [['owner', 'leaving'], ['leaving', 'leaving'], ['leaving', 'invited'], ['owner', 'plain'], ['owner', 'nobody']]) {
    await expect(auth.generateInvite(target, by)).rejects.toMatchObject({ code: 'owner_only' });
  }
  // Refused before anything was written: both still sign in with their own passwords.
  expect(await auth.login('owner', 'owner password')).toBeTruthy();
  expect(await auth.login('leaving', 'leaving password')).toBeTruthy();
  expect((await auth.generateInvite('plain', 'leaving')).token).toBeTruthy();
  expect((await auth.generateInvite('leaving', 'owner')).token).toBeTruthy();
});
