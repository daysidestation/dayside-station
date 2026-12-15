import { describe, expect, it } from 'vitest';
import { CompareHeldValues } from './CompareHeldValues.mjs';
import { Occurrence } from '../../domain/entities/Occurrence.mjs';
import { HeldRecord } from '../../domain/entities/HeldRecord.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';
import { LocalDate } from '../../domain/value-objects/LocalDate.mjs';
import { memoryOccurrences, recordingLogger } from '../../testing/occurrenceFakes.mjs';

const ids = { householdId: 'home', seriesId: 'series-a' };

function held(date, played) {
  const occurrence = Occurrence.planned(OccurrenceId.of('series-a', date));
  occurrence.markLaunched(new Date(`${date}T20:00:00Z`));
  occurrence.close('held', {
    at: new Date(`${date}T23:00:00Z`), on: LocalDate.parse(date),
    snapshot: HeldRecord.from({ heldAt: `${date}T23:00:00Z`, heldOn: date, items: [], participants: [], played }),
  });
  return occurrence;
}

function rig() {
  const occurrences = memoryOccurrences();
  const logger = recordingLogger();
  return { occurrences, logger, compare: new CompareHeldValues({ occurrences, logger }) };
}

describe('CompareHeldValues', () => {
  it('the same held values log no diff', async () => {
    const { occurrences, logger, compare } = rig();
    occurrences.put(held('2030-01-06', { 'item-a': { value: 'song:1', cursor: 'song:1' } }));
    occurrences.put(held('2030-01-13', { 'item-a': { value: 'song:2', cursor: 'song:2' }, 'item-b': { value: 'video:1', cursor: 'video:1' } }));
    const result = await compare.execute({ ...ids, legacy: { 'item-a': 'song:2', 'item-b': 'video:1' } });
    expect(result).toEqual({ same: true, missing: [], extra: [], changed: [], heldOnlyInLegacy: [], heldOnlyInClosed: [] });
    expect(logger.events('agenda.held.diff')).toEqual([]);
  });

  it('a date the old files hold but the occurrence lapsed shows as a diff, logged once', async () => {
    const { occurrences, logger, compare } = rig();
    occurrences.put(held('2030-01-06', { 'item-a': { value: 'song:1', cursor: 'song:1' } }));
    const lapsed = Occurrence.planned(OccurrenceId.of('series-a', '2030-01-13'));
    lapsed.close('lapsed', { at: new Date('2030-01-14T03:00:00Z'), on: LocalDate.parse('2030-01-14') });
    occurrences.put(lapsed);
    const legacy = { 'item-a': 'song:2', 'item-c': 'x:1' };
    const result = await compare.execute({ ...ids, legacy: { ...legacy, 'item-d': undefined } });
    expect(result).toMatchObject({ same: false, missing: ['item-c'], extra: [], changed: [{ itemId: 'item-a', legacy: 'song:2', closed: 'song:1' }] });
    await compare.execute({ ...ids, legacy });
    const lines = logger.events('agenda.held.diff');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 'warn', data: { seriesId: 'series-a', missing: ['item-c'], extra: [], changed: [{ itemId: 'item-a', legacy: 'song:2', closed: 'song:1' }], heldDates: ['2030-01-06'] } });
  });

  it('a value only the occurrences hold is extra', async () => {
    const { occurrences, compare } = rig();
    occurrences.put(held('2030-01-06', { 'item-a': { value: 'song:1', cursor: 'song:1' } }));
    expect(await compare.execute({ ...ids, legacy: {} })).toMatchObject({ same: false, extra: ['item-a'] });
  });

  it('a lapsed date the old history holds is a diff even when every latest value agrees', async () => {
    const { occurrences, logger, compare } = rig();
    occurrences.put(held('2030-01-06', { 'item-a': { value: 'song:1', cursor: 'song:1' } }));
    // The 13th played the same values again, but lapsed in the new files: the latest values hide it.
    const lapsed = Occurrence.planned(OccurrenceId.of('series-a', '2030-01-13'));
    lapsed.close('lapsed', { at: new Date('2030-01-14T03:00:00Z'), on: LocalDate.parse('2030-01-14') });
    occurrences.put(lapsed);
    occurrences.put(held('2030-01-27', { 'item-a': { value: 'song:1', cursor: 'song:1' } }));
    const result = await compare.execute({ ...ids, legacy: { 'item-a': 'song:1' }, legacyHeldDates: ['2030-01-06', '2030-01-13', '2030-01-20'] });
    expect(result).toEqual({
      same: false, missing: [], extra: [], changed: [], heldOnlyInLegacy: ['2030-01-13', '2030-01-20'], heldOnlyInClosed: ['2030-01-27'],
    });
    expect(logger.events('agenda.held.diff')[0].data).toMatchObject({ heldOnlyInLegacy: ['2030-01-13', '2030-01-20'], heldOnlyInClosed: ['2030-01-27'] });
  });

  it('a date still closing (open, with a launch) is not a diff yet', async () => {
    const { occurrences, logger, compare } = rig();
    occurrences.put(held('2030-01-06', { 'item-a': { value: 'song:1', cursor: 'song:1' } }));
    const closing = Occurrence.planned(OccurrenceId.of('series-a', '2030-01-13'));
    closing.markLaunched(new Date('2030-01-13T20:00:00Z'));
    occurrences.put(closing);
    const result = await compare.execute({ ...ids, legacy: { 'item-a': 'song:1' }, legacyHeldDates: ['2030-01-06', '2030-01-13'] });
    expect(result.same).toBe(true);
    expect(logger.events('agenda.held.diff')).toEqual([]);
  });

  it('a clean series logs same on its first comparison, once a household day, and again the next day', async () => {
    const occurrences = memoryOccurrences();
    const logger = recordingLogger();
    const clock = { now: new Date('2030-01-07T18:00:00Z') };
    const compare = new CompareHeldValues({ occurrences, logger, clock: () => clock.now, timezone: 'America/Los_Angeles' });
    occurrences.put(held('2030-01-06', { 'item-a': { value: 'song:1', cursor: 'song:1' } }));
    const input = { ...ids, legacy: { 'item-a': 'song:1' }, legacyHeldDates: ['2030-01-06'] };
    await compare.execute(input);
    await compare.execute(input);
    expect(logger.events('agenda.held.same').map((line) => line.data)).toEqual([{ seriesId: 'series-a', day: '2030-01-07' }]);
    // 04:00 UTC on the 8th is still the 7th in the household's zone.
    clock.now = new Date('2030-01-08T04:00:00Z');
    await compare.execute(input);
    expect(logger.events('agenda.held.same')).toHaveLength(1);
    clock.now = new Date('2030-01-08T18:00:00Z');
    await compare.execute(input);
    expect(logger.events('agenda.held.same').map((line) => line.data.day)).toEqual(['2030-01-07', '2030-01-08']);
    expect(logger.events('agenda.held.diff')).toEqual([]);
  });

  it('a diff that clears logs same at once, and a diff that returns logs again', async () => {
    const occurrences = memoryOccurrences();
    const logger = recordingLogger();
    const compare = new CompareHeldValues({ occurrences, logger, clock: () => new Date('2030-01-07T18:00:00Z') });
    occurrences.put(held('2030-01-06', { 'item-a': { value: 'song:1', cursor: 'song:1' } }));
    await compare.execute({ ...ids, legacy: { 'item-a': 'song:2' } });
    await compare.execute({ ...ids, legacy: { 'item-a': 'song:1' } });
    await compare.execute({ ...ids, legacy: { 'item-a': 'song:2' } });
    expect(logger.events('agenda.held.diff')).toHaveLength(2);
    expect(logger.events('agenda.held.same')).toHaveLength(1);
  });
});
