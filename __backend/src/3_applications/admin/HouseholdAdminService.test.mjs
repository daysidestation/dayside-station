/**
 * HouseholdAdminService — the admin writes behind /api/v1/admin/household.
 *
 * Driven over the REAL YamlAdminConfigStore on a temp data root, so every
 * assertion reads what actually landed on disk: household/household.yml,
 * users/<name>/profile.yml, users/<name>/account/login.yml and
 * household/hardware/devices.yml. Nothing is faked but the directory.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { ConfigService } from '#system/config/ConfigService.mjs';
import { ConfigDeviceConfiguration } from '#adapters/devices/ConfigDeviceConfiguration.mjs';
import { HouseholdAdminService } from './HouseholdAdminService.mjs';
import { AuthPublicContextService } from '#apps/auth/AuthPublicContextService.mjs';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlAdminConfigStore } from '#adapters/persistence/yaml/YamlAdminConfigStore.mjs';
import { ValidationError, NotFoundError, ConflictError } from '#apps/common/errors/SemanticErrors.mjs';

const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

let root;
let service;

const file = (rel) => path.join(root, rel);
const readYaml = (rel) => yaml.load(fs.readFileSync(file(rel), 'utf8'));
function writeYaml(rel, value) {
  fs.mkdirSync(path.dirname(file(rel)), { recursive: true });
  fs.writeFileSync(file(rel), yaml.dump(value));
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'household-admin-'));
  writeYaml('household/household.yml', {
    household_id: 'hh-test',
    name: 'Test Household',
    head: 'learner-a',
    users: ['learner-a', 'learner-b'],
    timezone: 'America/Los_Angeles',
  });
  writeYaml('users/learner-a/profile.yml', { version: '1.0', username: 'learner-a', display_name: 'Learner A', type: 'adult' });
  writeYaml('users/learner-a/account/login.yml', { password_hash: '$2b$10$abc', invited_at: '2026-01-02', invited_by: 'learner-b', last_login: '2026-11-28T09:00:00Z' });
  writeYaml('household/hardware/devices.yml', {
    daysideHost: 'http://dayside.test',
    devices: {
      'office-tv': { type: 'linux-pc', content_control: { topic: 'office' } },
      'garage-display': { type: 'linux-pc' },
    },
  });
  service = new HouseholdAdminService({ configStore: new YamlAdminConfigStore({ dataRoot: root }), logger: silentLogger });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('construction', () => {
  it('requires a config store', () => {
    expect(() => new HouseholdAdminService({})).toThrow(/configStore/);
  });
});

describe('household', () => {
  it('reads the household and every member profile, with a fallback for a missing one', () => {
    const { household, members } = service.getHousehold();
    expect(household.name).toBe('Test Household');
    expect(members).toEqual([
      { version: '1.0', username: 'learner-a', display_name: 'Learner A', type: 'adult' },
      { username: 'learner-b', display_name: 'learner-b' },
    ]);
  });

  it('never moves the head: the owner hands over on the Access page, and nothing else is saved with a refused change', () => {
    const before = fs.readFileSync(file('household/household.yml'), 'utf8');
    expect(() => service.updateHousehold({ name: 'Renamed', head: 'learner-b' })).toThrow(ConflictError);
    expect(fs.readFileSync(file('household/household.yml'), 'utf8')).toBe(before);
  });

  it('never makes or unmakes an owner or an administrator through a profile edit, and still saves the other roles', () => {
    writeYaml('users/learner-b/profile.yml', { username: 'learner-b', type: 'family_member', roles: ['member', 'admin'] });
    const before = fs.readFileSync(file('users/learner-b/profile.yml'), 'utf8');
    for (const body of [{ roles: ['member', 'admin', 'sysadmin'] }, { roles: ['member'] }, { roles: ['member', 'admin', 'household-admin'] }, { type: 'owner' }]) {
      expect(() => service.updateMember('learner-b', body)).toThrow(ConflictError);
      expect(fs.readFileSync(file('users/learner-b/profile.yml'), 'utf8')).toBe(before);
    }
    service.updateMember('learner-b', { roles: ['admin', 'parent'], display_name: 'B' });
    expect(readYaml('users/learner-b/profile.yml')).toMatchObject({ roles: ['admin', 'parent'], display_name: 'B', type: 'family_member' });
  });

  it('tells a member page the person’s place: the head is the owner, another parent with type owner is not', () => {
    writeYaml('users/learner-b/profile.yml', { username: 'learner-b', type: 'owner' });
    expect(service.getMember('learner-b').place).toBe('member');
    const head = readYaml('household/household.yml').head;
    writeYaml(`users/${head}/profile.yml`, { ...readYaml(`users/${head}/profile.yml`), type: 'owner' });
    expect(service.getMember(head).place).toBe('owner');
  });

  it('takes roles only as a list of plain names, and leaves the owner an adult of this household', () => {
    writeYaml('users/learner-b/profile.yml', { username: 'learner-b', roles: ['member'] });
    for (const roles of [['parent', ['sysadmin']], 'sysadmin', [{ toString: 'admin' }], [null]]) {
      expect(() => service.updateMember('learner-b', { roles })).toThrow(ValidationError);
    }
    expect(readYaml('users/learner-b/profile.yml')).toEqual({ username: 'learner-b', roles: ['member'] });
    const owner = fs.readFileSync(file('users/learner-a/profile.yml'), 'utf8');
    for (const body of [{ birthyear: 2020 }, { household_id: 'elsewhere' }]) expect(() => service.updateMember('learner-a', body)).toThrow(ConflictError);
    expect(fs.readFileSync(file('users/learner-a/profile.yml'), 'utf8')).toBe(owner);
    service.updateMember('learner-b', { birthyear: 2015 });
    expect(readYaml('users/learner-b/profile.yml').birthyear).toBe(2015);
  });

  it('updates only name and apps (and an unchanged head), and keeps every other household field', () => {
    service.updateHousehold({ name: 'Renamed', head: 'learner-a', apps: { fitness: true }, users: [], household_id: 'hijack' });
    const saved = readYaml('household/household.yml');
    expect(saved).toEqual({
      household_id: 'hh-test',
      name: 'Renamed',
      head: 'learner-a',
      apps: { fitness: true },
      users: ['learner-a', 'learner-b'],
      timezone: 'America/Los_Angeles',
    });
  });

  it('trims a new name, and refuses one that first-time setup would refuse without writing anything', () => {
    service.updateHousehold({ name: '  The Sample House ' });
    expect(readYaml('household/household.yml').name).toBe('The Sample House');
    service.updateHousehold({ name: 'x'.repeat(100) });
    const before = fs.readFileSync(file('household/household.yml'), 'utf8');
    for (const name of ['', '   ', null, 42, ['A name'], 'x'.repeat(101), 'two\nlines']) {
      expect(() => service.updateHousehold({ name, apps: { fitness: true } }), JSON.stringify(name)).toThrow(ValidationError);
    }
    expect(fs.readFileSync(file('household/household.yml'), 'utf8')).toBe(before);
  });

  it('shows the new name on the sign-in page at once, through its own reader', () => {
    const data = new DataService({ configService: { getDataDir: () => root, getHouseholdPath: rel => file(`household/${rel}`) } });
    const signIn = new AuthPublicContextService({
      defaultHouseholdId: () => 'hh-test', listUserProfiles: () => new Map(),
      readHousehold: () => data.household.read('household') || {},
    });
    expect(signIn.get().householdName).toBe('Test Household');
    service.updateHousehold({ name: 'Renamed' });
    expect(signIn.get().householdName).toBe('Renamed');
  });

  it('leaves fields it was not given untouched', () => {
    service.updateHousehold({ name: 'Only name' });
    expect(readYaml('household/household.yml')).toMatchObject({ name: 'Only name', head: 'learner-a' });
  });

  it('works on a data root with no household file yet', () => {
    fs.rmSync(file('household/household.yml'));
    expect(service.getHousehold()).toEqual({ household: {}, members: [] });
  });
});

describe('members', () => {
  it('creates a profile and adds the member to the household list', () => {
    const profile = service.createMember({ username: 'learner-c', display_name: 'Learner C', type: 'child', birthyear: 2018, group: 'kids' });
    expect(profile).toEqual({ version: '1.0', username: 'learner-c', household_id: 'hh-test', display_name: 'Learner C', type: 'child', birthyear: 2018, group: 'kids' });
    expect(readYaml('users/learner-c/profile.yml')).toEqual(profile);
    expect(readYaml('household/household.yml').users).toEqual(['learner-a', 'learner-b', 'learner-c']);
  });

  it('does not copy fields outside the profile vocabulary', () => {
    service.createMember({ username: 'learner-c', password_hash: 'x', role: 'admin' });
    expect(readYaml('users/learner-c/profile.yml')).toEqual({ version: '1.0', username: 'learner-c', household_id: 'hh-test' });
  });

  it.each([
    [{}, /required/],
    [{ username: 42 }, /required/],
    [{ username: '../../system/config/system' }, /alphanumeric/],
    [{ username: 'a/b' }, /alphanumeric/],
    [{ username: 'name with space' }, /alphanumeric/],
    [{ username: 'dot.name' }, /alphanumeric/],
  ])('refuses a bad username %j and writes nothing', (body, message) => {
    const before = fs.readFileSync(file('household/household.yml'), 'utf8');
    expect(() => service.createMember(body)).toThrow(ValidationError);
    expect(() => service.createMember(body)).toThrow(message);
    expect(fs.readFileSync(file('household/household.yml'), 'utf8')).toBe(before);
    expect(fs.existsSync(file('system'))).toBe(false);
  });

  it('refuses a member who already exists, without touching their profile', () => {
    const before = fs.readFileSync(file('users/learner-a/profile.yml'), 'utf8');
    expect(() => service.createMember({ username: 'learner-a', display_name: 'Other' })).toThrow(ConflictError);
    expect(fs.readFileSync(file('users/learner-a/profile.yml'), 'utf8')).toBe(before);
  });

  it('reads a member with an auth status derived from login data, never the hash itself', () => {
    const { member, authStatus } = service.getMember('learner-a');
    expect(member.display_name).toBe('Learner A');
    expect(authStatus).toEqual({ hasPassword: true, invitedAt: '2026-01-02', invitedBy: 'learner-b', lastLogin: '2026-11-28T09:00:00Z' });
    expect(JSON.stringify({ member, authStatus })).not.toContain('$2b$');
  });

  it('falls back to the legacy auth/login.yml when account/login.yml is absent', () => {
    writeYaml('users/learner-b/profile.yml', { username: 'learner-b' });
    writeYaml('users/learner-b/auth/login.yml', { password_hash: '$2b$10$old', last_login: '2026-01-01' });
    expect(service.getMember('learner-b').authStatus.hasPassword).toBe(true);
  });

  it('reports a member with no login file as having no password', () => {
    writeYaml('users/learner-b/profile.yml', { username: 'learner-b' });
    expect(service.getMember('learner-b').authStatus).toEqual({ hasPassword: false, invitedAt: null, invitedBy: null, lastLogin: null });
  });

  it('tells a non-member from a member whose profile is missing', () => {
    expect(() => service.getMember('stranger')).toThrow(/not found in household/);
    expect(() => service.getMember('learner-b')).toThrow(/Profile for "learner-b" not found/);
    expect(() => service.getMember('stranger')).toThrow(NotFoundError);
  });

  it('refuses a traversal-shaped username on every member route', () => {
    for (const call of [
      () => service.getMember('../learner-a'),
      () => service.updateMember('..', { display_name: 'x' }),
      () => service.deleteMember('learner-a/..'),
    ]) expect(call).toThrow(ValidationError);
  });

  it('never removes the head of the household', () => {
    expect(() => service.deleteMember('learner-a')).toThrow(ConflictError);
    expect(readYaml('household/household.yml').users).toEqual(['learner-a', 'learner-b']);
  });

  it('keeps a member listed when their sign-in could not be ended', () => {
    service = new HouseholdAdminService({
      configStore: new YamlAdminConfigStore({ dataRoot: root }), logger: silentLogger,
      endAccess: () => { throw new Error('unreadable'); },
    });
    expect(() => service.deleteMember('learner-b')).toThrow('unreadable');
    expect(readYaml('household/household.yml').users).toEqual(['learner-a', 'learner-b']);
  });

  it('updates a profile but never its username', () => {
    const updated = service.updateMember('learner-a', { display_name: 'A.', username: 'someone-else', email: 'a@example.test' });
    expect(updated).toMatchObject({ username: 'learner-a', display_name: 'A.', email: 'a@example.test', type: 'adult' });
    expect(readYaml('users/learner-a/profile.yml')).toEqual(updated);
    expect(fs.existsSync(file('users/someone-else'))).toBe(false);
  });

  it('refuses to update a non-member', () => {
    expect(() => service.updateMember('stranger', { display_name: 'x' })).toThrow(NotFoundError);
    expect(fs.existsSync(file('users/stranger'))).toBe(false);
  });

  it('removes a member from the household but keeps their profile on disk', () => {
    writeYaml('users/learner-b/profile.yml', { username: 'learner-b' });
    expect(service.deleteMember('learner-b')).toEqual({ username: 'learner-b' });
    expect(readYaml('household/household.yml').users).toEqual(['learner-a']);
    expect(fs.existsSync(file('users/learner-b/profile.yml'))).toBe(true);
    expect(() => service.deleteMember('learner-b')).toThrow(NotFoundError);
  });
});

describe('devices', () => {
  it('lists devices with their ids', () => {
    expect(service.listDevices()).toEqual([
      { id: 'office-tv', type: 'linux-pc', content_control: { topic: 'office' } },
      { id: 'garage-display', type: 'linux-pc' },
    ]);
  });

  it('adds a device and keeps the rest of devices.yml, including its top-level settings', () => {
    const created = service.createDevice({ id: 'portal', type: 'android-tablet', content_control: { provider: 'dayside-android' } });
    expect(created).toEqual({ id: 'portal', type: 'android-tablet', content_control: { provider: 'dayside-android' } });
    const saved = readYaml('household/hardware/devices.yml');
    expect(saved.daysideHost).toBe('http://dayside.test');
    expect(Object.keys(saved.devices)).toEqual(['office-tv', 'garage-display', 'portal']);
    // The id is the map key, not a field inside the device.
    expect(saved.devices.portal).toEqual({ type: 'android-tablet', content_control: { provider: 'dayside-android' } });
  });

  it.each([
    [{ type: 'x' }, /"id" is required/],
    [{ id: 'bad id', type: 'x' }, /alphanumeric/],
    [{ id: '../escape', type: 'x' }, /alphanumeric/],
    [{ id: 'ok' }, /"type" is required/],
    [{ id: 'ok', type: 7 }, /"type" is required/],
  ])('refuses a bad device %j', (body, message) => {
    expect(() => service.createDevice(body)).toThrow(message);
    expect(Object.keys(readYaml('household/hardware/devices.yml').devices)).toEqual(['office-tv', 'garage-display']);
  });

  it('refuses a duplicate device id', () => {
    expect(() => service.createDevice({ id: 'office-tv', type: 'other' })).toThrow(ConflictError);
    expect(readYaml('household/hardware/devices.yml').devices['office-tv'].type).toBe('linux-pc');
  });

  it('reads one device', () => {
    expect(service.getDevice('garage-display')).toEqual({ id: 'garage-display', type: 'linux-pc' });
    expect(() => service.getDevice('nope')).toThrow(NotFoundError);
    expect(() => service.getDevice('../x')).toThrow(ValidationError);
  });

  it('publishes only saved station overrides to the running fleet configuration', () => {
    const devices = readYaml('household/hardware/devices.yml');
    const configService = new ConfigService({ households: { default: { devices }, other: { devices: structuredClone(devices) } } });
    const live = new ConfigDeviceConfiguration({ configService });
    const editor = new HouseholdAdminService({ configStore: new YamlAdminConfigStore({ dataRoot: root, configService }), logger: silentLogger });
    const station = { diagnostics: true, audio: { ceiling: 0.55 } };
    editor.updateDevice('office-tv', { station, content_control: { topic: 'changed' } });
    expect(live.householdDevices().devices['office-tv']).toMatchObject({ station, content_control: { topic: 'office' } });
    expect(live.householdDevices('other').devices['office-tv'].station).toBeUndefined();
    editor.updateDevice('office-tv', { station: {} });
    expect(live.device('office-tv').station).toEqual({});
  });

  it('replaces and clears station overrides without touching grants, secrets or fleet policy', () => {
    const path = 'household/hardware/devices.yml';
    const document = readYaml(path);
    document.stationDefaults = { audio: { ceiling: 0.6 } };
    document.stationTypes = { screen: { diagnostics: true } };
    Object.assign(document.devices['office-tv'], { grants: ['existing'], token: 'fixture' });
    writeYaml(path, document);
    const station = { diagnostics: false, input: { types: [] }, audio: { level: 0 } };
    service.updateDevice('office-tv', { station });
    expect(service.getDevice('office-tv').station).toEqual(station);
    service.updateDevice('office-tv', { station: {} });
    document.devices['office-tv'].station = {};
    expect(readYaml(path)).toEqual(document);
  });

  it('updates a device but never its id, and keeps the file top-level settings', () => {
    const updated = service.updateDevice('office-tv', { id: 'renamed', location: 'office', type: 'linux-pc' });
    expect(updated).toEqual({ id: 'office-tv', type: 'linux-pc', content_control: { topic: 'office' }, location: 'office' });
    const saved = readYaml('household/hardware/devices.yml');
    expect(saved.devices['office-tv']).toEqual({ type: 'linux-pc', content_control: { topic: 'office' }, location: 'office' });
    expect(saved.devices.renamed).toBeUndefined();
    expect(saved.daysideHost).toBe('http://dayside.test');
  });

  it('deletes a device and keeps the file top-level settings', () => {
    expect(service.deleteDevice('garage-display')).toEqual({ id: 'garage-display' });
    const saved = readYaml('household/hardware/devices.yml');
    expect(Object.keys(saved.devices)).toEqual(['office-tv']);
    expect(saved.daysideHost).toBe('http://dayside.test');
    expect(() => service.deleteDevice('garage-display')).toThrow(NotFoundError);
  });

  it('creates devices.yml when the household has none yet', () => {
    fs.rmSync(file('household/hardware/devices.yml'));
    expect(service.listDevices()).toEqual([]);
    service.createDevice({ id: 'first', type: 'shield-tv' });
    expect(readYaml('household/hardware/devices.yml')).toEqual({ devices: { first: { type: 'shield-tv' } } });
  });

  it('treats a device declared with an empty body as existing', () => {
    // `office-tv:` with nothing under it is valid YAML and loads as null.
    fs.writeFileSync(file('household/hardware/devices.yml'), 'devices:\n  bare-device:\n');
    expect(service.getDevice('bare-device')).toEqual({ id: 'bare-device' });
    expect(() => service.createDevice({ id: 'bare-device', type: 'x' })).toThrow(ConflictError);
  });

  it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])(
    'does not mistake the inherited name %s for a registered device',
    (id) => {
      expect(() => service.getDevice(id)).toThrow(NotFoundError);
      expect(() => service.updateDevice(id, { type: 'x' })).toThrow(NotFoundError);
      expect(() => service.deleteDevice(id)).toThrow(NotFoundError);
      const created = service.createDevice({ id, type: 'linux-pc' });
      expect(created).toEqual({ id, type: 'linux-pc' });
      expect(Object.keys(readYaml('household/hardware/devices.yml').devices)).toContain(id);
      expect(service.getDevice(id)).toEqual({ id, type: 'linux-pc' });
    },
  );
});
