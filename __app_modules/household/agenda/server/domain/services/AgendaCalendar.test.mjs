import { describe, expect, it } from 'vitest';
import { AgendaCalendar } from './AgendaCalendar.mjs';
import { Recurrence } from '../value-objects/Recurrence.mjs';
import { Occurrence } from '../entities/Occurrence.mjs';
import { OccurrenceId } from '../ids.mjs';
import { LocalDate } from '../value-objects/LocalDate.mjs';
import { WEEKDAYS } from '../../../portable/occurrences.mjs';

// 2030-01-06 is the first weekday of the enum; the rule names it from there.
const DAY = WEEKDAYS[LocalDate.parse('2030-01-06').weekdayIndex()];
const recurrence = Recurrence.from({ timezone: 'America/Los_Angeles', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: DAY, since: '2029-12-01' }] });
const id = (date) => OccurrenceId.of('series-a', date);
const dates = (entries) => entries.map((entry) => entry.occurrenceId.toString());

describe('Recurrence', () => {
  it('refuses an unknown day, frequency or time', () => {
    const base = { timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: DAY }] };
    expect(() => Recurrence.from({ ...base, rules: [{ frequency: 'weekly', day: 'someday' }] })).toThrow(expect.objectContaining({ code: 'invalid_recurrence' }));
    expect(() => Recurrence.from({ ...base, rules: [{ frequency: 'daily', day: DAY }] })).toThrow(expect.objectContaining({ code: 'invalid_recurrence' }));
    expect(() => Recurrence.from({ ...base, rolloverTime: '25:00' })).toThrow(expect.objectContaining({ code: 'invalid_recurrence' }));
  });

  it('a later rule takes over from its since', () => {
    const changed = Recurrence.from({
      timezone: 'UTC', rolloverTime: '03:00',
      rules: [{ frequency: 'weekly', day: WEEKDAYS[1] }, { frequency: 'weekly', day: DAY, since: '2030-01-06' }],
    });
    expect(changed.datesBetween(LocalDate.parse('2029-12-30'), LocalDate.parse('2030-01-14')).map(String)).toEqual(['2029-12-31', '2030-01-06', '2030-01-13']);
  });
});

describe('AgendaCalendar closing', () => {
  it('a date closes at the rollover the morning after it meets', () => {
    expect(AgendaCalendar.closesAt(recurrence, LocalDate.parse('2030-01-06')).toISOString()).toBe('2030-01-07T11:00:00.000Z');
  });

  it('due: recurring dates after the last closed one whose rollover has passed', () => {
    const now = new Date('2030-01-14T12:00:00Z');
    const due = AgendaCalendar.due({ seriesId: 'series-a', recurrence, stored: [], after: LocalDate.parse('2029-12-30'), now });
    expect(dates(due)).toEqual(['series-a/2030-01-06', 'series-a/2030-01-13']);
    expect(due[0]).toMatchObject({ origin: 'recurring', state: 'planned' });
    expect(due[0].closesAt.toISOString()).toBe('2030-01-07T11:00:00.000Z');
  });

  it('at 17:00 local on meeting day nothing of that day is due', () => {
    const due = AgendaCalendar.due({ seriesId: 'series-a', recurrence, stored: [], after: LocalDate.parse('2029-12-30'), now: new Date('2030-01-07T01:00:00Z') });
    expect(dates(due)).toEqual([]);
  });

  it('a closed stored date is never due again; a moved one closes from where it moved', () => {
    const closed = Occurrence.planned(id('2030-01-06'));
    closed.close('lapsed', { at: new Date('2030-01-07T11:00:00Z'), on: LocalDate.parse('2030-01-07') });
    const moved = Occurrence.planned(id('2030-01-13'));
    moved.move(LocalDate.parse('2030-01-15'));
    const before = AgendaCalendar.due({ seriesId: 'series-a', recurrence, stored: [closed, moved], after: LocalDate.parse('2029-12-30'), now: new Date('2030-01-15T12:00:00Z') });
    expect(dates(before)).toEqual([]);
    const after = AgendaCalendar.due({ seriesId: 'series-a', recurrence, stored: [closed, moved], after: LocalDate.parse('2029-12-30'), now: new Date('2030-01-16T11:00:00Z') });
    expect(dates(after)).toEqual(['series-a/2030-01-13']);
    expect(after[0].effectiveDate.toString()).toBe('2030-01-15');
    expect(after[0].movedFrom.toString()).toBe('2030-01-13');
  });

  it('with nothing closed and no rule start, only stored dates can be due', () => {
    const open = Recurrence.from({ timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: DAY }] });
    const extra = Occurrence.planned(id('2030-01-08'), { origin: 'extra' });
    const due = AgendaCalendar.due({ seriesId: 'series-a', recurrence: open, stored: [extra], after: null, now: new Date('2030-01-20T00:00:00Z') });
    expect(dates(due)).toEqual(['series-a/2030-01-08']);
  });

  it('the next close is the earliest rollover still ahead', () => {
    const next = AgendaCalendar.nextClosesAt({ seriesId: 'series-a', recurrence, stored: [], now: new Date('2030-01-07T01:00:00Z') });
    expect(next.toISOString()).toBe('2030-01-07T11:00:00.000Z');
    const moved = Occurrence.planned(id('2030-01-13'));
    moved.move(LocalDate.parse('2030-01-09'));
    expect(AgendaCalendar.nextClosesAt({ seriesId: 'series-a', recurrence, stored: [moved], now: new Date('2030-01-07T12:00:00Z') }).toISOString()).toBe('2030-01-10T11:00:00.000Z');
  });
});
