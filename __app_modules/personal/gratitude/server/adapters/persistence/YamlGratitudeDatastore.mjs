/**
 * YamlGratitudeDatastore - YAML-based gratitude persistence
 *
 * Implements IGratitudeDatastore port for gratitude/hopes data storage.
 * Data stored at: household[-{hid}]/gratitude/
 *   - options.{category}.yml
 *   - selections.{category}.yml
 *   - discarded.{category}.yml
 *   - snapshots/{timestamp}_{id}.yml
 *
 * @module adapters/persistence/yaml
 */

import path from 'path';
import { moment, uuidv4 } from '#system/libraries/gratitudeRuntime.mjs';
import {
  ensureDir,
  dirExists,
  getLinkStatsIfPresent,
  keepUnreadableCopy,
  listYamlFiles,
  loadYamlSafe,
  readBinaryFromPath,
  saveYaml
} from '#system/utils/FileIO.mjs';
import { IGratitudeDatastore } from '../../application/ports/IGratitudeDatastore.mjs';
import { InfrastructureError, PersistenceError } from '#system/utils/errors/index.mjs';
import { GratitudeItem } from '../../domain/entities/GratitudeItem.mjs';
import { Selection } from '../../domain/entities/Selection.mjs';

const SNAPSHOT_STAMP = /^\d{8}_\d{6}_/;
const BEFORE_RESTORE = 'before-restore';
const SECTIONS = ['options', 'selections', 'discarded'];
const CATEGORIES = ['gratitude', 'hopes'];

function checkRows(key, rows) {
  if (!Array.isArray(rows)) throw new PersistenceError('read', `Gratitude ${key} must be a list`);
  const selections = key.startsWith('selections.');
  for (const row of rows) {
    if (!row?.id || (selections && !row.item?.id)) throw new PersistenceError('read', `Invalid gratitude ${key} entry`);
    if (selections && row.printed !== undefined && !Array.isArray(row.printed)) {
      throw new PersistenceError('read', 'Invalid gratitude print history');
    }
  }
}

export class YamlGratitudeDatastore extends IGratitudeDatastore {
  #dataService;
  #logger;
  // A discarded item can be recycled into options through the domain API.
  // Keep fields this version does not expose on the entity.
  #storedItems = new WeakMap();

  /**
   * @param {Object} config
   * @param {Object} config.dataService - DataService instance for YAML I/O
   * @param {Object} [config.logger] - Logger instance
   */
  constructor(config) {
    super();
    if (!config.dataService) {
      throw new InfrastructureError('YamlGratitudeDatastore requires dataService', {
        code: 'MISSING_DEPENDENCY',
        dependency: 'dataService'
      });
    }
    this.#dataService = config.dataService;
    this.#logger = config.logger || console;
  }

  // ===========================================================================
  // Private Helpers
  // ===========================================================================

  /**
   * Display reads tolerate a damaged or missing list.
   * @private
   */
  #readArray(householdId, key) {
    try {
      const rows = this.#readRows(householdId, key);
      if (!Array.isArray(rows)) throw new PersistenceError('read', 'Expected a list');
      const intact = rows.filter(row => {
        try { checkRows(key, [row]); return true; }
        catch (error) {
          if (!(error instanceof PersistenceError)) throw error;
          return false;
        }
      });
      if (intact.length !== rows.length) {
        this.#logger.warn?.('gratitude.list.invalid-rows', { key, skipped: rows.length - intact.length });
      }
      return intact;
    } catch (error) {
      if (!(error instanceof PersistenceError)) throw error;
      this.#logger.warn?.('gratitude.list.unreadable', { key });
      return [];
    }
  }

  #readRows(householdId, key) {
    let entry;
    try {
      entry = this.#dataService.household.readStrictEntry(`gratitude/${key}.yml`, householdId);
    } catch (error) {
      // The parser's error can contain excerpts of a private entry.
      throw new PersistenceError('read', `Gratitude ${key} is unreadable`, { reason: error.code ?? error.name });
    }
    if (entry.found === false) return [];
    return entry.value;
  }

  #readArrayForUpdate(householdId, key) {
    const rows = this.#readRows(householdId, key);
    checkRows(key, rows);
    return rows;
  }

  /**
   * Write array to household common path
   * @private
   */
  #writeArray(householdId, key, arr) {
    if (!Array.isArray(arr)) throw new PersistenceError('write', `Gratitude ${key} must be a list`);
    if (this.#dataService.household.write(`gratitude/${key}.yml`, arr, householdId) !== true) {
      throw new PersistenceError('write', `Could not save gratitude ${key}`);
    }
  }

  // ===========================================================================
  // Hydration / Dehydration (the datastore owns the storage format)
  // ===========================================================================

  /**
   * Storage -> Domain
   * @private
   * @param {Object} raw
   * @returns {GratitudeItem}
   */
  #hydrateItem(raw) {
    const item = new GratitudeItem({ id: raw.id, text: raw.text });
    this.#storedItems.set(item, raw);
    return item;
  }

  /**
   * Domain -> Storage (works for entities and pre-shaped plain objects)
   * @private
   * @param {GratitudeItem|Object} item
   * @returns {Object}
   */
  #dehydrateItem(item) {
    return { ...this.#storedItems.get(item), id: item.id, text: item.text };
  }

  /**
   * Storage -> Domain
   * @private
   * @param {Object} raw
   * @returns {Selection}
   */
  #hydrateSelection(raw) {
    return new Selection({
      id: raw.id,
      userId: raw.userId,
      item: { id: raw.item?.id, text: raw.item?.text },
      datetime: raw.datetime,
      printed: raw.printed
    });
  }

  /**
   * Domain -> Storage (the ONLY place the on-disk selection shape is defined)
   * @private
   * @param {Selection} selection
   * @returns {Object}
   */
  #dehydrateSelection(selection) {
    return {
      id: selection.id,
      userId: selection.userId,
      item: this.#dehydrateItem(selection.item),
      datetime: selection.datetime,
      printed: selection.printed
    };
  }

  /**
   * Get snapshot directory path
   * @private
   */
  #getSnapshotDir(householdId) {
    // resolvePath adds .yml extension, so we strip it for directory paths
    const resolvedPath = this.#dataService.household.resolvePath('gratitude/snapshots', householdId);
    return resolvedPath.replace(/\.yml$/, '');
  }

  /**
   * Ensure snapshot directory exists
   * @private
   */
  #ensureSnapshotDir(householdId) {
    const dir = this.#getSnapshotDir(householdId);
    if (dir) ensureDir(dir);
    return dir;
  }

  // ===========================================================================
  // Options (available items queue)
  // ===========================================================================

  /**
   * Get options for a category
   * @param {string} householdId
   * @param {string} category - 'gratitude' or 'hopes'
   * @param {{forUpdate?: boolean}} [options] - Require readable options before moving any items.
   * @returns {Promise<GratitudeItem[]>}
   */
  async getOptions(householdId, category, { forUpdate = false } = {}) {
    const key = `options.${category}`;
    const rows = forUpdate ? this.#readArrayForUpdate(householdId, key) : this.#readArray(householdId, key);
    return rows.map(r => this.#hydrateItem(r));
  }

  /**
   * Set items for a full storage key (e.g. 'options.gratitude', 'discarded.hopes')
   * @param {string} householdId
   * @param {string} key - Full storage key including the category suffix
   * @param {GratitudeItem[]} items
   * @returns {Promise<void>}
   */
  async setOptions(householdId, key, items) {
    const previous = this.#readArrayForUpdate(householdId, key);
    const byId = new Map(previous.map(row => [row.id, row]));
    this.#writeArray(householdId, key, items.map(item => ({ ...byId.get(item.id), ...this.#dehydrateItem(item) })));
  }

  /**
   * Add an option
   * @param {string} householdId
   * @param {string} category
   * @param {GratitudeItem} item
   * @returns {Promise<void>}
   */
  async addOption(householdId, category, item) {
    const options = this.#readArrayForUpdate(householdId, `options.${category}`);
    options.unshift(this.#dehydrateItem(item));
    this.#writeArray(householdId, `options.${category}`, options);
  }

  /**
   * Remove an option by ID
   * @param {string} householdId
   * @param {string} category
   * @param {string} optionId
   * @returns {Promise<boolean>}
   */
  async removeOption(householdId, category, optionId) {
    const options = this.#readArrayForUpdate(householdId, `options.${category}`);
    const newOptions = options.filter(o => o.id !== optionId);
    if (newOptions.length !== options.length) {
      this.#writeArray(householdId, `options.${category}`, newOptions);
      return true;
    }
    return false;
  }

  // ===========================================================================
  // Selections
  // ===========================================================================

  /**
   * Get selections for a category
   * @param {string} householdId
   * @param {string} category
   * @returns {Promise<Selection[]>}
   */
  async getSelections(householdId, category) {
    return this.#readArray(householdId, `selections.${category}`).map(r => this.#hydrateSelection(r));
  }

  /**
   * Add a selection
   * @param {string} householdId
   * @param {string} category
   * @param {Selection} selection
   * @returns {Promise<void>}
   */
  async addSelection(householdId, category, selection) {
    const selections = this.#readArrayForUpdate(householdId, `selections.${category}`);
    selections.unshift(this.#dehydrateSelection(selection));
    this.#writeArray(householdId, `selections.${category}`, selections);
  }

  /** No await between read/check/write: atomic in the single authoritative backend. */
  async addSelectionIfAbsent(householdId, category, selection) {
    const key = `selections.${category}`;
    const selections = this.#readArrayForUpdate(householdId, key);
    const existing = selections.find(row => row.id === selection.id);
    if (existing) {
      if (existing.userId !== selection.userId || existing.item?.id !== selection.item.id || existing.item?.text !== selection.item.text || existing.datetime !== selection.datetime) throw new Error('Gratitude publication identity conflict');
      return { selection: this.#hydrateSelection(existing), inserted: false };
    }
    selections.unshift(this.#dehydrateSelection(selection));
    if (this.#dataService.household.writeAtomic?.(`gratitude/${key}.yml`, selections, householdId) !== true) throw new Error('Gratitude publication persistence failed');
    return { selection, inserted: true };
  }

  /**
   * Remove a selection by ID
   * @param {string} householdId
   * @param {string} category
   * @param {string} selectionId
   * @returns {Promise<Selection|null>}
   */
  async removeSelection(householdId, category, selectionId) {
    const selections = this.#readArrayForUpdate(householdId, `selections.${category}`);
    const index = selections.findIndex(s => s.id === selectionId);
    if (index === -1) return null;

    // Ensure we can return the selection before deleting its only copy.
    const removed = this.#hydrateSelection(selections[index]);
    selections.splice(index, 1);
    this.#writeArray(householdId, `selections.${category}`, selections);
    return removed;
  }

  /**
   * Mark selections as printed
   * @param {string} householdId
   * @param {string} category
   * @param {string[]} selectionIds
   * @param {string} timestamp
   * @returns {Promise<void>}
   */
  async markAsPrinted(householdId, category, selectionIds, timestamp) {
    const selections = this.#readArrayForUpdate(householdId, `selections.${category}`);
    let modified = false;

    for (const selection of selections) {
      if (selectionIds.includes(selection.id)) {
        if (selection.printed === undefined) selection.printed = [];
        if (!Array.isArray(selection.printed)) throw new PersistenceError('read', 'Invalid gratitude print history');
        selection.printed.push(timestamp);
        modified = true;
      }
    }

    if (modified) {
      this.#writeArray(householdId, `selections.${category}`, selections);
    }
  }

  // ===========================================================================
  // Discarded
  // ===========================================================================

  /**
   * Get discarded items for a category
   * @param {string} householdId
   * @param {string} category
   * @returns {Promise<GratitudeItem[]>}
   */
  async getDiscarded(householdId, category) {
    return this.#readArray(householdId, `discarded.${category}`).map(r => this.#hydrateItem(r));
  }

  /**
   * Add to discarded
   * @param {string} householdId
   * @param {string} category
   * @param {GratitudeItem} item
   * @returns {Promise<void>}
   */
  async addDiscarded(householdId, category, item) {
    const discarded = this.#readArrayForUpdate(householdId, `discarded.${category}`);
    // Avoid duplicates
    if (!discarded.some(d => d.id === item.id)) {
      discarded.unshift(this.#dehydrateItem(item));
      this.#writeArray(householdId, `discarded.${category}`, discarded);
    }
  }

  // ===========================================================================
  // Snapshots
  // ===========================================================================

  // Capture stored rows before any display filtering, shuffling or recycling.
  async captureSnapshot(householdId, metadata) {
    const snapshot = { ...metadata };
    for (const section of SECTIONS) {
      snapshot[section] = {};
      for (const category of CATEGORIES) {
        snapshot[section][category] = this.#readArrayForUpdate(householdId, `${section}.${category}`);
      }
    }
    return this.#saveSnapshot(householdId, snapshot);
  }

  /**
   * Save a snapshot
   * @param {string} householdId
   * @param {Object} snapshot
   * @returns {Promise<string>} Filename
   */
  async saveSnapshot(householdId, snapshot) {
    return this.#saveSnapshot(householdId, snapshot);
  }

  #saveSnapshot(householdId, snapshot) {
    const snapshotDir = this.#ensureSnapshotDir(householdId);
    if (!snapshotDir) {
      throw new InfrastructureError('Failed to resolve snapshot directory', {
        code: 'PERSISTENCE_ERROR'
      });
    }

    const stamp = moment().format('YYYYMMDD_HHmmss');
    const baseName = `${stamp}_${snapshot.id}`;
    const basePath = path.join(snapshotDir, baseName);

    saveYaml(basePath, snapshot);
    return baseName;
  }

  /**
   * List snapshots
   * @param {string} householdId
   * @returns {Promise<Array>}
   */
  async listSnapshots(householdId) {
    const snapshotDir = this.#getSnapshotDir(householdId);
    if (!snapshotDir || !dirExists(snapshotDir)) {
      return [];
    }

    const baseNames = listYamlFiles(snapshotDir);

    const snapshots = baseNames.map(baseName => {
      try {
        const data = loadYamlSafe(path.join(snapshotDir, baseName)) || {};
        return {
          file: baseName,
          id: data.id || baseName.split('_').slice(1).join('_'),
          createdAt: data.createdAt || null,
          name: baseName
        };
      } catch {
        return {
          file: baseName,
          id: null,
          createdAt: null,
          name: baseName
        };
      }
    });

    // Sort newest first by filename timestamp
    return snapshots.sort((a, b) => (a.name < b.name ? 1 : -1));
  }

  /**
   * Load a snapshot
   * @param {string} householdId
   * @param {string} [snapshotId] - If not provided, loads latest
   * @returns {Promise<Object|null>}
   */
  async loadSnapshot(householdId, snapshotId) {
    const snapshotDir = this.#getSnapshotDir(householdId);
    if (!snapshotDir || !dirExists(snapshotDir)) {
      return null;
    }

    const baseNames = listYamlFiles(snapshotDir);
    if (baseNames.length === 0) return null;

    // A named snapshot is that one (by file name or id) or nothing. Without a
    // name, the latest one somebody saved: not a copy a restore set aside.
    const baseName = snapshotId
      ? baseNames.find(b => b === snapshotId || b.replace(SNAPSHOT_STAMP, '') === snapshotId)
      : baseNames.filter(b => !b.replace(SNAPSHOT_STAMP, '').startsWith(BEFORE_RESTORE)).sort().reverse()[0];
    if (!baseName) return null;

    try {
      const snapshot = loadYamlSafe(path.join(snapshotDir, baseName));
      if (snapshot) {
        snapshot.file = baseName;
      }
      return snapshot || null;
    } catch {
      return null;
    }
  }

  /**
   * Restore from a snapshot
   * @param {string} householdId
   * @param {Object} snapshot
   * @returns {Promise<void>}
   */
  async restoreSnapshot(householdId, snapshot) {
    // Validate the entire restore and keep the board it replaces before
    // changing any list. Older snapshots may contain only some sections.
    const changes = [];
    const before = {
      id: `${BEFORE_RESTORE}-${uuidv4()}`,
      createdAt: moment().toISOString(),
    };
    for (const section of SECTIONS) {
      const incoming = snapshot[section];
      if (incoming !== undefined && Object.prototype.toString.call(incoming) !== '[object Object]') {
        throw new PersistenceError('read', `Invalid snapshot ${section}`);
      }
      for (const category of CATEGORIES) {
        const key = `${section}.${category}`;
        if (incoming?.[category] === undefined) continue;
        const rows = incoming[category];
        checkRows(key, rows);
        changes.push({ section, category, key, rows });
      }
    }
    if (!changes.length) throw new PersistenceError('read', 'No board lists in snapshot');
    // Only the requested lists can change. Keep readable lists in the undo
    // snapshot and damaged documents verbatim, never as empty undo lists.
    let readable = false;
    for (const { section, category, key } of changes) {
      try {
        const previous = this.#readArrayForUpdate(householdId, key);
        (before[section] ??= {})[category] = previous;
        readable = true;
      } catch (error) {
        if (!(error instanceof PersistenceError)) throw error;
        if (error.context.reason && error.context.reason !== 'YAMLException') throw error;
        this.#keepDamagedList(householdId, key);
      }
    }
    if (readable) this.#saveSnapshot(householdId, before);
    for (const { key, rows } of changes) this.#writeArray(householdId, key, rows);

    this.#logger.info?.('gratitude.snapshot.restored', {
      householdId,
      snapshotId: snapshot.id
    });
  }

  #keepDamagedList(householdId, key) {
    const file = this.#dataService.household.resolvePath(`gratitude/${key}.yml`, householdId);
    try {
      if (!getLinkStatsIfPresent(file)?.isFile()) throw new Error('Expected a regular file');
      const copy = keepUnreadableCopy(file);
      if (!copy || !getLinkStatsIfPresent(copy)?.isFile() ||
          !readBinaryFromPath(copy).equals(readBinaryFromPath(file))) throw new Error('Unverified copy');
    } catch {
      throw new PersistenceError('read', `Could not preserve damaged gratitude ${key}`);
    }
    this.#logger.warn?.('gratitude.snapshot.kept-damaged-list', { key });
  }
}

export default YamlGratitudeDatastore;
