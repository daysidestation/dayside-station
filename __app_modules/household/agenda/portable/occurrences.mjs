import { SEARCH_AHEAD_MEETINGS, SEARCH_BACK_DAYS } from './agendaPolicy.mjs';
import { addDays, localParts, cutoffDate, meetingDatesFrom } from '../../../../__capabilities/series-planning/portable/planner.mjs';
export { WEEKDAYS, addDays, meetingDatesFrom, localDate, rolloverDate } from '../../../../__capabilities/series-planning/portable/planner.mjs';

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
