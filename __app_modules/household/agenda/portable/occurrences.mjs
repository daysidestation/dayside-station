/**
 * Meeting-date arithmetic for a series calendar.
 * Dates are 'YYYY-MM-DD' strings. Nothing here names a weekday as a constant:
 * the meeting day and the rollover time come from the series calendar.
 */
export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

import { SEARCH_AHEAD_MEETINGS, SEARCH_BACK_DAYS } from './agendaPolicy.mjs';

export function addDays(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10); // literal: the date part of an ISO timestamp
}

function weekdayOf(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** The local calendar date and 'HH:MM' time of an instant in a timezone. */
function localParts(now, timezone) {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = format.formatToParts(new Date(now));
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    date: `${value.year}-${value.month}-${value.day}`,
    time: `${value.hour}:${value.minute}`,
  };
}

/** The first `count` meeting dates on or after `from`. */
export function meetingDatesFrom({ calendar, from, count }) {
  const target = WEEKDAYS.indexOf(calendar.meeting_day);
  if (target < 0) {
    throw new RangeError('Unknown meeting day');
  }
  const offset = (target - weekdayOf(from) + 7) % 7; // literal: days to the weekday, within a week
  const first = addDays(from, offset);
  return Array.from({ length: count }, (_, index) => addDays(first, index * 7)); // literal: one week between weekly meetings
}

/**
 * The local date whose meeting is still running: before the rollover time,
 * yesterday's meeting is still current (a late finish).
 */
function cutoffDate(local, rollover) {
  if (local.time >= (rollover || '00:00')) {
    return local.date;
  }
  return addDays(local.date, -1);
}

/** The calendar date of an instant in a timezone, 'YYYY-MM-DD'. */
export function localDate({ now, timezone }) {
  return localParts(now, timezone).date;
}

/** Today's local date, or yesterday's before the rollover time: meetings before it have passed. */
export function rolloverDate({ now, calendar }) {
  return cutoffDate(localParts(now, calendar.timezone), calendar.rollover);
}

/**
 * The meeting the screen should offer now: the earliest unskipped meeting
 * whose effective date (held_on, else the meeting date) has not rolled over,
 * and not before `calendar.since` when the meeting day was changed. Returns { date, heldOn, isToday }.
 */
export function currentOccurrence({ now, calendar, occurrences = {} }) {
  const local = localParts(now, calendar.timezone);
  const cutoff = cutoffDate(local, calendar.rollover);
  const candidates = meetingDatesFrom({
    calendar,
    from: addDays(cutoff, -SEARCH_BACK_DAYS),
    count: SEARCH_AHEAD_MEETINGS,
  });
  for (const date of candidates) {
    const entry = occurrences[date] || {};
    // After a change of meeting day, the new day's dates before `since` were never meetings.
    if (entry.skipped || (calendar.since && date < calendar.since)) {
      continue;
    }
    const heldOn = entry.held_on || date;
    if (heldOn >= cutoff) {
      const isToday = heldOn === local.date || heldOn === cutoff;
      return { date, heldOn, isToday };
    }
  }
  throw new RangeError('No upcoming occurrence');
}
