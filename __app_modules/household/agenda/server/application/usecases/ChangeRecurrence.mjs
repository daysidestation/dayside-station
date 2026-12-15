/**
 * Changes when a series meets from a future date (S7; replaces O3). It writes
 * only the Series: a new weekly rule with `since` after today, journaled like
 * any command, so undo removes it while it is not yet in force. Nothing stored
 * is rewritten: past closed dates stay as they were, and a date on the old day
 * after `since` that has something stored for it stays live. Those kept dates
 * are returned as diagnostics, for the admin to keep or skip (owner ruling).
 */
import { AgendaCalendar } from '../../domain/services/AgendaCalendar.mjs';
import { LocalDate } from '../../domain/value-objects/LocalDate.mjs';
import { isSeriesRepository } from '../ports/ISeriesRepository.mjs';
import { isOccurrenceRepository } from '../ports/IOccurrenceRepository.mjs';

export class ChangeRecurrence {
  constructor({ series, occurrences, serialization, applyCommands }) {
    if (!isSeriesRepository(series) || !isOccurrenceRepository(occurrences)
      || typeof serialization?.run !== 'function' || typeof applyCommands?.applyWithin !== 'function') {
      throw new Error('ChangeRecurrence dependencies required');
    }
    Object.assign(this, { series, occurrences, serialization, applyCommands });
  }

  /** `{householdId, seriesId, opId, rule: {frequency, day}, since}` → the op's result plus `diagnostics`. */
  execute({ householdId, seriesId, opId, rule, since }) {
    return this.serialization.run({ householdId, seriesId }, async () => {
      const out = await this.applyCommands.applyWithin({
        householdId, seriesId, opId, commands: [{ aggregate: 'series', type: 'changeRecurrence', rule, since }],
      });
      const series = await this.series.get({ householdId, seriesId });
      const stored = await this.occurrences.listOpen({ householdId, seriesId });
      const kept = AgendaCalendar.keptOldDayDates({ recurrence: series.recurrence, stored, since: LocalDate.from(since) });
      return { ...out, diagnostics: kept.map((id) => ({ code: 'kept_old_day', occurrenceId: id.toString(), date: id.date })) };
    });
  }
}
