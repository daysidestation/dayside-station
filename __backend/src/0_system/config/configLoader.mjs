/**
 * Config Loader
 * 
 * Reads YAML files from disk and assembles a unified config object.
 * Boot and explicit app reloads share the readers in configDocuments.mjs.
 */

import path from 'path';
import { deepMerge } from '../utils/deepMerge.mjs';
import { isRecord } from '../utils/canonicalJson.mjs';
import { readDocument, readCoreDocument, readOptionalDocument, readHouseholdApp } from './configDocuments.mjs';
import { listHouseholdDirs, parseHouseholdId, toFolderName } from '../utils/householdDirs.mjs';
import { listEntries, getStats } from '../utils/FileIO.mjs';
import { HOUSEHOLD_APP_CONFIGS, COLOCATED_ONLY_HOUSEHOLD_APPS } from '#shared/contracts/householdConfig.mjs';
import { playOnProblems } from './deviceScreens.mjs';

/**
 * Load all config from the data directory.
 * Returns a unified config object ready for validation.
 *
 * @param {string} dataDir - Path to data directory
 * @returns {object} Unified config object
 */
export function loadConfig(dataDir) {
  const configWarnings = [];
  const config = {
    configWarnings,
    system: loadSystemConfig(dataDir),
    // secrets, auth, systemAuth removed - now handled by SecretsHandler
    services: loadServices(dataDir, configWarnings),
    households: loadAllHouseholds(dataDir, configWarnings),
    users: loadAllUsers(dataDir),
    apps: loadAllApps(dataDir, configWarnings),
    adapters: loadAdapters(dataDir, configWarnings),
    systemBots: loadSystemBots(dataDir, configWarnings),
    identityMappings: {},
  };

  // Build identity mappings from user profiles
  config.identityMappings = buildIdentityMappings(config.users);

  return config;
}

// ─── System ──────────────────────────────────────────────────

function loadSystemConfig(dataDir) {
  const systemPath = path.join(dataDir, 'system', 'config', 'system.yml');
  const systemYml = readCoreDocument(systemPath) ?? {};

  // Load environment-specific overrides if DAYSIDE_ENV is set
  const envName = process.env.DAYSIDE_ENV;
  let localOverrides = {};
  if (envName) {
    const localPath = path.join(dataDir, 'system', 'config', `system-local.${envName}.yml`);
    localOverrides = readCoreDocument(localPath) ?? {};
  }

  // Merge base config with local overrides
  const merged = deepMerge(systemYml, localOverrides);

  // Derive base directory from dataDir (go up one level)
  const baseDir = path.dirname(dataDir);

  return {
    // Bootstrap paths (not from YML)
    dataDir,
    baseDir,
    configDir: path.join(dataDir, 'system', 'config'),
    // Environment
    env: envName ?? merged.env ?? 'default',
    // Core settings from YML
    defaultHouseholdId: merged.households?.default ?? 'default',
    timezone: merged.timezone ?? 'America/Los_Angeles',
    // Server settings
    server: merged.server ?? {},
    // Paths (media, watchState, img, etc.)
    paths: merged.paths ?? {},
    // Scheduler
    scheduler: merged.scheduler ?? {},
    // Pass through any other top-level keys
    ...Object.fromEntries(
      Object.entries(merged).filter(([k]) =>
        !['households', 'timezone', 'server', 'paths', 'scheduler', 'env'].includes(k)
      )
    ),
  };
}

// ─── Adapters ─────────────────────────────────────────────────

function loadAdapters(dataDir, configWarnings) {
  const adaptersPath = path.join(dataDir, 'system', 'config', 'adapters.yml');
  return readOptionalDocument(dataDir, adaptersPath, 'adapters', configWarnings, { mapping: true }) ?? {};
}

// ─── Services ─────────────────────────────────────────────────

function loadServices(dataDir, configWarnings) {
  const servicesPath = path.join(dataDir, 'system', 'config', 'services.yml');
  return readOptionalDocument(dataDir, servicesPath, 'services', configWarnings, { mapping: true }) ?? {};
}

// ─── Households ──────────────────────────────────────────────

function loadAllHouseholds(dataDir, configWarnings) {
  const households = {};

  // Load from flat structure (household/, household-*/)
  const flatDirs = listHouseholdDirs(dataDir);

  for (const dir of flatDirs) {
    const householdId = parseHouseholdId(dir);
    // Colocated first: household.yml at the household root (task-13). Legacy
    // config/household.yml is still read so an un-migrated household still
    // boots — drop this fallback once every household has been moved.
    const colocatedPath = path.join(dataDir, dir, 'household.yml');
    const legacyPath = path.join(dataDir, dir, 'config', 'household.yml');
    const config = readCoreDocument(colocatedPath) ?? readCoreDocument(legacyPath);
    if (config) {
      households[householdId] = {
        ...config,
        _folderName: dir, // Store for path resolution
        integrations: loadHouseholdIntegrations(dataDir, dir, configWarnings),
        devices: loadHouseholdDevices(dataDir, dir, configWarnings),
        apps: loadHouseholdApps(dataDir, dir, configWarnings),
      };
    }
  }

  return households;
}

// Household directory helpers now live in system utils so adapters can import
// them without pulling in the config singleton. Re-exported here for the many
// existing callers that expect them on configLoader.
export { listHouseholdDirs, parseHouseholdId, toFolderName };

/**
 * Build the app config union for one household.
 *
 * Precedence, lowest to highest:
 *   1. apps/<name>.yml or apps/<name>/config.yml   (legacy)
 *   2. the grouped path in HOUSEHOLD_APP_CONFIGS    (the registry)
 *
 * Phase E deleted the `config/` directory scan. That scan was the last thing
 * that could invent an app name the registry does not know — it turned any
 * stray `config/<name>.yml` into an app, which is exactly how retired names
 * kept reappearing in enumerations of "every app". The registry is now the
 * sole source of app names, guarded by
 * `__backend/tests/unit/system/config/registryCompleteness.test.mjs`, which
 * fails if a registered path is missing on disk or an unregistered colocated
 * `<subdir>/config.yml` appears.
 *
 * Non-app configs are never picked up here: household.yml and integrations.yml
 * sit at the household root, devices.yml under hardware/.
 */
function loadHouseholdApps(dataDir, folderName, configWarnings) {
  const householdDir = path.join(dataDir, folderName);
  const legacyFiles = legacyAppFiles(path.join(householdDir, 'apps'));
  for (const app of COLOCATED_ONLY_HOUSEHOLD_APPS) legacyFiles.delete(app);
  const apps = {};

  for (const [app, relPath] of Object.entries(HOUSEHOLD_APP_CONFIGS)) {
    const result = readHouseholdApp({ dataDir, folderName, app, base: path.join(householdDir, relPath) });
    if (!result) continue;
    // The registered path owns the setting even when it is damaged.
    legacyFiles.delete(app);
    if (result.warning) configWarnings.push(result.warning);
    if (result.value) apps[app] = result.value;
  }
  for (const [app, { file, fallback, appBase }] of legacyFiles) {
    const value = readOptionalDocument(dataDir, file, app, configWarnings, {
      appBase, fallback, mapping: Object.hasOwn(HOUSEHOLD_APP_CONFIGS, app),
    });
    if (value) apps[app] = value;
  }
  return apps;
}

/**
 * Load integrations for a household.
 * Colocated: integrations.yml at the household root, beside household.yml
 * (task-13). The legacy config/integrations.yml fallback was deleted in Phase E.
 */
function loadHouseholdIntegrations(dataDir, folderName, configWarnings) {
  const file = path.join(dataDir, folderName, 'integrations.yml');
  return readOptionalDocument(dataDir, file, 'integrations', configWarnings, { mapping: true }) ?? {};
}

/**
 * Load devices config for a household.
 * Colocated: hardware/devices.yml, beside the device state hardware/ already
 * holds (task-13). The legacy config/devices.yml fallback was deleted in Phase E.
 */
function loadHouseholdDevices(dataDir, folderName, configWarnings) {
  const file = path.join(dataDir, folderName, 'hardware', 'devices.yml');
  const document = readOptionalDocument(dataDir, file, 'devices', configWarnings, { mapping: true }) ?? {};
  for (const { key, remedy } of playOnProblems(document.devices)) {
    configWarnings.push({ app: 'devices', path: path.relative(dataDir, file), code: 'config.play_on.invalid', key, remedy });
  }
  return document;
}

// Select the highest-precedence file before reading. A broken override
// cannot reactivate an older policy and a retired file is never parsed.
function legacyAppFiles(appsDir) {
  const files = new Map();
  for (const [app, file] of listYamlFiles(appsDir)) files.set(app, { file });
  for (const app of listDirs(appsDir)) {
    const file = path.join(appsDir, app, 'config');
    files.set(app, { file, appBase: true, fallback: files.get(app)?.file });
  }
  return files;
}

// ─── Users ───────────────────────────────────────────────────

function loadAllUsers(dataDir) {
  const usersDir = path.join(dataDir, 'users');
  const users = {};

  for (const username of listDirs(usersDir)) {
    const profilePath = path.join(usersDir, username, 'profile.yml');
    const profile = readDocument(profilePath)?.value;
    if (isRecord(profile)) {
      users[username] = profile;
    }
  }

  return users;
}

// ─── Apps ────────────────────────────────────────────────────

/**
 * Load system-level app configs from system/config/.
 * Excludes infrastructure configs (system, adapters, services, etc.)
 * which are loaded by their own dedicated loaders.
 */
function loadAllApps(dataDir, configWarnings) {
  const INFRASTRUCTURE_CONFIGS = new Set([
    'system', 'adapters', 'services', 'bots', 'logging',
    'archive', 'dev', 'jobs', 'media', 'testdata', 'secrets', 'shadow',
    // Read by their own owners; auth holds the token-signing secret.
    'auth', 'domains',
  ]);

  const configDir = path.join(dataDir, 'system', 'config');

  // Also check legacy system/apps/ for backward compat
  const appsDir = path.join(dataDir, 'system', 'apps');

  const files = listYamlFiles(appsDir);
  files.delete('auth');
  files.delete('secrets');
  for (const [name, file] of listYamlFiles(configDir)) {
    if (INFRASTRUCTURE_CONFIGS.has(name) || name.startsWith('system-local.')) continue;
    files.set(name, file);
  }

  const apps = {};
  for (const [app, file] of files) {
    const value = readOptionalDocument(dataDir, file, app, configWarnings);
    if (value) apps[app] = value;
  }
  return apps;
}

// ─── System Bots ─────────────────────────────────────────────

/**
 * Load system-level bot configurations from system/config/bots.yml
 * @param {string} dataDir - Path to data directory
 * @returns {object} Bot configurations keyed by bot name
 */
function loadSystemBots(dataDir, configWarnings) {
  const botsPath = path.join(dataDir, 'system', 'config', 'bots.yml');
  return readOptionalDocument(dataDir, botsPath, 'bots', configWarnings, { mapping: true }) ?? {};
}

// ─── Identity Mappings ───────────────────────────────────────

function buildIdentityMappings(users) {
  const mappings = {};

  for (const [username, profile] of Object.entries(users)) {
    const identities = profile.identities ?? {};

    for (const [platform, data] of Object.entries(identities)) {
      // An identity value can be null (e.g. an empty `fingerprints:` key) or a
      // non-object (an array/string) — never assume it's a keyed object.
      if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
      const platformId = data.user_id ?? data.id;
      if (platformId) {
        mappings[platform] ??= {};
        mappings[platform][String(platformId)] = username;
      }
    }
  }

  return mappings;
}

// ─── File Helpers ────────────────────────────────────────────

function listDirs(dir) {
  return listEntries(dir).filter(name => {
    if (name.startsWith('.') || name.startsWith('_') || name === 'example') {
      return false;
    }
    return getStats(path.join(dir, name))?.isDirectory() === true;
  });
}

function listYamlFiles(dir) {
  const files = new Map();
  for (const entry of listEntries(dir)) {
    const { name, ext } = path.parse(entry);
    if (entry.startsWith('.') || (ext !== '.yml' && ext !== '.yaml')) continue;
    if (!files.has(name) || ext === '.yml') files.set(name, path.join(dir, entry));
  }
  return files;
}

export default loadConfig;

// Export loadSystemConfig for bootstrap (needed to determine secrets provider)
export { loadSystemConfig };
