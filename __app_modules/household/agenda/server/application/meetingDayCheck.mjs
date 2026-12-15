/**
 * Phase 10's rule for a change of meeting day made as a series command
 * (`changeRecurrence`), while the planner, the list writer and the hold still
 * read the program shape (until Phase 10's second PR). That shape knows one
 * meeting day and the date it starts (`since`): a meeting on the old day
 * still to come before `since` cannot be shown. So a new day may start no
 * later than the next meeting: a change made while one is still to come on
 * the old day is refused `meeting_day_not_yet`, naming that date, and can be
 * made once it has been held. A skipped meeting is no meeting. `since` must
 * also be after today (the recurrence refuses it otherwise).
 *
 * The same holds once the day has changed: an `unskip` of an old-day date
 * still to come before the new day's `since` would put a meeting there again,
 * so it is refused `meeting_day_not_yet` too, and so is an undo whose
 * inverses would (the route checks an undo's inverses the same way).
 *
 * `(commands, {householdId, seriesId}) → Promise<void>` over the series
 * repository, the occurrence repository (for skipped dates) and the clock.
 */
import { OccurrenceId } from '../domain/ids.mjs';
import { LocalDate } from '../domain/value-objects/LocalDate.mjs';
import { rolloverDate } from '../../portable/occurrences.mjs';
import { beforeNewDay } from './meetingDayCarry.mjs';

const SEARCH_DAYS = 400;

export function meetingDayCheck({ series, occurrences, clock = () => new Date() }) {
  return async (commands, { householdId, seriesId }) => {
    const changes = commands.filter((command) => command?.type === 'changeRecurrence');
    const unskips = commands.filter((command) => command?.type === 'unskip' && typeof command.aggregate === 'string' && command.aggregate !== 'series');
    if (!changes.length && !unskips.length) return;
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
      let date = LocalDate.parse(today);
      for (let step = 0; step < SEARCH_DAYS && date.toString() < since; step += 1, date = date.addDays(1)) {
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
