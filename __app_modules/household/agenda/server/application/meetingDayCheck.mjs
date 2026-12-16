/**
 * Phase 10's rule for a change of meeting day made as a series command
 * (`changeRecurrence`), while the planner, the list writer and the hold still
 * read the program shape (until Phase 10's second PR). That shape knows one
 * meeting day and the date it starts (`since`): a meeting on the old day
 * still to come before `since` cannot be shown. The meetings the change
 * moves (from the first old-day meeting after the open floor, the legacy
 * `from`, when `since` is the legacy `first`: meetingDayCarry) are carried and
 * skipped on the old day; a later `since` leaves earlier old-day meetings in
 * place, and a change made while one of those is still to come is refused
 * `meeting_day_not_yet`, naming that date. A skipped meeting is no meeting.
 * `since` must also be after today (the recurrence refuses it otherwise).
 *
 * The same holds once the day has changed: an `unskip` of an old-day date
 * still to come before the new day's `since` would put a meeting there again,
 * so it is refused `meeting_day_not_yet` too, and so is an undo whose
 * inverses would (the route checks an undo's inverses the same way). Only the
 * undo route may exempt its own unskips, when its inverses restore the
 * recurrence (`{undo: true}`); a posted `restoreRecurrence` is refused there.
 *
 * `(commands, {householdId, seriesId}) → Promise<void>` over the series
 * repository, the occurrence repository (for skipped dates) and the clock.
 */
import { OccurrenceId } from '../domain/ids.mjs';
import { LocalDate } from '../domain/value-objects/LocalDate.mjs';
import { rolloverDate } from '../../portable/occurrences.mjs';
import { beforeNewDay, carryPlan } from './meetingDayCarry.mjs';
import { MEETING_DAY_SEARCH_DAYS } from '../domain/agendaPolicy.mjs';


export function meetingDayCheck({ series, occurrences, clock = () => new Date() }) {
  return async (commands, { householdId, seriesId }, { undo = false } = {}) => {
    const changes = commands.filter((command) => command?.type === 'changeRecurrence');
    // An undo (the undo route says so) that restores the recurrence puts the old day back with its dates: its
    // unskips are its own. Never inferred from the commands alone.
    const restores = undo === true && commands.some((command) => command?.type === 'restoreRecurrence');
    const unskips = restores ? [] : commands.filter((command) => command?.type === 'unskip' && typeof command.aggregate === 'string' && command.aggregate !== 'series');
    if (!changes.length && !unskips.length) return;
    // An unskip posted with a change of day could put an old-day meeting back before the new one starts.
    if (!undo && changes.length && unskips.length) {
      throw Object.assign(new Error('Change the meeting day on its own, then unskip a date'), {
        code: 'meeting_day_not_yet', field: 'aggregate', value: unskips[0].aggregate,
      });
    }
    const aggregate = await series.get({ householdId, seriesId });
    const recurrence = aggregate.recurrence;
    const today = rolloverDate({ now: clock(), calendar: { timezone: recurrence.timezone, rollover: recurrence.rolloverTime } });
    for (const command of unskips) {
      const id = OccurrenceId.parse(command.aggregate, { seriesId });
      if (id.sequence || !beforeNewDay(recurrence, id.date, today)) continue;
      const since = recurrence.toPlain().rules.at(-1).since;
      throw Object.assign(new Error(`The meeting day changes on ${since}: ${id.date} is on the old day`), {
        code: 'meeting_day_not_yet', field: 'aggregate', value: id.date,
      });
    }
    for (const command of changes) {
      const since = typeof command.since === 'string' ? command.since : null;
      if (!since || since <= today) continue;
      const plan = await carryPlan({ recurrence, occurrences, householdId, seriesId, since, newDay: command.rule?.day, now: clock() });
      // Tonight's meeting on the old day is never carried away, launched or not (the legacy `meeting_tonight`).
      if (plan && plan.moveFrom <= today && recurrence.produces(today)) {
        const tonight = await occurrences.get({ householdId, occurrenceId: OccurrenceId.of(seriesId, today) });
        if (tonight.status !== 'skipped' && !tonight.isClosed) {
          throw Object.assign(new Error('The meeting is tonight; change the day once it is over'), { code: 'meeting_tonight', field: 'since', value: today });
        }
      }
      // The old-day meetings from `moveFrom` on move with the day; any before it must have been held or skipped.
      const until = plan ? plan.moveFrom : since;
      let date = LocalDate.parse(today);
      for (let step = 0; step < MEETING_DAY_SEARCH_DAYS && date.toString() < until; step += 1, date = date.addDays(1)) {
        if (!recurrence.produces(date.toString())) continue;
        const stored = await occurrences.get({ householdId, occurrenceId: OccurrenceId.of(seriesId, date.toString()) });
        if (stored.status === 'skipped' || stored.isClosed) continue;
        throw Object.assign(new Error(`The meeting on ${date} is still on the old day: change the day from the day after it`), {
          code: 'meeting_day_not_yet', field: 'since', value: date.toString(),
        });
      }
    }
  };
}
