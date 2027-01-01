/**
 * Machine-written NFC discovery store: triggers/nfc.observed.yml.
 * Separate writer from the curated config bindings (spec/status split).
 * Layer: ADAPTER (1_adapters/persistence/yaml).
 *
 * Keys are CANONICAL uids (see domains/trigger/nfcUid). Keying by a merely
 * lowercased uid split one physical tag across two records once a reader
 * reported it packed (`04f00000000005`) where an older reader had written it
 * separated (`04_f0_00_00_00_00_05`) — which also made a long-known tag look
 * like a first sighting and fire `notify_unknown`. Legacy separated keys are
 * folded on load rather than left to accumulate a second record each.
 *
 * @module adapters/persistence/yaml/YamlObservedStateStore
 */
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { canonicalizeNfcUid } from "../../../../../__capabilities/device-dispatch/server/domain/nfcUid.mjs";

const validHistory = value => isRecord(value) && Object.values(value).every(row =>
  isRecord(row) && (row.count === undefined || (Number.isSafeInteger(row.count) && row.count >= 0)));

// YAML can return Date objects for unquoted timestamps. The default sort
// compares their weekday names. Keep the original values when merging.
const sightingTime = value => value instanceof Date ? value.getTime() : Date.parse(value);
function compareSightings(a, b) {
  const elapsed = sightingTime(a) - sightingTime(b);
  return Number.isFinite(elapsed) ? elapsed : String(a).localeCompare(String(b));
}

export class YamlObservedStateStore {
  #loadFile; #loadForUpdate; #saveFile; #path; #cache = null; #writeChain = Promise.resolve();

  constructor({ loadFile, loadForUpdate, saveFile, path = 'triggers/nfc.observed' } = {}) {
    this.#loadFile = loadFile;
    this.#loadForUpdate = loadForUpdate;
    this.#saveFile = saveFile;
    this.#path = path;
  }

  load() {
    try {
      this.#cache = this.#read().entries;
    } catch {
      // Keep display reads available. Never reuse this fallback for a write.
      return this.#cache ?? {};
    }
    return this.#cache;
  }

  #read() {
    const { path, value } = this.#loadForUpdate
      ? this.#loadForUpdate(this.#path, validHistory)
      : { path: this.#path, value: this.#loadFile(this.#path) };
    // Older injected readers return null for an absent history.
    const parsed = value ?? {};
    if (!validHistory(parsed)) throw new Error('Invalid observed tag history');
    // Fold legacy separated keys onto their canonical form. Done on load so a
    // pre-existing history file keeps answering has() for tags first seen under
    // the old spelling, instead of reporting every one as a new discovery.
    const entries = Object.create(null);
    for (const [rawKey, entry] of Object.entries(parsed)) {
      const key = canonicalizeNfcUid(rawKey) || rawKey;
      const prior = entries[key];
      if (!prior) { entries[key] = entry; continue; }
      // Two spellings of one tag already on disk: merge rather than let key
      // order decide, so neither sighting history is discarded.
      entries[key] = {
        ...prior, ...entry,
        first_seen: [prior.first_seen, entry?.first_seen].filter(Boolean).sort(compareSightings)[0] ?? null,
        last_seen: [prior.last_seen, entry?.last_seen].filter(Boolean).sort(compareSightings).pop() ?? null,
        count: (prior.count || 0) + (entry?.count || 0),
      };
    }
    return { path, entries };
  }

  uids() { return Object.keys(this.#cache ?? this.load()); }

  has(uid) {
    return Object.hasOwn(this.#cache ?? this.load(), canonicalizeNfcUid(uid));
  }

  record(uid, timestampStr) {
    return this.#enqueue(async () => {
      const { path, entries } = this.#read();
      const key = canonicalizeNfcUid(uid);
      const existing = entries[key];
      const entry = {
        ...existing,
        first_seen: existing?.first_seen ?? existing?.last_seen ?? timestampStr,
        last_seen: timestampStr,
        count: (existing?.count ?? 0) + 1,
      };
      entries[key] = entry;
      if (await this.#saveFile(path, entries) === false) throw new Error('Could not save observed tag history');
      this.#cache = entries;
      return entry;
    });
  }

  #enqueue(task) {
    const next = this.#writeChain.then(task, task);
    this.#writeChain = next.then(() => undefined, () => undefined);
    return next;
  }
}

export default YamlObservedStateStore;
