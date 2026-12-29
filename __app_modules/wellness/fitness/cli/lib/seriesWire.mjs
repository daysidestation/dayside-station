/**
 * Wire codec for stored timeline series.
 *
 * Session YAML stores each series as a JSON *string* of RLE entries
 * (`'[[90,2],101,[null,15]]'`). `TimelineService` deliberately does not know
 * about that layer — its header says wire/storage parsing belongs to an
 * adapter, and it operates only on semantic arrays.
 *
 * The CLI session-surgery commands read raw YAML, so they sit on the storage
 * side of that line and must cross it themselves. Passing a stored string
 * straight to `decodeSeries` is silently destructive rather than merely wrong:
 * the string is not an array, so it falls through unparsed, and the callers
 * then index into it — `series[i]` yields a CHARACTER. `heal --apply` turned a
 * 400-tick heart-rate series into a 1933-element array of `"["`, `"n"`, `"u"`,
 * `"l"` … and wrote that back over the session.
 *
 * @module cli/lib/fitness/seriesWire
 */

import { decodeSeries, encodeSeries } from "../../server/domain/services/TimelineService.mjs";
import { activityLinkOf } from "../../server/adapters/persistence/activityFacts.mjs";

/**
 * Stored series → decoded value arrays.
 *
 * A value that is already an array is passed through, so a caller holding
 * hydrated data (or a fixture written in array form) behaves identically.
 * A string that does not parse to an array is dropped rather than guessed at.
 *
 * @param {Object} stored - `timeline.series` as read from YAML
 * @returns {Object} series key -> number[]
 */
export function decodeStoredSeries(stored = {}) {
  const parsed = {};
  for (const [key, value] of Object.entries(stored || {})) {
    if (typeof value === 'string') {
      let entries;
      try { entries = JSON.parse(value); } catch { continue; }
      if (!Array.isArray(entries)) continue;
      parsed[key] = entries;
    } else {
      parsed[key] = value;
    }
  }
  return decodeSeries(parsed);
}

const NUMERIC_KEY_RE = /:(hr|rings|coins|beats)$/;
const isEquipmentKey = (key) => /^(device|vib|bike|global):/.test(key);

/** Stored RLE entries, or null when they cannot be read as this series. */
function readEntries(key, value) {
  let entries = value ?? [];
  if (typeof value === 'string') {
    try { entries = JSON.parse(value); } catch { return null; }
  }
  if (!Array.isArray(entries)) return null;
  const isValue = (v) => v == null || (NUMERIC_KEY_RE.test(key) ? typeof v === 'number' : typeof v !== 'object');
  const readable = entries.every((entry) => (Array.isArray(entry)
    ? entry.length === 2 && isValue(entry[0]) && Number.isInteger(entry[1]) && entry[1] >= 0
    : isValue(entry)));
  return readable ? entries : null;
}

/** The keys of the stored series that cannot be read. */
export function unreadableSeriesKeys(stored) {
  return Object.entries(stored || {}).filter(([key, value]) => !readEntries(key, value)).map(([key]) => key);
}

/**
 * Stored series decoded for a command that writes them back in another shape.
 * An unreadable series cannot be moved or cut, and leaving it out would delete
 * it, so the command stops.
 */
export function decodeSeriesForRewrite(stored, label) {
  const unreadable = unreadableSeriesKeys(stored);
  if (unreadable.length) throw new Error(`${label} has series that cannot be read: ${unreadable.join(', ')}. Nothing was changed.`);
  return decodeStoredSeries(stored);
}

/**
 * A stored session as the identity planner takes it: series decoded, unreadable
 * series named instead of dropped, and who is linked to a provider activity as a
 * plain fact.
 *
 * @param {Object} stored - the session as read from YAML
 * @returns {{ session: Object, series: Object, unreadableSeries: Object }}
 *   `session` is the planner's input, `series` the decoded values (all-null ones
 *   left out, as everywhere), `unreadableSeries` the raw stored values by key, to
 *   be written back untouched
 */
export function readStoredSession(stored) {
  const readable = {};
  const unreadableSeries = {};
  for (const [key, value] of Object.entries(stored?.timeline?.series || {})) {
    const entries = readEntries(key, value);
    if (entries) readable[key] = entries;
    else unreadableSeries[key] = value;
  }
  const series = decodeSeries(readable);
  const empty = Object.fromEntries(Object.keys(readable).map((key) => [key, []]));
  const unreadableByOccupant = {};
  for (const key of Object.keys(unreadableSeries)) {
    if (isEquipmentKey(key)) continue;
    (unreadableByOccupant[key.slice(0, key.lastIndexOf(':'))] ??= []).push(key);
  }
  return {
    series,
    unreadableSeries,
    session: {
      entities: stored?.entities,
      participants: stored?.participants,
      known_user_aliases: stored?.known_user_aliases,
      activityLinkedIds: Object.entries(stored?.participants || {})
        .filter(([, entry]) => activityLinkOf(entry) != null).map(([id]) => id),
      unreadableByOccupant,
      timeline: { interval_seconds: stored?.timeline?.interval_seconds, series: { ...empty, ...series } },
    },
  };
}

/**
 * Decoded value arrays → stored series, in the on-disk JSON-string form the
 * app's readers expect.
 *
 * @param {Object} decoded - series key -> number[]
 * @returns {Object} series key -> JSON string of RLE entries
 */
export function encodeStoredSeries(decoded = {}) {
  const encoded = encodeSeries(decoded);
  const out = {};
  for (const [key, entries] of Object.entries(encoded)) {
    out[key] = JSON.stringify(entries);
  }
  return out;
}
