/**
 * The starter config in __docs/configuration/starter/data must pass the same
 * loader and validator the server runs at boot (createConfigService), so a new
 * install that copies it as is gets past config validation.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadConfig } from '#backend/src/0_system/config/configLoader.mjs';
import { validateConfig } from '#backend/src/0_system/config/configValidator.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const starterDataDir = path.join(repoRoot, '__docs/configuration/starter/data');

describe('starter config', () => {
  beforeEach(() => {
    // The container entrypoint forces DAYSIDE_ENV=docker.
    vi.stubEnv('DAYSIDE_ENV', 'docker');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('passes boot validation with no errors', () => {
    const config = loadConfig(starterDataDir);

    let error = null;
    try {
      validateConfig(config, starterDataDir);
    } catch (err) {
      error = err;
    }

    expect(error?.errors ?? []).toEqual([]);
    expect(error).toBeNull();
  });

  it('loads one household whose head is a user with a sysadmin profile', () => {
    const config = loadConfig(starterDataDir);

    expect(config.system.defaultHouseholdId).toBe('default');
    expect(Object.keys(config.households)).toEqual(['default']);

    const household = config.households.default;
    expect(household.users).toContain(household.head);

    const profile = config.users[household.head];
    expect(profile).toBeDefined();
    expect(profile.username).toBe(household.head);
    expect(profile.household_id).toBe('default');
    expect(profile.roles).toContain('sysadmin');
  });
});
