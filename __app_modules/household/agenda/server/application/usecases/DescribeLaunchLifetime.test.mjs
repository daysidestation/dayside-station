import { describe, it, expect } from 'vitest';
import { DescribeLaunchLifetime } from './DescribeLaunchLifetime.mjs';
import { memoryOccurrences, fixedSchedule } from '../../testing/occurrenceFakes.mjs';
import { Occurrence } from '../../domain/entities/Occurrence.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';
import { LocalDate } from '../../domain/value-objects/LocalDate.mjs';

const recurrence = { timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: 'sunday', since: '2030-01-06' }] };
const occurrenceId = OccurrenceId.of('series-a', '2030-01-06');

describe('DescribeLaunchLifetime (H10)', () => {
  it('an open date: not closed, the next meeting rolls over a week later, no resume by default', async () => {
    const lifetime = new DescribeLaunchLifetime({ occurrences: memoryOccurrences(), schedule: fixedSchedule({ recurrence }) });
    expect(await lifetime.execute({ householdId: 'home', occurrenceId })).toEqual({
      closedAt: null, nextRolloverAt: new Date('2030-01-14T03:00:00Z'), resumeAcrossOccurrences: false,
    });
  });

  it('a closed date reports when it closed, and the series says whether it resumes across meetings', async () => {
    const occurrences = memoryOccurrences();
    const occurrence = Occurrence.planned(occurrenceId);
    occurrence.close('lapsed', { at: new Date('2030-01-07T03:00:00Z'), on: LocalDate.parse('2030-01-07') });
    occurrences.put(occurrence);
    const lifetime = new DescribeLaunchLifetime({ occurrences, schedule: fixedSchedule({ recurrence }), resumeAcross: async ({ seriesId }) => seriesId === 'series-a' });
    expect(await lifetime.execute({ householdId: 'home', occurrenceId })).toEqual({
      closedAt: new Date('2030-01-07T03:00:00Z'), nextRolloverAt: new Date('2030-01-14T03:00:00Z'), resumeAcrossOccurrences: true,
    });
  });

  it('a series with no schedule has no next rollover', async () => {
    const lifetime = new DescribeLaunchLifetime({ occurrences: memoryOccurrences(), schedule: { read: async () => null } });
    expect((await lifetime.execute({ householdId: 'home', occurrenceId })).nextRolloverAt).toBeNull();
  });
});
