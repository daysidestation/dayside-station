/** In-memory fakes of the closing ports, for use-case tests. */
import { Occurrence } from '../domain/entities/Occurrence.mjs';
import { Recurrence } from '../domain/value-objects/Recurrence.mjs';

/** An IOccurrenceRepository over a Map, with the real version rule. */
export function memoryOccurrences() {
  const stored = new Map();
  const saves = [];
  const corrupted = new Set();
  const invalidDocument = (key) => Object.assign(new Error('Malformed occurrence file'), { code: 'invalid_document', field: key });
  const read = (key) => {
    if (corrupted.has(key)) throw invalidDocument(key);
    const entry = stored.get(key);
    return entry ? Occurrence.fromPlain(structuredClone(entry.plain), { version: entry.version }) : null;
  };
  const all = (seriesId, invalid) => [...new Set([...stored.keys(), ...corrupted])].sort()
    .filter((key) => key.startsWith(`${seriesId}/`))
    .flatMap((key) => {
      if (!corrupted.has(key) || !Array.isArray(invalid)) return [read(key)];
      invalid.push({ occurrenceId: key, code: 'invalid_document', field: key, message: 'Malformed occurrence file' });
      return [];
    });
  return {
    stored,
    saves,
    async get({ occurrenceId }) {
      return read(occurrenceId.toString()) ?? Occurrence.planned(occurrenceId);
    },
    async save({ occurrence, expectedVersion }) {
      const key = occurrence.id.toString();
      if (corrupted.has(key)) throw invalidDocument(key);
      const current = stored.get(key)?.version ?? 0;
      if (current !== expectedVersion) {
        throw Object.assign(new Error('This meeting changed since it was read'), { code: 'stale_version', field: key });
      }
      const version = current + 1;
      stored.set(key, { version, plain: structuredClone(occurrence.toPlain()) });
      saves.push({ key, version, status: occurrence.status });
      return version;
    },
    async listOpen({ seriesId, invalid }) {
      return all(seriesId, invalid).filter((occurrence) => !occurrence.isClosed);
    },
    async listClosed({ seriesId, heldOn = {}, invalid }) {
      return all(seriesId, invalid).filter((occurrence) => occurrence.isClosed)
        .filter(({ closed }) => (!heldOn.from || closed.on.compare(heldOn.from) >= 0) && (!heldOn.through || closed.on.compare(heldOn.through) <= 0));
    },
    async latestHeld({ seriesId, before }) {
      const held = all(seriesId).filter((occurrence) => occurrence.status === 'held' && (!before || occurrence.effectiveDate.compare(before) < 0));
      held.sort((a, b) => a.effectiveDate.compare(b.effectiveDate));
      return held.at(-1) ?? null;
    },
    /** Make a date's file unreadable, as a hand-broken file would be. */
    corrupt(occurrenceId) {
      corrupted.add(occurrenceId.toString());
    },
    /** Store an occurrence as if saved earlier. */
    put(occurrence) {
      const key = occurrence.id.toString();
      const version = (stored.get(key)?.version ?? 0) + 1;
      stored.set(key, { version, plain: structuredClone(occurrence.toPlain()) });
    },
  };
}

/** An ISeriesSchedule for one series. */
export function fixedSchedule({ recurrence, facts = {}, active = true, heldThrough = null }) {
  return {
    async read() {
      return { active, recurrence: Recurrence.from(recurrence), facts: new Map(Object.entries(facts)), heldThrough };
    },
  };
}

/** An ILaunchActivity whose started occurrences a test sets. */
export function launchActivity() {
  const started = new Set();
  return {
    started,
    async isBeingLaunched({ occurrenceId }) {
      return started.has(occurrenceId.toString());
    },
  };
}

/** An IOccurrenceContents answering from a map of occurrence id to contents. */
export function fixedContents(byId = {}) {
  return {
    byId,
    async read({ occurrenceId }) {
      return byId[occurrenceId.toString()] ?? null;
    },
  };
}

/** IItemPresentation that shows each item as given. */
export const givenPresentation = {
  async present({ items }) {
    return items.map(({ itemId, title, label, image }) => ({ itemId, title: title ?? '', ...(label ? { label } : {}), ...(image ? { image } : {}) }));
  },
};

/** IParticipantDirectory knowing `known` refs, named from the ref. */
export function knownPeople(known = []) {
  return {
    async display({ refs }) {
      return new Map(refs.filter((ref) => known.includes(ref)).map((ref) => [ref, { name: `Name of ${ref}`, avatar: null }]));
    },
  };
}

/** A logger that keeps every line. */
export function recordingLogger() {
  const lines = [];
  const record = (level) => (event, data) => lines.push({ level, event, data });
  return { lines, info: record('info'), warn: record('warn'), error: record('error'), debug: record('debug'), events: (name) => lines.filter((line) => line.event === name) };
}
