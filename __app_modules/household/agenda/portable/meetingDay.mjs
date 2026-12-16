/**
 * Moving a series to another meeting day. Shared by the server (which applies
 * it) and the planner (which previews it).
 *
 * The rule: the new current meeting is the first date on the new day on or
 * after today (today being yesterday until the rollover time) and after the
 * last held meeting, and every date from the current meeting on moves by the
 * same number of days. So the next meeting becomes the nearest upcoming date
 * on the new day, and each later week keeps its place in the order. A shift
 * of more than six days either way is refused. Dates before the current
 * meeting (held meetings) do not move.
 *
 * The program records the day it was moved to (`program.meeting_day`:
 * { day, since }) in the same write as its moved dates, so a change
 * interrupted before the series calendar was written is finished, never repeated.
 */
import { WEEKDAYS, addDays, currentOccurrence, rolloverDate } from './occurrences.mjs';
import { MEETING_DAY_MAX_SHIFT } from './agendaPolicy.mjs';

/** A day in milliseconds. */
export const DAY_MS = 24 * 60 * 60 * 1000; // literal: a unit
const WEEK = 7; // literal: a unit

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

function weekdayIndex(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** The first date on or after `date` that falls on weekday `day` (0 = first of WEEKDAYS). */
function onOrAfter(date, day) {
  return addDays(date, (day - weekdayIndex(date) + WEEK) % WEEK);
}

/** The last date on or before `date` that falls on weekday `day`. */
function onOrBefore(date, day) {
  return addDays(date, -((weekdayIndex(date) - day + WEEK) % WEEK));
}

/** The current meeting as if nothing were skipped: dates before it have passed. */
export function openFromDate({ now, calendar, occurrences = {} }) {
  const unskipped = {};
  for (const [date, entry] of Object.entries(occurrences)) {
    unskipped[date] = { ...entry, skipped: false };
  }
  return currentOccurrence({ now, calendar, occurrences: unskipped }).date;
}

/**
 * The series calendar as the program records it: a program moved to another
 * day whose series calendar was not written yet meets on the program's day.
 */
export function programCalendar(calendar, program) {
  const recorded = program?.meeting_day;
  if (!recorded || (recorded.day === calendar.meeting_day && recorded.since === calendar.since)) {
    return calendar;
  }
  return { ...calendar, meeting_day: recorded.day, since: recorded.since };
}

/**
 * What moving to `meetingDay` would do now:
 *   { from, first, shift, current, tonight, unchanged, tooFar }
 * `from` is the first meeting date that moves (the current meeting, counting
 * a skipped one), `first` the date it moves to, `shift` the days every moving
 * date moves by. `tonight` is true while the current meeting is being held,
 * when the day must not change. `lastHeld` is the last held meeting date:
 * `first` is always after it. `tooFar` marks a shift over six days.
 */
export function meetingDayChange({ now, calendar, occurrences = {}, meetingDay, lastHeld = null }) {
  const day = WEEKDAYS.indexOf(meetingDay);
  if (day < 0) {
    fail('invalid_request', 'Unknown meeting day');
  }
  const current = currentOccurrence({ now, calendar, occurrences });
  const from = openFromDate({ now, calendar, occurrences });
  const today = rolloverDate({ now, calendar });
  const afterHeld = lastHeld ? addDays(lastHeld, 1) : today;
  const first = onOrAfter(afterHeld > today ? afterHeld : today, day);
  const shift = daysBetween(from, first);
  return {
    from,
    first,
    shift,
    tooFar: Math.abs(shift) > MEETING_DAY_MAX_SHIFT,
    current,
    tonight: Boolean(current.isToday),
    unchanged: meetingDay === calendar.meeting_day,
  };
}

/* ---------- moving the program's dates ---------- */

/**
 * The date mappers for one change. `oldDay` is the weekday index the series
 * met on. A point date (a cell, a one-date list entry, an unusual date) moves
 * when it is on or after `from`. A range bound moves so the range holds the
 * same meetings: a start includes the meetings on or after it, an end those
 * on or before it.
 */
function mappers({ from, shift, oldDay, dateMap }) {
  const first = addDays(from, shift);
  const record = (before, after) => {
    if (before !== after) {
      dateMap[before] = after;
    }
    return after;
  };
  const point = (date) => record(date, date >= from ? addDays(date, shift) : date);
  const start = (date) => {
    if (date >= from) {
      return record(date, addDays(onOrAfter(date, oldDay), shift));
    }
    // Every moving meeting is already inside the range: it must still start by the first new one.
    return record(date, date > first ? first : date);
  };
  const end = (date) => {
    const last = onOrBefore(date, oldDay);
    if (last >= from) {
      return record(date, addDays(last, shift));
    }
    // No moving meeting is inside the range: it must still end before the first new one.
    return record(date, date >= first ? addDays(first, -1) : date);
  };
  return { point, start, end };
}

/** A map keyed by date with its keys moved; two entries landing on one date are refused. */
function moveKeys(map, point) {
  const moved = {};
  const entries = Object.entries(map).map(([date, value]) => [point(date), value]);
  for (const [date, value] of entries) {
    if (Object.hasOwn(moved, date)) {
      fail('date_conflict', `Two entries would fall on ${date}`);
    }
    moved[date] = value;
  }
  return Object.fromEntries(Object.entries(moved).sort(([a], [b]) => a.localeCompare(b)));
}

function moveList(dates, point) {
  return [...new Set(dates.map(point))].sort();
}

function moveRow(row, map) {
  const next = structuredClone(row);
  if (next.span) {
    next.span.from = map.start(next.span.from);
    if (next.span.until) {
      next.span.until = map.end(next.span.until);
    }
  }
  if (next.off_from) {
    next.off_from = map.start(next.off_from);
  }
  for (const key of ['on', 'off']) {
    if (Array.isArray(next[key])) {
      next[key] = moveList(next[key], map.point);
    }
  }
  if (next.cells) {
    next.cells = moveKeys(next.cells, map.point);
  }
  return next;
}

/**
 * A moved meeting's `held_on` (the owner's chosen day) stays when it is still
 * within a week of the new meeting date, is dropped when it is the new
 * meeting date itself, and otherwise moves with the meeting.
 */
function moveOccurrences(occurrences, map, shift) {
  const moved = {};
  for (const [date, entry] of Object.entries(occurrences)) {
    const target = map.point(date);
    const next = { ...entry };
    if (target !== date && next.held_on) {
      const near = next.held_on > addDays(target, -WEEK) && next.held_on < addDays(target, WEEK);
      if (next.held_on === target) {
        delete next.held_on;
      } else if (!near) {
        next.held_on = addDays(next.held_on, shift);
      }
    }
    if (Object.hasOwn(moved, target)) {
      fail('date_conflict', `Two meetings would fall on ${target}`);
    }
    moved[target] = next;
  }
  return Object.fromEntries(Object.entries(moved).sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * The program with every date from `change.from` on moved to the new day.
 * Returns { program, dateMap } where dateMap is old date -> new date for each
 * date value that changed. Never mutates its input.
 */
export function moveProgramDates(program, { from, shift, oldDay }) {
  const dateMap = {};
  const day = typeof oldDay === 'string' ? WEEKDAYS.indexOf(oldDay) : oldDay;
  if (day < 0 || day > WEEK - 1) {
    fail('invalid_request', 'Unknown meeting day');
  }
  const map = mappers({ from, shift, oldDay: day, dateMap });
  const next = structuredClone(program);
  // A person's presence dates: `on` (here for those dates only) and `away` (always here but those).
  next.people = (program.people || []).map((entry) => {
    const moved = structuredClone(entry);
    for (const key of ['on', 'away']) {
      if (Array.isArray(moved[key])) {
        moved[key] = moveList(moved[key], map.point);
      }
    }
    return moved;
  });
  next.rows = Object.fromEntries(Object.entries(program.rows || {}).map(([rowId, row]) => [rowId, moveRow(row, map)]));
  next.occurrences = moveOccurrences(program.occurrences || {}, map, shift);
  const sorted = Object.fromEntries(Object.entries(dateMap).sort(([a], [b]) => a.localeCompare(b)));
  return { program: next, dateMap: sorted };
}
