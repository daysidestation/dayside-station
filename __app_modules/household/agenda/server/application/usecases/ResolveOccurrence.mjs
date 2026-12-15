/**
 * What open meetings are, computed on read and never materialized (Phase 8):
 * the series with each date's changes over it, through OccurrenceResolver.
 *
 * Open dates resolve in the order they meet. The first continues its rules
 * from `played`, the `{itemId: {value, cursor}}` of every held date before it
 * (`latestPlayed` across held dates, not only the latest one, because a held
 * record lists only what played and a hidden or off item's cursor lives on an
 * earlier date). Each later open date continues from the one before as it
 * would be held (`playedAtClose`), so a rotation walks on across the open
 * columns. A skipped date resolves but moves nothing. Held reads stay on the
 * legacy history until Phase 9, so `played` may come from the legacy held lists
 * in the same shape, keyed by their old item ids: they are read through the
 * series' `itemAliases`.
 *
 * Pure: no I/O, no clock, no writes.
 */
import { OccurrenceResolver } from '../../domain/services/OccurrenceResolver.mjs';
import { playedAtClose } from '../../domain/services/rotation.mjs';

/** `played` keyed by the ids the series knows its items by now. */
export function canonicalPlayed(series, played = {}) {
  const out = {};
  for (const [itemId, entry] of Object.entries(played ?? {})) {
    if (!entry) continue;
    out[series.canonicalItemId(itemId)] = { value: entry.value ?? null, cursor: entry.cursor ?? null };
  }
  return out;
}

export class ResolveOccurrence {
  /**
   * `{series, occurrences, played?, display?, describe?, sequences?, recent?}` →
   * one resolution per occurrence, in the order given (oldest first).
   * `sequences` and `recent` may be keyed by old item ids too.
   */
  resolveInOrder({ series, occurrences, played = {}, display = null, describe = null, sequences = {}, recent = {} }) {
    const byCanonical = (map) => Object.fromEntries(Object.entries(map ?? {}).map(([key, value]) => [series.canonicalItemId(key), value]));
    const seq = byCanonical(sequences);
    const rec = byCanonical(recent);
    let cursors = canonicalPlayed(series, played);
    return occurrences.map((occurrence) => {
      const resolved = OccurrenceResolver.resolve({
        series, occurrence, latestHeld: { played: cursors }, display, describe, sequences: seq, recent: rec,
      });
      if (!resolved.closed && occurrence.status !== 'skipped') {
        cursors = { ...cursors, ...playedAtClose({ resolved, previous: cursors, outcome: 'held' }) };
      }
      return resolved;
    });
  }
}
