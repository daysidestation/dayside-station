import { isRecord } from '#system/utils/canonicalJson.mjs';
import { canonicalizeNfcUid } from '../domain/nfcUid.mjs';

const path = 'triggers/state/nfc-usage';
// Covers the household scan retry window (10 minutes) and phone replay (2 minutes).
const replayWindowMs = 10 * 60_000;
const empty = () => ({ lastUsedAtMs: null, lastReader: null, events: [] });
const validReplay = entry => isRecord(entry) && typeof entry.reader === 'string'
  && typeof entry.eventId === 'string' && Number.isSafeInteger(entry.atMs);
const validEvent = entry => validReplay(entry) && typeof entry.kind === 'string' && typeof entry.outcome === 'string';
const validRow = row => isRecord(row) && (row.lastUsedAtMs === null || Number.isSafeInteger(row.lastUsedAtMs))
  && (row.lastReader === null || typeof row.lastReader === 'string')
  && Array.isArray(row.events) && row.events.every(validEvent)
  && (row.replayIds === undefined || (Array.isArray(row.replayIds) && row.replayIds.every(validReplay)));

export class YamlNfcUsageStore {
  #tail = Promise.resolve();
  #display;
  #disk;
  constructor(disk) {
    this.#disk = disk;
  }

  #read() {
    // Production distinguishes an absent file from blank YAML. Older injected
    // readers use null for absence and take an extensionless path.
    const { path: file, value = {} } = this.#disk.loadForUpdate
      ? this.#disk.loadForUpdate(path, isRecord)
      : { path, value: this.#disk.loadFile(path) ?? {} };
    if (!isRecord(value)) throw new Error('Invalid NFC usage history');
    const keys = new Map();
    for (const [spelling, row] of Object.entries(value)) {
      const key = canonicalizeNfcUid(spelling);
      if (!key || keys.has(key) || !validRow(row)) throw new Error('Invalid or ambiguous NFC usage history');
      keys.set(key, spelling);
    }
    return { file, value, keys };
  }

  usageFor(uid) {
    const key = canonicalizeNfcUid(uid);
    // Keep the tag list available if optional history needs repair.
    if (!this.#display) {
      try { this.#display = this.#read(); }
      catch { return empty(); }
    }
    const { keys, value } = this.#display;
    if (!keys.has(key)) return empty();
    const { lastUsedAtMs, lastReader, events } = value[keys.get(key)];
    return { lastUsedAtMs, lastReader, events: structuredClone(events) };
  }

  recordUse({ uid, eventId, reader, kind, outcome, atMs }) {
    const write = this.#tail.then(async () => {
      const key = canonicalizeNfcUid(uid);
      const event = { eventId, reader, kind, outcome, atMs };
      if (!key || !validEvent(event)) throw new Error('Invalid NFC usage event');
      // Read inside the queue. A previous display or a different reader may
      // have seen an older version of the event and retry lists.
      const current = this.#read();
      const { file, value, keys } = current;
      const spelling = keys.get(key) ?? key;
      const stored = keys.has(key) ? value[spelling] : empty();
      const row = { ...stored, events: [...stored.events] };
      const priorIds = stored.replayIds ?? row.events.map(({ reader, eventId, atMs }) => ({ reader, eventId, atMs }));
      const newestAtMs = Math.max(atMs, row.events[0]?.atMs ?? atMs);
      const replayIds = priorIds.filter(entry => newestAtMs - entry.atMs <= replayWindowMs);
      const matches = entry => entry.reader === reader && entry.eventId === eventId;
      if (row.events.some(matches) || replayIds.some(matches)) {
        this.#display = current;
        return;
      }
      if (newestAtMs - atMs <= replayWindowMs) replayIds.push({ reader, eventId, atMs });
      row.replayIds = replayIds;
      row.events.unshift(event);
      row.events.sort((a,b) => b.atMs - a.atMs);
      row.events = row.events.slice(0,20);
      if (outcome !== 'failed' && (row.lastUsedAtMs === null || atMs >= row.lastUsedAtMs)) {
        row.lastUsedAtMs = atMs;
        row.lastReader = reader;
      }
      const updated = { ...value, [spelling]: row };
      if (await this.#disk.saveFile(file, updated) === false) throw new Error('NFC usage write failed');
      keys.set(key, spelling);
      this.#display = { file, value: updated, keys };
    });
    this.#tail = write.catch(() => {});
    return write;
  }
}
