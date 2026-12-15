/**
 * The agenda calendar: the one place that says which occurrence exists when,
 * and when each closes. Pure; `now` is passed in (S1, S2).
 *
 * Phase 6 holds the part closing needs: `closesAt`, `due` and `nextClosesAt`.
 * A date closes at the series' rollover time on the local morning after the
 * date it meets on (its effective date). The past is read from stored facts
 * (S3): a date at or before the last closed one is never recomputed from the
 * rule, so a recurring date with no record after it closes on catch-up, and
 * nothing before it does.
 *
 * Existence (S7, O6): a date exists when the rule in force makes it a meeting
 * date, or a stored occurrence is an extra, or a stored occurrence sits on the
 * day of a superseded rule (a date kept after a meeting-day change). Order is
 * always by the date a meeting meets on (its effective date), never its id.
 *
 * Collisions (S5, owner ruling): two open, planned meetings may share a date
 * only when neither is there by a move. A move onto a date where a planned
 * meeting already sits is refused; a skipped meeting occupies no date, but it
 * cannot be un-skipped while a moved meeting sits there (S10). A bonus never
 * collides: it takes the next free sequence of its date.
 */
import { OccurrenceId } from '../ids.mjs';
import { LocalDate, instantOf, localDateOf } from '../value-objects/LocalDate.mjs';
import { Occurrence } from '../entities/Occurrence.mjs';
import { CalendarEntry } from '../value-objects/CalendarEntry.mjs';

/** How far ahead `nextClosesAt` looks for a recurring date: two weeks hold the next weekly meeting. */
const LOOKAHEAD_DAYS = 14;

/** A CalendarEntry for an occurrence. */
function entryOf(recurrence, occurrence) {
  return CalendarEntry.of(occurrence, (date) => AgendaCalendar.closesAt(recurrence, date));
}

/** Whether a stored occurrence exists on the calendar (see the header). */
function exists(recurrence, occurrence) {
  if (occurrence.isClosed || occurrence.origin === 'extra' || occurrence.id.sequence) return true;
  const date = LocalDate.parse(occurrence.id.date);
  return recurrence.produces(date) || recurrence.matchesSupersededRule(date);
}

function inRange(date, { from, through }) {
  return date.compare(from) >= 0 && date.compare(through) <= 0;
}

function byDate(a, b) {
  return a.effectiveDate.compare(b.effectiveDate) || a.closesAt - b.closesAt ||
    a.occurrenceId.date.localeCompare(b.occurrenceId.date) || a.occurrenceId.sequence - b.occurrenceId.sequence;
}

/** Entries open and planned on `date`, other than `occurrence`. */
function plannedOn({ seriesId, recurrence, stored, date, now, except }) {
  return AgendaCalendar.resolve({ seriesId, recurrence, stored, range: { from: date, through: date }, now }).entries
    .filter((entry) => !entry.closed && entry.state === 'planned' && !entry.occurrenceId.equals(except));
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

  /**
   * The calendar over a range of effective dates (S1, S3): closed stored
   * occurrences (the past is read, never recomputed), the rule's dates whose
   * close is still ahead, and open stored occurrences that exist. Returns
   * `{entries, vacated}`: entries by effective date, and a vacated marker
   * `{date, occurrenceId, movedTo}` for each moved meeting whose own date is in
   * range (for the planner only).
   */
  resolve({ seriesId, recurrence, stored = [], range, now }) {
    const from = LocalDate.from(range.from);
    const through = LocalDate.from(range.through);
    const own = stored.filter((occurrence) => occurrence.id.seriesId === seriesId && exists(recurrence, occurrence));
    const byId = new Map(own.map((occurrence) => [occurrence.id.toString(), occurrence]));
    const entries = [];
    for (const date of recurrence.datesBetween(from, through)) {
      const key = OccurrenceId.of(seriesId, date.toString()).toString();
      if (byId.has(key)) continue;
      const entry = entryOf(recurrence, Occurrence.planned(OccurrenceId.of(seriesId, date.toString())));
      if (entry.closesAt.getTime() > now.getTime()) entries.push(entry);
    }
    const vacated = [];
    for (const occurrence of own) {
      const entry = entryOf(recurrence, occurrence);
      if (inRange(entry.effectiveDate, { from, through })) entries.push(entry);
      if (occurrence.movedTo && inRange(LocalDate.parse(occurrence.id.date), { from, through })) {
        vacated.push({ date: LocalDate.parse(occurrence.id.date), occurrenceId: occurrence.id, movedTo: occurrence.movedTo });
      }
    }
    vacated.sort((a, b) => a.date.compare(b.date) || a.occurrenceId.sequence - b.occurrenceId.sequence);
    return { entries: entries.sort(byDate), vacated };
  },

  /**
   * The meeting a screen shows now: the first open, planned entry whose close
   * is still ahead, by effective date (S1, S2). At 17:00 local on meeting day
   * that is today's. Null when nothing is ahead.
   */
  current({ seriesId, recurrence, stored = [], now }) {
    const today = localDateOf(now, recurrence.timezone);
    const latestStored = stored.filter((occurrence) => !occurrence.isClosed).map((occurrence) => occurrence.effectiveDate)
      .reduce((latest, date) => (date.compare(latest) > 0 ? date : latest), today.addDays(LOOKAHEAD_DAYS));
    const { entries } = AgendaCalendar.resolve({ seriesId, recurrence, stored, range: { from: today.addDays(-1), through: latestStored }, now });
    return entries.find((entry) => !entry.closed && entry.state === 'planned' && entry.closesAt.getTime() > now.getTime()) ?? null;
  },

  /** The held occurrence that met last before `before` (a LocalDate), or null. */
  previousHeld({ stored = [], before }) {
    const limit = LocalDate.from(before);
    const held = stored.filter((occurrence) => occurrence.status === 'held' && occurrence.effectiveDate.compare(limit) < 0)
      .sort((a, b) => a.effectiveDate.compare(b.effectiveDate));
    return held.at(-1) ?? null;
  },

  /**
   * Whether a schedule change collides (S5, S10). `change` is
   * `{kind: 'move', occurrence, to}` or `{kind: 'unskip', occurrence}`, against
   * the series' stored occurrences (the open set and any closed ones in reach).
   * Returns null, or `{code, message, occurrenceId?}`; the use case turns it
   * into a ValidationError.
   */
  collides({ seriesId, recurrence, stored = [], change, now }) {
    const { occurrence } = change;
    if (occurrence.isClosed) return { code: 'occurrence_closed', message: 'This meeting is closed' };
    const others = stored.filter((entry) => !entry.id.equals(occurrence.id));
    if (change.kind === 'move') {
      const to = LocalDate.from(change.to);
      if (to.compare(localDateOf(now, recurrence.timezone)) < 0) return { code: 'move_into_past', message: 'A meeting cannot move into the past' };
      // Moving back to its own date is checked too: another meeting may have been moved there meanwhile.
      const taken = plannedOn({ seriesId, recurrence, stored: others, date: to, now, except: occurrence.id });
      return taken.length ? { code: 'date_taken', message: 'Another meeting is on that date', occurrenceId: taken[0].occurrenceId } : null;
    }
    if (change.kind === 'unskip') {
      if (occurrence.status !== 'skipped') return null;
      const date = occurrence.effectiveDate;
      const taken = plannedOn({ seriesId, recurrence, stored: others, date, now, except: occurrence.id })
        .filter((entry) => occurrence.movedTo || entry.movedFrom);
      return taken.length ? { code: 'date_taken', message: 'Another meeting was moved onto that date', occurrenceId: taken[0].occurrenceId } : null;
    }
    return { code: 'invalid_change', message: 'Unknown schedule change' };
  },

  /**
   * The id a bonus on `date` takes: the date itself when free, else the next
   * sequence (owner ruling: a date whose id a moved-away meeting holds, or a
   * meeting date, gets a second meeting rather than a refusal).
   */
  nextSequence({ seriesId, recurrence, stored = [], date }) {
    const day = LocalDate.from(date).toString();
    const taken = new Set(stored.filter((occurrence) => occurrence.id.seriesId === seriesId && occurrence.id.date === day).map((occurrence) => occurrence.id.sequence));
    if (recurrence.produces(LocalDate.from(date))) taken.add(0);
    let sequence = 0;
    while (taken.has(sequence)) sequence += 1;
    return OccurrenceId.of(seriesId, day, sequence);
  },

  /**
   * After a meeting-day change from `since`: the open stored meetings on an
   * old-rule day that stay live (S7, owner ruling), for the admin to keep or skip.
   */
  keptOldDayDates({ recurrence, stored = [], since }) {
    const start = LocalDate.from(since);
    return stored
      .filter((occurrence) => !occurrence.isClosed && occurrence.origin === 'recurring' && !occurrence.id.sequence)
      .filter((occurrence) => LocalDate.parse(occurrence.id.date).compare(start) >= 0)
      .filter((occurrence) => !recurrence.produces(occurrence.id.date) && recurrence.matchesSupersededRule(occurrence.id.date))
      .map((occurrence) => occurrence.id)
      .sort((a, b) => a.date.localeCompare(b.date));
  },

  /**
   * When the meeting after `after` (a LocalDate, an effective date) closes: the rule's next date
   * past it, within the lookahead, or null. A launch kept for resume lives until then (H10).
   */
  followingClosesAt({ recurrence, after }) {
    const from = LocalDate.from(after).addDays(1);
    const next = recurrence.datesBetween(from, from.addDays(LOOKAHEAD_DAYS))[0];
    return next ? AgendaCalendar.closesAt(recurrence, next) : null;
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
