/**
 * ISeriesSchedule over the program files (interim, until the Series aggregate
 * of Phase 8): the recurrence from the series calendar (as the program records
 * a meeting-day change), and the planner's per-date skips and moves from the
 * program's `occurrences`. `heldThrough` is the last date `history.yml` holds
 * (a skipped date aside, as the planner reads it). A series still on weekly
 * plans has no schedule.
 */
import { Recurrence } from '../../domain/value-objects/Recurrence.mjs';
import { programCalendar } from '../../../portable/meetingDay.mjs';

const PROGRAM_SERIES = 'agenda-series/v2';
const MIDNIGHT = '00:00';

export class WrittenListSchedule {
  constructor({ store }) {
    if (typeof store?.readSeries !== 'function' || typeof store?.readProgram !== 'function' || typeof store?.readHistory !== 'function') throw new Error('Program store required');
    this.store = store;
  }

  async read({ householdId, seriesId }) {
    const ids = { householdId, seriesId };
    const series = (await this.store.readSeries(ids))?.document;
    if (series?.schema !== PROGRAM_SERIES) return null;
    const program = (await this.store.readProgram(ids))?.document;
    if (!program) return null;
    const calendar = programCalendar(series.calendar, program);
    const recurrence = Recurrence.from({
      timezone: calendar.timezone,
      rolloverTime: calendar.rollover || MIDNIGHT,
      rules: [{ frequency: calendar.frequency, day: calendar.meeting_day, since: calendar.since ?? null }],
    });
    const facts = new Map();
    for (const [date, entry] of Object.entries(program.occurrences || {})) {
      if (!entry) continue;
      facts.set(date, { skipped: entry.skipped === true, movedTo: entry.held_on && entry.held_on !== date ? entry.held_on : null });
    }
    const history = await this.store.readHistory(ids);
    const heldThrough = Object.keys(history?.held ?? {}).filter((date) => !facts.get(date)?.skipped).sort().at(-1) ?? null;
    return { active: series.status === 'active', recurrence, facts, heldThrough };
  }
}
