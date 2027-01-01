/**
 * YamlSelectionTrackingStore
 *
 * YAML-backed persistence for feed item selection tracking.
 * Stores per-item count and last-selected timestamp.
 *
 * Path: current/feed/_selection_tracking (DataService appends .yml)
 *
 * @module adapters/persistence/yaml
 */
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { ISelectionTrackingStore } from "../../../../../__app_modules/media/feed/server/application/ports/ISelectionTrackingStore.mjs";

const TRACKING_PATH = 'current/feed/_selection_tracking';

export class YamlSelectionTrackingStore extends ISelectionTrackingStore {
  #dataService;
  #logger;

  constructor({ dataService, logger = console }) {
    super();
    this.#dataService = dataService;
    this.#logger = logger;
  }

  async getAll(username) {
    const raw = this.#dataService.user.read(TRACKING_PATH, username) || {};
    const map = new Map();
    for (const [id, record] of Object.entries(raw)) {
      if (isRecord(record)) map.set(id, { count: record.count || 0, last: record.last || null });
    }
    return map;
  }

  async incrementBatch(feedItemIds, username) {
    if (!feedItemIds.length) return;
    const { found, value } = this.#dataService.user.readStrictEntry(TRACKING_PATH, username);
    const valid = row => isRecord(row) && (row.count === undefined || (Number.isSafeInteger(row.count) && row.count >= 0));
    if (found && (!isRecord(value) || !Object.values(value).every(valid))) {
      throw new Error('Invalid feed selection counts');
    }
    const raw = Object.assign(Object.create(null), found ? value : {});
    const now = new Date().toISOString();

    for (const id of feedItemIds) {
      raw[id] = { ...raw[id], count: (raw[id]?.count ?? 0) + 1, last: now };
    }

    if (!this.#dataService.user.writeAtomic(TRACKING_PATH, raw, username)) {
      throw new Error('Could not save feed selection counts');
    }
    this.#logger.debug?.('selection.tracking.incremented', { count: feedItemIds.length, username });
  }
}

export default YamlSelectionTrackingStore;
