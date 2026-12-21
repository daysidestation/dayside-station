import { canonicalizeNfcUid } from '../domain/nfcUid.mjs';

const path = 'triggers/state/nfc-usage';
// Covers the household scan retry window (10 minutes) and phone replay (2 minutes).
const replayWindowMs = 10 * 60_000;
const empty = () => ({ lastUsedAtMs: null, lastReader: null, events: [] });

export class YamlNfcUsageStore {
  #tail = Promise.resolve();
  #data;
  #disk;
  constructor(disk) {
    this.#disk = disk;
  }

  #load() {
    this.#data ??= this.#disk.loadFile(path) ?? {};
    return this.#data;
  }

  usageFor(uid) {
    const key = canonicalizeNfcUid(uid);
    const data = this.#load();
    if (!Object.hasOwn(data, key)) return empty();
    const { lastUsedAtMs, lastReader, events } = data[key];
    return { lastUsedAtMs, lastReader, events: structuredClone(events) };
  }

  recordUse({ uid, eventId, reader, kind, outcome, atMs }) {
    const write = this.#tail.then(async () => {
      const key = canonicalizeNfcUid(uid);
      const row = this.usageFor(key);
      const stored = Object.hasOwn(this.#data, key) ? this.#data[key] : null;
      const priorIds = stored?.replayIds ?? row.events;
      const newestAtMs = Math.max(atMs, row.events[0]?.atMs ?? atMs);
      const replayIds = priorIds.filter(entry => newestAtMs - entry.atMs <= replayWindowMs);
      const matches = entry => entry.reader === reader && entry.eventId === eventId;
      if (row.events.some(matches) || replayIds.some(matches)) return;
      if (newestAtMs - atMs <= replayWindowMs) replayIds.push({ reader, eventId, atMs });
      row.replayIds = replayIds.map(({ reader, eventId, atMs }) => ({ reader, eventId, atMs }));
      row.events.unshift({ eventId, reader, kind, outcome, atMs });
      row.events.sort((a,b) => b.atMs - a.atMs);
      row.events = row.events.slice(0,20);
      if (outcome !== 'failed' && (row.lastUsedAtMs === null || atMs >= row.lastUsedAtMs)) {
        row.lastUsedAtMs = atMs;
        row.lastReader = reader;
      }
      const updated = { ...this.#data, [key]: row };
      await this.#disk.saveFile(path, updated);
      this.#data = updated;
    });
    this.#tail = write.catch(() => {});
    return write;
  }
}
