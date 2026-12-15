/**
 * The agenda calendar: the one place that says which occurrence exists when,
 * and when each closes. Pure; `now` is passed in (S1, S2).
 *
 * Phase 6 holds the part closing needs: `closesAt`, `due` and `nextClosesAt`.
 * A date closes at the series' rollover time on the local morning after the
 * date it meets on (its effective date). The past is read from stored facts
 * (S3): a date at or before the last closed one is never recomputed from the
 * rule, so a recurring date with no record after it closes on catch-up, and
 * nothing before it does. Phase 7 completes `resolve`, `current`,
 * `previousHeld` and `collides`.
 */
import { OccurrenceId } from '../ids.mjs';
import { LocalDate, instantOf, localDateOf } from '../value-objects/LocalDate.mjs';
import { Occurrence } from '../entities/Occurrence.mjs';

/** How far ahead `nextClosesAt` looks for a recurring date: two weeks hold the next weekly meeting. */
const LOOKAHEAD_DAYS = 14;

/** A CalendarEntry for an occurrence. */
function entryOf(recurrence, occurrence) {
  const effectiveDate = occurrence.effectiveDate;
  const entry = {
    occurrenceId: occurrence.id,
    effectiveDate,
    origin: occurrence.origin,
    state: occurrence.status,
    closesAt: AgendaCalendar.closesAt(recurrence, effectiveDate),
  };
  if (occurrence.movedTo) entry.movedFrom = LocalDate.parse(occurrence.id.date);
  return entry;
}

/** Each open occurrence of the recurring dates in a range and of the stored set, by id. */
function candidates({ seriesId, recurrence, stored, from, through }) {
  const byId = new Map(stored.map((occurrence) => [occurrence.id.toString(), occurrence]));
  const found = new Map();
  if (from) {
    for (const date of recurrence.datesBetween(from, through)) {
      const id = OccurrenceId.of(seriesId, date.toString());
      found.set(id.toString(), byId.get(id.toString()) ?? Occurrence.planned(id));
    }
  }
  for (const occurrence of stored) {
    if (occurrence.id.seriesId === seriesId) found.set(occurrence.id.toString(), occurrence);
  }
  return [...found.values()].filter((occurrence) => !occurrence.isClosed);
}

function byClosing(a, b) {
  return a.closesAt - b.closesAt || a.occurrenceId.toString().localeCompare(b.occurrenceId.toString());
}

export const AgendaCalendar = Object.freeze({
  /** The instant a date meeting on `effectiveDate` closes. */
  closesAt(recurrence, effectiveDate) {
    return instantOf(effectiveDate.addDays(1), recurrence.rolloverTime, recurrence.timezone);
  },

  /**
   * The open occurrences whose closing time has passed, oldest close first:
   * the recurring dates after `after` (the last closed date; with none, from
   * the first rule's start, or not at all when a rule has been in force from
   * the start), plus every open stored occurrence. Closed ones never come back.
   */
  due({ seriesId, recurrence, stored = [], after = null, now }) {
    const from = after ? after.addDays(1) : recurrence.startsOn;
    const through = localDateOf(now, recurrence.timezone);
    return candidates({ seriesId, recurrence, stored, from, through })
      .map((occurrence) => entryOf(recurrence, occurrence))
      .filter((entry) => entry.closesAt.getTime() <= now.getTime())
      .sort(byClosing);
  },

  /** The earliest closing time still ahead of `now`, or null. */
  nextClosesAt({ seriesId, recurrence, stored = [], now }) {
    const today = localDateOf(now, recurrence.timezone);
    const ahead = candidates({ seriesId, recurrence, stored, from: today.addDays(-1), through: today.addDays(LOOKAHEAD_DAYS) })
      .map((occurrence) => entryOf(recurrence, occurrence))
      .filter((entry) => entry.closesAt.getTime() > now.getTime())
      .sort(byClosing);
    return ahead[0]?.closesAt ?? null;
  },
});
