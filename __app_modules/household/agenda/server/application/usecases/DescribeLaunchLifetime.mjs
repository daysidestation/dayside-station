/**
 * DescribeLaunchLifetime: what the launch context needs to know about an occurrence to keep its
 * launches as long as they are useful (H10), and no longer:
 *   - `closedAt`: when the occurrence closed (null while it is open);
 *   - `nextRolloverAt`: when the series' next meeting after it closes (null when none is ahead);
 *   - `resumeAcrossOccurrences`: whether its series resumes an item's launch across meetings.
 * Read only. A series with no schedule (still on weekly plans) has no next rollover.
 */
import { AgendaCalendar } from '../../domain/services/AgendaCalendar.mjs';
import { isOccurrenceRepository } from '../ports/IOccurrenceRepository.mjs';
import { isSeriesSchedule } from '../ports/ISeriesSchedule.mjs';

export class DescribeLaunchLifetime {
  /** `resumeAcross({householdId, seriesId}) → boolean` reads the series' setting. */
  constructor({ occurrences, schedule, resumeAcross = async () => false }) {
    if (!isOccurrenceRepository(occurrences) || !isSeriesSchedule(schedule) || typeof resumeAcross !== 'function') {
      throw new Error('DescribeLaunchLifetime dependencies required');
    }
    Object.assign(this, { occurrences, schedule, resumeAcross });
  }

  async execute({ householdId, occurrenceId }) {
    const occurrence = await this.occurrences.get({ householdId, occurrenceId });
    const closed = occurrence.closed;
    const schedule = await this.schedule.read({ householdId, seriesId: occurrenceId.seriesId });
    const nextRolloverAt = schedule?.recurrence
      ? AgendaCalendar.followingClosesAt({ recurrence: schedule.recurrence, after: occurrence.effectiveDate })
      : null;
    return {
      closedAt: closed?.at ? new Date(closed.at) : null,
      nextRolloverAt,
      resumeAcrossOccurrences: await this.resumeAcross({ householdId, seriesId: occurrenceId.seriesId }) === true,
    };
  }
}
