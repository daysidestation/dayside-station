/**
 * The register of conditions: when an entry of a query, or an item of a menu, stands.
 *
 *   needs(condition) -> Ask[]                            what has to be known first
 *   holds(condition, moment, facts) -> { holds, until? } `until`: when the answer may change, a Date
 *   problem(condition) -> string | null                  what is wrong with its words, for whoever wrote them
 *   usable(condition) -> boolean                         false: nothing in it can be used
 *
 * A new condition is one more handler. Who asks decides what an unusable one means: an
 * entry of a query does not stand, a menu's item stays (ListVisibility).
 *
 * @module content-catalog/domain/queries/conditions
 */
import { inSeason, onDate, onWeekday } from '#shared/calendar/calendarConditions.mjs';
import { NAMED_SEASONS, anchorDay, localDay } from '#shared/calendar/seasonCalendar.mjs';
import { dayStart } from '#shared/calendar/periods.mjs';
import { daysIn } from '../services/dayWords.mjs';

/** The first of `texts` that is no day of the year, or null. */
const unreadable = (texts) => texts.find((text) => { try { anchorDay(text, 2000); return false; } catch { return true; } }) ?? null;

const seasonOf = ({ season, from, to }) => {
  if (season == null) return { from, to };
  const name = String(season).toLowerCase();
  return Object.hasOwn(NAMED_SEASONS, name) ? NAMED_SEASONS[name] : null;
};

/** An answer of the calendar, with the moment at which its last day is over. */
function onCalendar(answer) {
  return (condition, { now, timeZone }) => {
    const { holds, last } = answer(condition, localDay(now, timeZone));
    return { holds, ...(last !== null && { until: dayStart(last + 1, timeZone) }) };
  };
}

const HANDLERS = {
  days: {
    problem({ days }) {
      const { keys, unknown } = daysIn(days);
      if (unknown.length) return `days: "${unknown[0]}" is not a day`;
      return keys.length ? null : 'days: names no day';
    },
    // A word nobody knows counts for nothing beside one that is a day.
    usable: ({ days }) => daysIn(days).keys.length > 0,
    holds: onCalendar(({ days }, today) => onWeekday(daysIn(days).keys, today)),
  },
  dates: {
    problem({ dates }) {
      if (!Array.isArray(dates) || !dates.length) return 'dates: names no date';
      const odd = unreadable(dates);
      return odd === null ? null : `dates: "${odd}" is not a date`;
    },
    holds: onCalendar(({ dates }, today) => onDate(dates, today)),
  },
  season: {
    problem(condition) {
      const span = seasonOf(condition);
      if (!span) return `season: "${condition.season}" is not a season`;
      const odd = unreadable([span.from, span.to]);
      return odd === null ? null : `season: "${odd}" is not a date`;
    },
    holds: onCalendar((condition, today) => inSeason([seasonOf(condition)], today)),
  },
};

const handlerOf = (condition) => (Object.hasOwn(HANDLERS, condition?.type ?? '') ? HANDLERS[condition.type] : null);

export const conditions = Object.freeze({
  knows: (condition) => handlerOf(condition) !== null,
  needs: (condition) => handlerOf(condition)?.needs?.(condition) ?? [],
  holds: (condition, moment, facts) => handlerOf(condition).holds(condition, moment, facts),
  usable: (condition) => {
    const handler = handlerOf(condition);
    return Boolean(handler && (handler.usable ? handler.usable(condition) : handler.problem(condition) === null));
  },
  problemOf: (condition) => {
    const handler = handlerOf(condition);
    return handler ? handler.problem(condition) : `no condition is called "${condition?.type}"`;
  },
});
