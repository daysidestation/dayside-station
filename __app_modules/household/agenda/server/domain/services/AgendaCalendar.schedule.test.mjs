import { describe, expect, it } from 'vitest';
import { AgendaCalendar } from './AgendaCalendar.mjs';
import { Recurrence } from '../value-objects/Recurrence.mjs';
import { Occurrence } from '../entities/Occurrence.mjs';
import { HeldRecord } from '../entities/HeldRecord.mjs';
import { OccurrenceId } from '../ids.mjs';
import { LocalDate } from '../value-objects/LocalDate.mjs';
import { WEEKDAYS } from '../../../portable/occurrences.mjs';

// Dates are generic: 2030-01-06 is the first weekday of the enum, 2030-01-08 the third.
const dayOf = (date) => WEEKDAYS[LocalDate.parse(date).weekdayIndex()];
const DAY = dayOf('2030-01-06');
const tz = 'America/Los_Angeles';
const recurrence = Recurrence.from({ timezone: tz, rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: DAY }] });
const id = (date, sequence = 0) => OccurrenceId.of('series-a', date, sequence);
const at = (iso) => new Date(iso);
const d = (text) => LocalDate.parse(text);
const ids = (entries) => entries.map((entry) => entry.occurrenceId.toString());
const ctx = { today: d('2030-01-02') };

function closed(date, outcome = 'lapsed') {
  const occurrence = Occurrence.planned(id(date));
  occurrence.close(outcome, { at: AgendaCalendar.closesAt(recurrence, d(date)), on: d(date).addDays(1) });
  return occurrence;
}

function moved(date, to) {
  const occurrence = Occurrence.planned(id(date));
  occurrence.apply({ type: 'move', to }, ctx);
  return occurrence;
}

const NOW = at('2030-01-03T00:00:00Z');
const resolve = (stored, from, through, now = NOW, rec = recurrence) =>
  AgendaCalendar.resolve({ seriesId: 'series-a', recurrence: rec, stored, range: { from: d(from), through: d(through) }, now });
const collides = (stored, change, now = NOW) => AgendaCalendar.collides({ seriesId: 'series-a', recurrence, stored, change, now });

describe('AgendaCalendar.resolve', () => {
  it('the past is closed stored occurrences only; the future is the rule plus open stored ones', () => {
    const { entries } = resolve([closed('2029-12-23', 'lapsed')], '2029-12-20', '2030-01-14');
    // 2029-12-30 passed with no record: not recomputed from the rule (S3).
    expect(ids(entries)).toEqual(['series-a/2029-12-23', 'series-a/2030-01-06', 'series-a/2030-01-13']);
    expect(entries[0]).toMatchObject({ state: 'lapsed', closed: true });
    expect(entries[1]).toMatchObject({ state: 'planned', closed: false, origin: 'recurring' });
  });

  it('a moved occurrence sits on its effective date and leaves a vacated marker', () => {
    const { entries, vacated } = resolve([moved('2030-01-06', '2030-01-16')], '2030-01-04', '2030-01-19');
    expect(entries.map((entry) => [entry.occurrenceId.toString(), entry.effectiveDate.toString()])).toEqual([
      ['series-a/2030-01-13', '2030-01-13'],
      ['series-a/2030-01-06', '2030-01-16'],
    ]);
    expect(entries[1].movedFrom.toString()).toBe('2030-01-06');
    expect(vacated).toEqual([{ date: d('2030-01-06'), occurrenceId: id('2030-01-06'), movedTo: d('2030-01-16') }]);
  });

  it('moving past a neighbour is allowed and order follows the effective date', () => {
    expect(collides([], { kind: 'move', occurrence: Occurrence.planned(id('2030-01-06')), to: d('2030-01-15') })).toBe(null);
    const { entries } = resolve([moved('2030-01-06', '2030-01-15')], '2030-01-04', '2030-01-16');
    expect(ids(entries)).toEqual(['series-a/2030-01-13', 'series-a/2030-01-06']);
  });

  it('a bonus and a second meeting the same day are both listed', () => {
    const bonus = Occurrence.extra(id('2030-01-08'), { basis: 'empty' });
    const second = Occurrence.extra(id('2030-01-06', 1));
    expect(ids(resolve([bonus, second], '2030-01-04', '2030-01-10').entries)).toEqual(['series-a/2030-01-06', 'series-a/2030-01-06-1', 'series-a/2030-01-08']);
  });

  it('a series with no recurrence has only its extra meetings (O7)', () => {
    const none = Recurrence.from({ timezone: tz, rolloverTime: '03:00', rules: [] });
    const extra = Occurrence.extra(id('2030-02-01'));
    expect(ids(resolve([extra], '2030-01-01', '2030-03-01', NOW, none).entries)).toEqual(['series-a/2030-02-01']);
    expect(AgendaCalendar.current({ seriesId: 'series-a', recurrence: none, stored: [extra], now: NOW }).occurrenceId.toString()).toBe('series-a/2030-02-01');
  });
});

describe('AgendaCalendar.current and previousHeld', () => {
  it("at 17:00 local on meeting day the current occurrence is today's, not next week's", () => {
    const current = AgendaCalendar.current({ seriesId: 'series-a', recurrence, stored: [], now: at('2030-01-07T01:00:00Z') });
    expect(current.occurrenceId.toString()).toBe('series-a/2030-01-06');
  });

  it('after the rollover the next meeting is current; a moved meeting is current on its new date', () => {
    expect(AgendaCalendar.current({ seriesId: 'series-a', recurrence, stored: [], now: at('2030-01-07T11:00:00Z') }).occurrenceId.toString()).toBe('series-a/2030-01-13');
    // On the original date the screen shows the next upcoming occurrence by effective date.
    const current = AgendaCalendar.current({ seriesId: 'series-a', recurrence, stored: [moved('2030-01-06', '2030-01-09')], now: at('2030-01-06T20:00:00Z') });
    expect(current.occurrenceId.toString()).toBe('series-a/2030-01-06');
    expect(current.effectiveDate.toString()).toBe('2030-01-09');
  });

  it('a skipped date is never current', () => {
    const skipped = Occurrence.planned(id('2030-01-06'));
    skipped.apply({ type: 'skip' }, ctx);
    expect(AgendaCalendar.current({ seriesId: 'series-a', recurrence, stored: [skipped], now: at('2030-01-06T20:00:00Z') }).occurrenceId.toString()).toBe('series-a/2030-01-13');
  });

  it('previousHeld is the last held meeting before a date, by the date it met', () => {
    const early = closed('2029-12-23', 'lapsed');
    const held = Occurrence.planned(id('2029-12-30'));
    held.markLaunched(at('2029-12-31T02:00:00Z'));
    held.close('held', {
      at: at('2029-12-31T11:00:00Z'), on: d('2029-12-31'),
      snapshot: HeldRecord.from({ heldAt: '2029-12-31T11:00:00Z', heldOn: '2029-12-31', items: [], participants: [] }),
    });
    expect(AgendaCalendar.previousHeld({ stored: [early, held], before: d('2030-01-06') }).id.toString()).toBe('series-a/2029-12-30');
    expect(AgendaCalendar.previousHeld({ stored: [early, held], before: d('2029-12-30') })).toBe(null);
  });
});

describe('AgendaCalendar.collides (S5)', () => {
  it("a move onto a live occurrence's effective date is rejected", () => {
    const occurrence = Occurrence.planned(id('2030-01-06'));
    expect(collides([], { kind: 'move', occurrence, to: d('2030-01-13') })).toMatchObject({ code: 'date_taken', occurrenceId: id('2030-01-13') });
    const elsewhere = moved('2030-01-13', '2030-01-10');
    expect(collides([elsewhere], { kind: 'move', occurrence, to: d('2030-01-10') })).toMatchObject({ code: 'date_taken' });
    const bonus = Occurrence.extra(id('2030-01-09'));
    expect(collides([bonus], { kind: 'move', occurrence, to: d('2030-01-09') })).toMatchObject({ code: 'date_taken' });
  });

  it('a move onto a skipped date is allowed; un-skipping that date is then rejected', () => {
    const skipped = Occurrence.planned(id('2030-01-13'));
    skipped.apply({ type: 'skip' }, ctx);
    const occurrence = Occurrence.planned(id('2030-01-06'));
    expect(collides([skipped], { kind: 'move', occurrence, to: d('2030-01-13') })).toBe(null);
    occurrence.apply({ type: 'move', to: '2030-01-13' }, ctx);
    expect(collides([skipped, occurrence], { kind: 'unskip', occurrence: skipped })).toMatchObject({ code: 'date_taken', occurrenceId: id('2030-01-06') });
  });

  it('moving back to its own date is refused while another meeting was moved there', () => {
    const a = moved('2030-01-06', '2030-01-08');
    const b = moved('2030-01-13', '2030-01-06');
    expect(collides([a, b], { kind: 'move', occurrence: a, to: d('2030-01-06') })).toMatchObject({ code: 'date_taken', occurrenceId: id('2030-01-13') });
  });

  it('moving back to its own date is otherwise no collision', () => {
    const occurrence = moved('2030-01-06', '2030-01-09');
    expect(collides([occurrence], { kind: 'move', occurrence, to: d('2030-01-06') })).toBe(null);
  });

  it('a move into the past, or of a closed occurrence, is rejected', () => {
    expect(collides([], { kind: 'move', occurrence: Occurrence.planned(id('2030-01-06')), to: d('2030-01-01') })).toMatchObject({ code: 'move_into_past' });
    expect(collides([], { kind: 'move', occurrence: closed('2029-12-30'), to: d('2030-01-09') })).toMatchObject({ code: 'occurrence_closed' });
  });

  it('unskip restores movedTo with the collision check (S10)', () => {
    const occurrence = moved('2030-01-06', '2030-01-09');
    occurrence.apply({ type: 'skip' }, ctx);
    expect(collides([occurrence], { kind: 'unskip', occurrence })).toBe(null);
    const bonus = Occurrence.extra(id('2030-01-09'));
    expect(collides([occurrence, bonus], { kind: 'unskip', occurrence })).toMatchObject({ code: 'date_taken', occurrenceId: id('2030-01-09') });
  });

  it('a cancelled same-day bonus can be un-cancelled beside the meeting it was added beside', () => {
    const second = Occurrence.extra(id('2030-01-06', 1));
    second.apply({ type: 'skip' }, ctx);
    expect(collides([second], { kind: 'unskip', occurrence: second })).toBe(null);
  });
});

describe('AgendaCalendar.nextSequence (owner ruling on bonuses)', () => {
  it('a bonus on a free date takes the date; on a recurring date it is the second meeting', () => {
    expect(AgendaCalendar.nextSequence({ seriesId: 'series-a', recurrence, stored: [], date: d('2030-01-08') }).toString()).toBe('series-a/2030-01-08');
    expect(AgendaCalendar.nextSequence({ seriesId: 'series-a', recurrence, stored: [], date: d('2030-01-06') }).toString()).toBe('series-a/2030-01-06-1');
  });

  it('a bonus on a moved-away date gets sequence 1', () => {
    const away = moved('2030-01-06', '2030-01-09');
    const next = AgendaCalendar.nextSequence({ seriesId: 'series-a', recurrence, stored: [away], date: d('2030-01-06') });
    expect(next.sequence).toBe(1);
  });

  it("a stored bonus on a date that later becomes recurring is that date's occurrence", () => {
    const bonus = Occurrence.extra(id('2030-01-15'));
    const changed = recurrence.withRule({ frequency: 'weekly', day: dayOf('2030-01-15') }, d('2030-01-10'), d('2030-01-02'));
    const { entries } = resolve([bonus], '2030-01-14', '2030-01-16', NOW, changed);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ origin: 'extra' });
    expect(entries[0].occurrenceId.toString()).toBe('series-a/2030-01-15');
  });
});

describe('a recurrence change (S7)', () => {
  it('keeps past closed dates and future stored dates on the old day; empty old-day dates are gone', () => {
    const changed = recurrence.withRule({ frequency: 'weekly', day: dayOf('2030-01-08') }, d('2030-01-10'), d('2030-01-02'));
    const past = closed('2029-12-30', 'lapsed');
    const kept = Occurrence.planned(id('2030-01-20'));
    kept.apply({ type: 'setPresence', ref: 'guest:guest-1', state: 'added' }, ctx);
    const { entries } = resolve([past, kept], '2029-12-28', '2030-01-23', NOW, changed);
    expect(ids(entries)).toEqual([
      'series-a/2029-12-30',
      'series-a/2030-01-06',
      'series-a/2030-01-15',
      'series-a/2030-01-20',
      'series-a/2030-01-22',
    ]);
    expect(AgendaCalendar.keptOldDayDates({ recurrence: changed, stored: [past, kept], since: d('2030-01-10') }).map(String)).toEqual(['series-a/2030-01-20']);
  });
});

describe('DST', () => {
  // Each meeting is the day before a clock change; it closes at the rollover the morning after.
  const closesAt = (timezone, rolloverTime, date) => {
    const rec = Recurrence.from({ timezone, rolloverTime, rules: [{ frequency: 'weekly', day: dayOf(date) }] });
    return AgendaCalendar.closesAt(rec, d(date)).toISOString();
  };

  it('northern zone: a rollover in the spring-forward gap closes at the jump', () => {
    expect(closesAt('America/Los_Angeles', '02:30', '2030-03-09')).toBe('2030-03-10T10:00:00.000Z');
  });

  it('northern zone: a rollover in the repeated fall-back hour closes at the later one', () => {
    expect(closesAt('America/Los_Angeles', '01:30', '2030-11-02')).toBe('2030-11-03T09:30:00.000Z');
  });

  it('southern zone: the gap and the repeated hour', () => {
    expect(closesAt('Australia/Sydney', '02:30', '2030-10-05')).toBe('2030-10-05T16:00:00.000Z');
    expect(closesAt('Australia/Sydney', '02:30', '2030-04-06')).toBe('2030-04-06T16:30:00.000Z');
  });

  it('the current meeting across a clock change is decided in local dates', () => {
    const rec = Recurrence.from({ timezone: 'Australia/Sydney', rolloverTime: '02:30', rules: [{ frequency: 'weekly', day: dayOf('2030-10-05') }] });
    // 01:00 local on the morning of the change: still the evening before's meeting.
    expect(AgendaCalendar.current({ seriesId: 'series-a', recurrence: rec, stored: [], now: at('2030-10-05T15:00:00Z') }).occurrenceId.toString()).toBe('series-a/2030-10-05');
    expect(AgendaCalendar.current({ seriesId: 'series-a', recurrence: rec, stored: [], now: at('2030-10-05T16:00:00Z') }).occurrenceId.toString()).toBe('series-a/2030-10-12');
  });
});
