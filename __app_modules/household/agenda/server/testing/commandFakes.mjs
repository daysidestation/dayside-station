/** In-memory fakes of the command ports, for use-case tests. */
import { Series } from '../domain/entities/Series.mjs';

/** An ISeriesRepository holding one series per id, with the real version rule. */
export function memorySeries(...plains) {
  const stored = new Map(plains.map((plain) => [plain.id, { version: 1, plain: structuredClone(plain) }]));
  const saves = [];
  return {
    stored,
    saves,
    async get({ seriesId }) {
      const entry = stored.get(seriesId);
      if (!entry) throw Object.assign(new Error('No such series'), { code: 'not_found', field: seriesId });
      return Series.fromPlain(structuredClone(entry.plain), { version: entry.version });
    },
    async save({ series, expectedVersion }) {
      const current = stored.get(series.id)?.version ?? 0;
      if (current !== expectedVersion) throw Object.assign(new Error('This series changed since it was read'), { code: 'stale_version', field: series.id });
      const version = current + 1;
      stored.set(series.id, { version, plain: structuredClone(series.toPlain()) });
      saves.push({ seriesId: series.id, version });
      return version;
    },
  };
}

/** An IJournal over an array. */
export function memoryJournal() {
  const records = [];
  const latestByIndex = (opId) => {
    const latest = new Map();
    for (const record of records) if (record.opId === opId) latest.set(record.index, record);
    return [...latest.values()].sort((a, b) => a.index - b.index);
  };
  return {
    records,
    async find(opId) {
      return records.filter((record) => record.opId === opId).map((record) => structuredClone(record));
    },
    async append(record) {
      records.push(structuredClone(record));
    },
    async inverseOf(opId) {
      return latestByIndex(opId).filter((record) => record.state === 'applied').reverse().map((record) => structuredClone(record.inverse));
    },
    async unfinished() {
      const ids = [...new Set(records.map((record) => record.opId))];
      return ids.filter((opId) => latestByIndex(opId).some((record) => record.state === 'pending'));
    },
  };
}

/** An IClock fixed at an instant (settable). */
export function fixedClock(iso) {
  const clock = () => new Date(clock.now);
  clock.now = iso;
  return clock;
}
