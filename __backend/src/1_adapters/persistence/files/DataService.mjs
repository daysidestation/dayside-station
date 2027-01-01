/**
 * DataService - Hierarchical Data Access API
 *
 * Provides a clean, path-first API for reading and writing data files
 * with optional scope identifiers (username, householdId).
 *
 * Usage:
 *   dataService.user.read('lifelog/nutrition', username?)
 *   dataService.user.write('lifelog/nutrition', data, username?)
 *   dataService.household.read('weather/current', hid?)
 *   dataService.household.write('weather/current', data, hid?)
 *   dataService.system.read('state/cron-runtime')
 *   dataService.system.write('state/cron-runtime', data)
 *
 * Paths:
 *   - user: {dataDir}/users/{username}/{relativePath}.yml
 *   - household: {dataDir}/household[-{hid}]/{relativePath}.yml
 *   - system: {dataDir}/system/{relativePath}.yml
 *   - content: {dataDir}/content/{relativePath}.yml
 *
 * Location: __backend/src/1_adapters/persistence/files/DataService.mjs
 */

import path from 'path';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import {
  AtomicWriteSyncError,
  fileExists,
  fileSignature,
  loadYamlFromPath,
  readYamlFromPathCached,
  saveYamlToPath,
  saveYamlToPathAtomic,
  strictYamlExists,
  getStats,
} from '#system/utils/FileIO.mjs';

/**
 * Read YAML file and parse contents. A stored false, 0 or empty text is returned
 * as it is. Null means missing, unreadable or a stored null: readStrictEntry tells them apart.
 * @param {string} absolutePath - Full path to YAML file
 * @returns {any|null}
 */
const readYamlFile = (absolutePath) => {
  try {
    if (!fileExists(absolutePath)) return null;
    return loadYamlFromPath(absolutePath) ?? null;
  } catch (err) {
    return null;
  }
};

/**
 * Write data to YAML file with directory creation
 * @param {string} absolutePath - Full path to YAML file
 * @param {object} data - Data to write
 * @returns {boolean}
 */
const writeYamlFile = (absolutePath, data) => {
  try {
    saveYamlToPath(absolutePath, data, { lineWidth: -1, quotingType: '"' });
    return true;
  } catch (err) {
    if (err.code === 'EACCES') {
      const stat = safeStatSync(absolutePath) || safeStatSync(path.dirname(absolutePath));
      console.error(
        `[DataService] EACCES writing ${absolutePath} — ` +
        `file owner uid=${stat?.uid ?? '?'}, ` +
        `running as uid=${process.getuid?.() ?? '?'}. ` +
        `Fix: chown node:node "${absolutePath}"`
      );
    }
    return false;
  }
};

const safeStatSync = (p) => getStats(p);

// Accounts, sessions and access rules are read at every request; parsing the
// sessions again each time held up the server (event-loop stall, 2026-12-30).
function readStrictYamlEntry(fullPath) {
  try {
    return { found: true, value: readYamlFromPathCached(fullPath) };
  } catch (error) {
    // Only probe a missing path. A dangling link still owns its exact name.
    if (error?.code === 'ENOENT' && !strictYamlExists(fullPath)) return { found: false, value: null };
    throw error;
  }
}

/**
 * Replace a document in one step.
 * @returns {'saved'|'saved-unflushed'|'failed'} `saved-unflushed`: the new document is in place and
 *   every reader sees it, but its folder could not be flushed, so a power cut could bring the old
 *   one back. `failed`: nothing was replaced.
 */
function writeAtomicYamlResult(fullPath, data) {
  try {
    saveYamlToPathAtomic(fullPath, data, { durable: true, preserveMode: true, lineWidth: -1, quotingType: '"' });
    return 'saved';
  } catch (error) {
    if (!(error instanceof AtomicWriteSyncError)) return 'failed';
    console.warn(`[DataService] ${path.basename(fullPath)} was replaced but its folder could not be flushed (${error.code ?? 'unknown'})`);
    return 'saved-unflushed';
  }
}

/** Whether the new document is in place. False means the old one is untouched. */
const writeAtomicYaml = (fullPath, data) => writeAtomicYamlResult(fullPath, data) !== 'failed';

/**
 * Append .yml extension if no extension is present
 * @param {string} filePath - Path that may or may not have extension
 * @returns {string} Path with extension
 */
const ensureExtension = (filePath) => {
  if (!path.extname(filePath)) {
    return `${filePath}.yml`;
  }
  return filePath;
};

/**
 * DataService - Hierarchical data access with path-first API
 */
export class DataService {
  #configService;

  /**
   * @param {object} options
   * @param {ConfigService} options.configService - ConfigService instance for path resolution
   */
  constructor(options = {}) {
    const { configService } = options;

    if (!configService) {
      throw new InfrastructureError(
        'DataService requires configService',
        { code: 'MISSING_CONFIG_SERVICE' }
      );
    }

    this.#configService = configService;

    // Build sub-objects for each scope
    this.user = this.#createUserScope();
    this.household = this.#createHouseholdScope();
    this.system = this.#createSystemScope();
    this.content = this.#createContentScope();
  }

  /**
   * Create the user-scoped data accessor
   * @returns {object} { read, write, resolvePath }
   */
  #createUserScope() {
    const self = this;

    return {
      /**
       * Resolve full path for user data file
       * @param {string} relativePath - Path relative to user directory
       * @param {string} [username] - Username (defaults to head of household)
       * @returns {string} Full absolute path
       */
      resolvePath(relativePath, username = null) {
        const user = username ?? self.#configService.getHeadOfHousehold();
        const dataDir = self.#configService.getDataDir();
        const fullPath = path.join(dataDir, 'users', user, relativePath);
        return ensureExtension(fullPath);
      },

      /**
       * Resolve a raw path within a user's data tree (no extension handling).
       * @param {string} [relativePath] - Path relative to user directory ('' → user root)
       * @param {string} [username] - Username (defaults to head of household)
       * @returns {string} Full absolute path
       */
      resolveDir(relativePath = '', username = null) {
        const user = username ?? self.#configService.getHeadOfHousehold();
        const dataDir = self.#configService.getDataDir();
        return path.join(dataDir, 'users', user, relativePath);
      },

      /**
       * Read user data file
       * @param {string} relativePath - Path relative to user directory (e.g., 'lifelog/nutrition')
       * @param {string} [username] - Username (defaults to head of household)
       * @returns {object|null} Parsed data or null
       */
      read(relativePath, username = null) {
        const fullPath = this.resolvePath(relativePath, username);
        return readYamlFile(fullPath);
      },

      /**
       * A cheap "has this file changed" key for a user data file, or null when it cannot be stat'ed.
       * @param {string} relativePath - Path relative to user directory
       * @param {string} [username] - Username (defaults to head of household)
       * @returns {string|null}
       */
      signature(relativePath, username = null) {
        return fileSignature(this.resolvePath(relativePath, username));
      },

      /**
       * Write user data file
       * @param {string} relativePath - Path relative to user directory
       * @param {object} data - Data to write
       * @param {string} [username] - Username (defaults to head of household)
       * @returns {boolean} Success status
       */
      write(relativePath, data, username = null) {
        const fullPath = this.resolvePath(relativePath, username);
        return writeYamlFile(fullPath, data);
      },

      /**
       * Read a user data file without hiding failures. The envelope distinguishes
       * a missing file from a present YAML document whose value is null.
       */
      readStrictEntry(relativePath, username = null) {
        return readStrictYamlEntry(this.resolvePath(relativePath, username));
      },

      /**
       * Read user data file without hiding failures: absent -> null; an
       * unreadable or unparseable file throws (unreadable is not absent).
       */
      readStrict(relativePath, username = null) {
        const entry = this.readStrictEntry(relativePath, username);
        return entry.found ? entry.value ?? null : null;
      },

      /** Atomic replacement preserving mode. False: the old document is intact. True: the new one is in place. */
      writeAtomic(relativePath, data, username = null) {
        return writeAtomicYaml(this.resolvePath(relativePath, username), data);
      },
      /** As writeAtomic, but says whether the replacement was also flushed: 'saved', 'saved-unflushed' or 'failed'. */
      writeAtomicResult(relativePath, data, username = null) {
        return writeAtomicYamlResult(this.resolvePath(relativePath, username), data);
      },
    };
  }

  /**
   * Create the household-scoped data accessor
   * @returns {object} { read, write, resolvePath }
   */
  #createHouseholdScope() {
    const self = this;

    return {
      /**
       * Resolve full path for household data file
       * Uses ConfigService.getHouseholdPath for proper folder name resolution
       * @param {string} relativePath - Path relative to household directory
       * @param {string} [householdId] - Household ID (defaults to default household)
       * @returns {string} Full absolute path
       */
      resolvePath(relativePath, householdId = null) {
        const fullPath = self.#configService.getHouseholdPath(relativePath, householdId);
        return ensureExtension(fullPath);
      },

      /**
       * Resolve a raw path within a household's data tree (no extension handling).
       * @param {string} [relativePath] - Path relative to household directory ('' → household root)
       * @param {string} [householdId] - Household ID (defaults to default household)
       * @returns {string} Full absolute path
       * @throws {ConfigurationError} If the household is not in config
       */
      resolveDir(relativePath = '', householdId = null) {
        return self.#configService.getHouseholdPath(relativePath || null, householdId);
      },

      /**
       * Read household data file
       * @param {string} relativePath - Path relative to household directory (e.g., 'common/weather')
       * @param {string} [householdId] - Household ID (defaults to default household)
       * @returns {object|null} Parsed data or null
       */
      read(relativePath, householdId = null) {
        const fullPath = this.resolvePath(relativePath, householdId);
        return readYamlFile(fullPath);
      },
      readStrictEntry(relativePath, householdId = null) {
        return readStrictYamlEntry(this.resolvePath(relativePath, householdId));
      },
      readStrict(relativePath, householdId = null) {
        return this.readStrictEntry(relativePath, householdId).value ?? null;
      },

      /**
       * Write household data file
       * @param {string} relativePath - Path relative to household directory
       * @param {object} data - Data to write
       * @param {string} [householdId] - Household ID (defaults to default household)
       * @returns {boolean} Success status
       */
      write(relativePath, data, householdId = null) {
        const fullPath = this.resolvePath(relativePath, householdId);
        return writeYamlFile(fullPath, data);
      },
      /** Confirmed atomic replacement preserving the existing mode for cross-owner publication. */
      writeAtomic(relativePath, data, householdId = null) {
        return writeAtomicYaml(this.resolvePath(relativePath, householdId), data);
      },
      /** As writeAtomic, but says whether the replacement was also flushed: 'saved', 'saved-unflushed' or 'failed'. */
      writeAtomicResult(relativePath, data, householdId = null) {
        return writeAtomicYamlResult(this.resolvePath(relativePath, householdId), data);
      },
    };
  }

  /**
   * Create the system-scoped data accessor
   * @returns {object} { read, write, resolvePath }
   */
  #createSystemScope() {
    const self = this;

    return {
      /**
       * Resolve full path for system data file
       * @param {string} relativePath - Path relative to system directory
       * @returns {string} Full absolute path
       */
      resolvePath(relativePath) {
        const dataDir = self.#configService.getDataDir();
        const fullPath = path.join(dataDir, 'system', relativePath);
        return ensureExtension(fullPath);
      },

      /**
       * Resolve a raw path within the system data tree (no extension handling).
       * @param {string} [relativePath] - Path relative to system directory ('' → system root)
       * @returns {string} Full absolute path
       */
      resolveDir(relativePath = '') {
        const dataDir = self.#configService.getDataDir();
        return path.join(dataDir, 'system', relativePath);
      },

      /**
       * Read system data file
       * @param {string} relativePath - Path relative to system directory (e.g., 'state/cron-runtime')
       * @returns {object|null} Parsed data or null
       */
      read(relativePath) {
        const fullPath = this.resolvePath(relativePath);
        return readYamlFile(fullPath);
      },
      readStrictEntry(relativePath) {
        return readStrictYamlEntry(this.resolvePath(relativePath));
      },
      readStrict(relativePath) {
        return this.readStrictEntry(relativePath).value ?? null;
      },

      /**
       * Write system data file
       * @param {string} relativePath - Path relative to system directory
       * @param {object} data - Data to write
       * @returns {boolean} Success status
       */
      write(relativePath, data) {
        const fullPath = this.resolvePath(relativePath);
        return writeYamlFile(fullPath, data);
      },
      writeAtomic(relativePath, data) {
        return writeAtomicYaml(this.resolvePath(relativePath), data);
      },
      /** As writeAtomic, but says whether the replacement was also flushed: 'saved', 'saved-unflushed' or 'failed'. */
      writeAtomicResult(relativePath, data) {
        return writeAtomicYamlResult(this.resolvePath(relativePath), data);
      },
    };
  }

  /**
   * Create the content-scoped data accessor.
   *
   * `content/` is a top-level tree, sibling to household/system/users — NOT
   * household-scoped. It holds authored/extracted material (e.g. komga TOC
   * cache) that is expensive or non-reproducible to regenerate, so it lives
   * beside household/ rather than in the disposable media/ tree.
   *
   * @returns {object} { read, write, resolvePath }
   */
  #createContentScope() {
    const self = this;

    return {
      /**
       * Resolve full path for a content data file
       * @param {string} relativePath - Path relative to the content directory
       * @returns {string} Full absolute path
       */
      resolvePath(relativePath) {
        const dataDir = self.#configService.getDataDir();
        const fullPath = path.join(dataDir, 'content', relativePath);
        return ensureExtension(fullPath);
      },

      /**
       * Resolve a raw path within the content data tree (no extension handling).
       * @param {string} [relativePath] - Path relative to the content directory ('' → content root)
       * @returns {string} Full absolute path
       */
      resolveDir(relativePath = '') {
        const dataDir = self.#configService.getDataDir();
        return path.join(dataDir, 'content', relativePath);
      },

      /**
       * Read content data file
       * @param {string} relativePath - Path relative to the content directory
       * @returns {object|null} Parsed data or null
       */
      read(relativePath) {
        const fullPath = this.resolvePath(relativePath);
        return readYamlFile(fullPath);
      },

      /**
       * Write content data file
       * @param {string} relativePath - Path relative to the content directory
       * @param {object} data - Data to write
       * @returns {boolean} Success status
       */
      write(relativePath, data) {
        const fullPath = this.resolvePath(relativePath);
        return writeYamlFile(fullPath, data);
      },
    };
  }
}

export default DataService;
