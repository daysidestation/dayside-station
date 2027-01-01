/**
 * YamlFoodCatalogDatastore - YAML persistence for food catalog.
 *
 * Storage: data/users/{username}/lifelog/nutrition/food_catalog.yml
 * Format: Array of FoodCatalogEntry objects.
 */

import { IFoodCatalogDatastore } from "../../../application/health/ports/IFoodCatalogDatastore.mjs";
import { FoodCatalogEntry } from "../../../domain/health/entities/FoodCatalogEntry.mjs";
import { randomUUID } from 'node:crypto';
import { readHealthYaml, writeHealthYaml } from "./healthYaml.mjs";
import { changeHealthList, listRow, openHealthList } from "./healthYamlList.mjs";

const mapping = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};

// The entity normalizes servings and remembered portions. Carry extensions from
// the row being replaced, without restoring cleared values or removed buckets.
function withStoredFields(previous, current) {
  const { quickInputUsageIds: _ids, ...fields } = previous;
  const { size: _legacySize, ...serving } = mapping(previous.serving);
  return {
    ...fields, ...current,
    serving: current.serving && { ...serving, ...current.serving },
    usageByBucket: Object.fromEntries(Object.entries(current.usageByBucket).map(([bucket, usage]) => {
      const { quantity, ...prior } = mapping(previous.usageByBucket?.[bucket]);
      const next = { ...prior, ...usage };
      if (usage.quantity) {
        const { grams: _g, unit: _unit, amount: _amount, ...extra } = mapping(quantity);
        next.quantity = { ...extra, ...usage.quantity };
      }
      return [bucket, next];
    })),
  };
}

export class YamlFoodCatalogDatastore extends IFoodCatalogDatastore {
  #dataService;
  #logger;

  static CATALOG_PATH = 'lifelog/nutrition/food_catalog';

  constructor(config) {
    super();
    if (!config.dataService) throw new Error('YamlFoodCatalogDatastore requires dataService');
    this.#dataService = config.dataService;
    this.#logger = config.logger || console;
  }

  // Storage -> Domain. The datastore owns hydration (adapter-layer-guidelines
  // Hydration Pattern); the entity no longer carries fromJSON.
  #hydrate(stored) {
    const now = new Date();
    const raw = structuredClone(stored);
    return new FoodCatalogEntry({
      ...raw,
      id: raw.id || randomUUID(),
      lastUsed: raw.lastUsed || now.toISOString().slice(0, 10),
      createdAt: raw.createdAt || now.toISOString(),
    });
  }

  // Domain -> Storage. The ONLY place the on-disk catalog shape is defined.
  #dehydrate(entry) {
    return {
      id: entry.id,
      name: entry.name,
      normalizedName: entry.normalizedName,
      // Preserve source values and their portion basis; never feed a derived
      // serving back into the evidence on the next hydration.
      nutrients: { ...entry.baseNutrients },
      baseGrams: entry.baseGrams,
      microBasis: entry.microBasis,
      manualPortion: entry.manualPortion,
      // The evidence. A field missing from this dehydrator is a field that
      // silently does not survive a restart — the trap this program has now
      // hit four times — so the ring is written whole, per observation copied.
      observations: (entry.observations || []).map((o) => ({ ...o })),
      source: entry.source,
      barcodeUpc: entry.barcodeUpc,
      useCount: entry.useCount,
      ...(entry.quickInputUsageIds.length && { quickInputUsageIds: [...entry.quickInputUsageIds] }),
      // Per-bucket usage (Task 9.1). This is the ONLY place the on-disk catalog
      // shape is defined, so a field missing here is a field that silently does
      // not survive a restart — the trap this program has now hit four times.
      // Copied per bucket so the written object never aliases the entity's.
      usageByBucket: Object.fromEntries(
        Object.entries(entry.usageByBucket || {}).map(([bucket, usage]) => [bucket, { ...usage }]),
      ),
      favorite: entry.favorite === true,
      icon: entry.icon ?? null,
      iconOverride: entry.iconOverride ?? null,
      // The product photo and label serving a barcode capture carried. Same
      // trap as above: absent here means gone after a restart.
      photoRef: entry.photoRef ?? null,
      serving: entry.serving ? { ...entry.serving } : null,
      lastUsed: entry.lastUsed,
      createdAt: entry.createdAt,
    };
  }

  /** The catalog's file, or null when the DataService holds the rows in memory (the repair tools, isolated tests). */
  #file(userId) {
    return this.#dataService.user.resolvePath?.(YamlFoodCatalogDatastore.CATALOG_PATH, userId) ?? null;
  }

  /** The stored rows. They are shared with other readers: hydrate one before using it. */
  async #rows(userId) {
    const file = this.#file(userId);
    const read = async () => {
      if (!file) {
        const raw = readHealthYaml(this.#dataService, YamlFoodCatalogDatastore.CATALOG_PATH, userId);
        if (raw != null && !Array.isArray(raw)) throw Object.assign(new Error('Expected a list'), { code: 'YAML_NOT_A_LIST' });
        return raw ?? [];
      }
      return (await openHealthList(file)).rows.map(row => row.value);
    };
    try {
      const rows = await read();
      if (rows.every(item => item.id)) return rows;
      // Older catalog rows may predate stable IDs. Persist IDs before returning
      // them so later edit/remove requests can address the same entry, while
      // keeping every stored field (including fields this adapter doesn't know).
      await this.#change(userId, items => items.map(item => (item.id ? item : { ...item, id: randomUUID() })), { reshape: false });
      return await read();
    } catch (error) {
      if (error.code === 'YAML_NOT_A_LIST') throw new Error('Saved foods could not be read: invalid catalog format.', { cause: error });
      throw error;
    }
  }

  /**
   * Replace the rows with what `change` makes of them (null: leave them). A row
   * handed back as it came keeps its text in the file; only new ones are written.
   * In memory every row is brought to the current shape instead: the repair
   * tools count on that, and write the whole file once themselves.
   */
  async #change(userId, change, { reshape = true } = {}) {
    const file = this.#file(userId);
    if (!file) {
      const next = change(readHealthYaml(this.#dataService, YamlFoodCatalogDatastore.CATALOG_PATH, userId) ?? []);
      if (!next) return false;
      const rows = reshape ? next.map(raw => withStoredFields(raw, this.#dehydrate(this.#hydrate(raw)))) : next;
      writeHealthYaml(this.#dataService, YamlFoodCatalogDatastore.CATALOG_PATH, userId, rows, 'CATALOG_WRITE_FAILED');
      return true;
    }
    await openHealthList(file); // a file that cannot be read is not a failed write
    try {
      return await changeHealthList(file, (rows) => {
        const kept = new Map(rows.map(row => [row.value, row]));
        return change(rows.map(row => row.value))?.map(value => kept.get(value) ?? listRow(value)) ?? null;
      });
    } catch (cause) {
      throw Object.assign(new Error(`Could not save ${YamlFoodCatalogDatastore.CATALOG_PATH} for ${userId}. Please retry.`, { cause }), { code: 'CATALOG_WRITE_FAILED' });
    }
  }

  /** The first stored row that fits, as an entry of the caller's own. */
  async #find(userId, fits) {
    const raw = (await this.#rows(userId)).find(fits);
    return raw ? this.#hydrate(raw) : null;
  }

  async findByNormalizedName(name, userId) {
    const normalized = FoodCatalogEntry.normalize(name);
    return this.#find(userId, raw => (raw.normalizedName || FoodCatalogEntry.normalize(raw.name)) === normalized);
  }

  async search(query, userId, limit = 10) {
    return (await this.getAll(userId))
      .filter(e => e.matchesSearch(query))
      .sort((a, b) => b.useCount - a.useCount)
      .slice(0, limit);
  }

  async getRecent(userId, limit = 10) {
    return (await this.getAll(userId))
      .sort((a, b) => b.lastUsed.localeCompare(a.lastUsed))
      .slice(0, limit);
  }

  async save(entry, userId) {
    const raw = this.#dehydrate(entry);
    await this.#rows(userId); // gives every stored row its ID first
    await this.#change(userId, (rows) => {
      const index = rows.findIndex(row => row.id === entry.id);
      return index < 0 ? [...rows, raw] : rows.with(index, withStoredFields(rows[index], raw));
    });
  }

  async getById(id, userId) {
    return this.#find(userId, raw => raw.id === id);
  }

  async getAll(userId) {
    return (await this.#rows(userId)).map(raw => this.#hydrate(raw));
  }

  async findByUpc(upc, userId) {
    return upc ? this.#find(userId, raw => raw.barcodeUpc === upc) : null;
  }

  /**
   * Permanently remove a catalog entry. Returns false when the id doesn't
   * exist (caller maps that to 404) rather than throwing — a missing entry
   * isn't a write failure. A write that DOES fail throws CATALOG_WRITE_FAILED,
   * mirroring the honest-write pattern in the other health datastores
   * (e.g. YamlMedicalReadingsDatastore).
   */
  async removeById(id, userId) {
    await this.#rows(userId);
    return this.#change(userId, rows => (rows.some(row => row.id === id) ? rows.filter(row => row.id !== id) : null));
  }
}
