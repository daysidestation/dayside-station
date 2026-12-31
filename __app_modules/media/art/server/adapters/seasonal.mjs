// seasonal.mjs — pure. A "shell" collection: instead of a query, a collection def
// may carry `seasonal:` rules that name which LEAF collection applies today, with
// a fallback outside every season. No IO; the caller supplies `now`.
//
//   seasonal:
//     timeZone: America/Los_Angeles
//     fallback: paintings
//     seasons:
//       - name: christmas
//         from: thanksgiving+1        # anchor[+N|-N days]; inclusive
//         to: epiphany                # inclusive; rolls into the next year if earlier
//         rules:                      # first match wins
//           - when: { weekdays: [sun] }
//             pick: christmas-sacred
//           - when: { dates: [12-24, 12-25, epiphany] }
//             pick: christmas-sacred
//           - rotate: [christmas-sacred, christmas-secular, winter]   # by day-of-season
//
// Anchors: `thanksgiving` (US, 4th Thu of Nov), `epiphany` (Jan 6), `christmas`
// (Dec 25), or a fixed `MM-DD`.

import { onDate, onWeekday } from '#shared/calendar/calendarConditions.mjs';
import { anchorDay, localDay, activeSeason, WEEKDAYS } from '#shared/calendar/seasonCalendar.mjs';

function ruleMatches(when = {}, today, startYear) {
  if (Array.isArray(when.weekdays)
    && !onWeekday(when.weekdays.map((w) => String(w).toLowerCase().slice(0, 3)), today).holds) return false;
  // Dates are year-less: test against the season's start year and the next one. One at a time,
  // so a date nobody can read does not undo one before it that matches.
  if (Array.isArray(when.dates) && !when.dates.some((date) => onDate([date], today, [startYear, startYear + 1]).holds)) return false;
  return true;
}

// The leaf collection key for `now`, or the shell's fallback.
export function resolveSeasonal(shell, now = new Date()) {
  const today = localDay(now, shell.timeZone || 'UTC');
  const hit = activeSeason(shell.seasons || [], today);
  if (hit) {
    for (const rule of hit.season.rules || []) {
      if (!ruleMatches(rule.when, today, hit.startYear)) continue;
      if (rule.pick) return rule.pick;
      if (Array.isArray(rule.rotate) && rule.rotate.length) {
        return rule.rotate[(today.num - hit.start) % rule.rotate.length];
      }
    }
  }
  return shell.fallback;
}

export { WEEKDAYS, anchorDay, localDay };
export default { resolveSeasonal, anchorDay, localDay };
