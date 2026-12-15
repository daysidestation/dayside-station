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
 * `(commands, {householdId, seriesId}) → Promise<void>` over the series
 * repository, the occurrence repository (for skipped dates) and the clock.
 */
import { OccurrenceId } from '../domain/ids.mjs';
import { LocalDate } from '../domain/value-objects/LocalDate.mjs';
import { rolloverDate } from '../../portable/occurrences.mjs';

const SEARCH_DAYS = 400;

export function meetingDayCheck({ series, occurrences, clock = () => new Date() }) {
  return async (commands, { householdId, seriesId }) => {
    const changes = commands.filter((command) => command?.type === 'changeRecurrence');
    if (!changes.length) return;
    const aggregate = await series.get({ householdId, seriesId });
    const recurrence = aggregate.recurrence;
    const today = rolloverDate({ now: clock(), calendar: { timezone: recurrence.timezone, rollover: recurrence.rolloverTime } });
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
