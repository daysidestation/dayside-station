import path from 'path';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { loadYamlForUpdate, loadYamlSafe, saveYaml } from '#system/utils/FileIO.mjs';

const MAX_EVENTS = 200;
const COOLDOWN_RETENTION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * Persists notification governance state in a single household file:
 *   { cooldowns: { "<username>|<dedupeKey>": <lastSentMs> }, events: [ ...bounded log ] }
 * The cooldown map drives dedupe; the events log feeds the Admin "recent activity" view.
 */
export class YamlNotificationLedgerStore {
  #basePath;
  // A delivered notification still needs a cooldown when its receipt fails.
  // Keep only failed sends here. The file remains the durable authority.
  #unrecorded = new Map();
  constructor({ dataPath, basePath = dataPath && path.join(dataPath, 'household', 'notifications') }) { this.#basePath = basePath; }

  #file() { return path.join(this.#basePath, 'ledger.yml'); }
  #key(username, dedupeKey) { return `${username || '-'}|${dedupeKey}`; }

  #load() {
    const d = loadYamlSafe(this.#file());
    return {
      cooldowns: (d && typeof d.cooldowns === 'object' && d.cooldowns) || {},
      events: (d && Array.isArray(d.events) && d.events) || [],
    };
  }
  #readForUpdate() {
    const { value = {} } = loadYamlForUpdate(this.#file(), raw => isRecord(raw)
      && (raw.cooldowns === undefined || (isRecord(raw.cooldowns) && Object.values(raw.cooldowns).every(Number.isFinite)))
      && (raw.events === undefined || (Array.isArray(raw.events) && raw.events.every(isRecord))));
    return { cooldowns: {}, events: [], ...value };
  }

  #save(d) {
    if (d.events.length > MAX_EVENTS) d.events = d.events.slice(-MAX_EVENTS);
    saveYaml(this.#file(), d);
  }

  #pruneCooldowns(d, nowMs) {
    for (const [k, v] of Object.entries(d.cooldowns)) {
      if (typeof v !== 'number' || nowMs - v > COOLDOWN_RETENTION_MS) delete d.cooldowns[k];
    }
  }

  getLastSent(username, dedupeKey) {
    const key = this.#key(username, dedupeKey);
    const stored = this.#load().cooldowns[key];
    const recent = this.#unrecorded.get(key);
    if (!Number.isFinite(stored)) return recent ?? null;
    return recent === undefined ? stored : Math.max(stored, recent);
  }

  recordSent({ username, dedupeKey, category, atMs }) {
    const key = this.#key(username, dedupeKey);
    for (const [id, when] of this.#unrecorded) {
      if (atMs - when > COOLDOWN_RETENTION_MS) this.#unrecorded.delete(id);
    }
    this.#unrecorded.set(key, atMs);
    const d = this.#readForUpdate();
    d.cooldowns[key] = atMs;
    d.events.push({ at: atMs, username: username || null, category, dedupeKey, delivered: true, suppressed: false, reason: 'ok' });
    this.#pruneCooldowns(d, atMs);
    this.#save(d);
    this.#unrecorded.delete(key);
  }

  recordSuppressed({ username, dedupeKey, category, reason, atMs }) {
    const d = this.#readForUpdate();
    d.events.push({ at: atMs, username: username || null, category, dedupeKey, delivered: false, suppressed: true, reason });
    this.#pruneCooldowns(d, atMs);
    this.#save(d);
  }

  recentEvents(limit = 50) {
    const events = this.#load().events;
    return events.slice(-limit).reverse();
  }
}
