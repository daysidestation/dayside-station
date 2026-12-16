/**
 * Records on an open occurrence that one of its items was launched (the first
 * launch's instant, `launchedAt`), so closing it holds the date even after the
 * launch records are gone (decision: hold only if launched). It handles the
 * launch context's `ItemLaunched`; until Phase 9 the launch ledger reports a
 * ready launch here. A launch reported after the date closed changes nothing.
 * One save of one aggregate at the version read; a save that lost a race reads
 * again once.
 */
import { isOccurrenceRepository } from '../ports/IOccurrenceRepository.mjs';
import { isClock } from '../ports/IClock.mjs';
import { LAUNCH_MARK_ATTEMPTS } from '../../domain/agendaPolicy.mjs';


export class MarkOccurrenceLaunched {
  constructor({ occurrences, clock, logger = console, serialization }) {
    if (!isOccurrenceRepository(occurrences) || !isClock(clock) || typeof serialization?.run !== 'function') {
      throw new Error('MarkOccurrenceLaunched dependencies required');
    }
    Object.assign(this, { occurrences, clock, logger, serialization });
  }

  /** `{householdId, occurrenceId, at?}` → `{marked, closed?}`. */
  execute({ householdId, occurrenceId, at = null }) {
    const instant = at ?? this.clock();
    return this.serialization.run({ householdId, seriesId: occurrenceId.seriesId }, () => this.mark({ householdId, occurrenceId, at: instant }));
  }

  async mark({ householdId, occurrenceId, at }) {
    const fields = { seriesId: occurrenceId.seriesId, occurrenceId: occurrenceId.toString() };
    for (let attempt = 1; ; attempt += 1) {
      const occurrence = await this.occurrences.get({ householdId, occurrenceId });
      if (occurrence.isClosed) {
        this.logger.warn?.('agenda.occurrence.launched_after_close', { ...fields, status: occurrence.status });
        return { marked: false, closed: true };
      }
      if (!occurrence.markLaunched(at)) return { marked: false };
      try {
        await this.occurrences.save({ householdId, occurrence, expectedVersion: occurrence.version });
      } catch (error) {
        if (error.code === 'stale_version' && attempt < LAUNCH_MARK_ATTEMPTS) continue;
        throw error;
      }
      this.logger.info?.('agenda.occurrence.launched', { ...fields, at: at.toISOString() });
      return { marked: true };
    }
  }
}
