// __backend/src/1_adapters/persistence/yaml/YamlDismissedItemsStore.mjs
/**
 * YamlDismissedItemsStore
 *
 * YAML-backed persistence for dismissed feed item IDs.
 * Stores feedItemId → unix timestamp (seconds). Auto-prunes entries older than 30 days on load.
 *
 * Path: feed/dismissed (DataService appends .yml)
 * Scope: household-shared (not per-user) since there's a single scroll user.
 *
 * @module adapters/persistence/yaml
 */
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { IDismissedItemsStore } from "../../../../../__app_modules/media/feed/server/application/ports/IDismissedItemsStore.mjs";

const DISMISSED_PATH = 'feed/dismissed';
const MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 days

export class YamlDismissedItemsStore extends IDismissedItemsStore {
  #dataService;
  #logger;
  /** @type {Set<string>|null} Cached set, loaded once per session */
  #cache = null;

  constructor({ dataService, logger = console }) {
    super();
    this.#dataService = dataService;
    this.#logger = logger;
  }

  #readForUpdate() {
    const { found, value } = this.#dataService.household.readStrictEntry(DISMISSED_PATH);
    if (!found) return Object.create(null);
    if (!isRecord(value) || !Object.values(value).every(Number.isFinite)) {
      throw new Error('Invalid feed dismissal timestamps');
    }
    return Object.assign(Object.create(null), value);
  }

  #save(data) {
    if (!this.#dataService.household.writeAtomic(DISMISSED_PATH, data)) {
      throw new Error('Could not save feed dismissals');
    }
  }

  /**
   * Load dismissed item IDs, pruning expired entries.
   * Caches result in memory for the session.
   * @returns {Set<string>}
   */
  load() {
    if (this.#cache) return this.#cache;

    let raw;
    try { raw = this.#readForUpdate(); }
    catch {
      this.#logger.error?.('feed.dismissed.unreadable');
      return new Set();
    }
    const now = Math.floor(Date.now() / 1000);
    const pruned = Object.create(null);
    let prunedCount = 0;

    for (const [id, ts] of Object.entries(raw)) {
      if (now - ts <= MAX_AGE_SECONDS) {
        pruned[id] = ts;
      } else {
        prunedCount++;
      }
    }

    // Write back if we pruned anything
    if (prunedCount > 0) {
      this.#save(pruned);
      this.#logger.info?.('feed.dismissed.pruned', { prunedCount });
    }

    this.#cache = new Set(Object.keys(pruned));
    return this.#cache;
  }

  /**
   * Add item IDs to the dismissed set.
   * @param {string[]} feedItemIds
   * @returns {number} Count of IDs newly added (not already present)
   */
  add(feedItemIds) {
    if (!feedItemIds.length) return 0;

    const raw = this.#readForUpdate();
    const now = Math.floor(Date.now() / 1000);

    let added = 0;
    for (const id of feedItemIds) {
      if (!Object.prototype.hasOwnProperty.call(raw, id)) added++;
      raw[id] = now;
    }

    this.#save(raw);

    // Update cache if loaded
    if (this.#cache) {
      for (const id of feedItemIds) this.#cache.add(id);
    }

    this.#logger.debug?.('feed.dismissed.added', { count: feedItemIds.length, added });
    return added;
  }

  /**
   * Clear the in-memory cache (called on pool reset).
   */
  clearCache() {
    this.#cache = null;
  }
}

export default YamlDismissedItemsStore;
