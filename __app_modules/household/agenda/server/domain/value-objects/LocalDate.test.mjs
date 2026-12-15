import { describe, expect, it } from 'vitest';
import { LocalDate, instantOf, localDateOf } from './LocalDate.mjs';

describe('LocalDate', () => {
  it('parses, prints, compares and steps by calendar days', () => {
    const date = LocalDate.parse('2030-01-06');
    expect(date.toString()).toBe('2030-01-06');
    expect(date.addDays(1).toString()).toBe('2030-01-07');
    expect(date.addDays(-7).toString()).toBe('2029-12-30');
    expect(date.compare(LocalDate.parse('2030-01-07'))).toBeLessThan(0);
    expect(date.equals(LocalDate.parse('2030-01-06'))).toBe(true);
    expect(date.weekdayIndex()).toBe(0);
  });

  it.each(['2030-02-30', '2030-1-6', 'tomorrow', null])('refuses %j', (text) => {
    expect(() => LocalDate.parse(text)).toThrow(expect.objectContaining({ name: 'ValidationError', code: 'invalid_local_date' }));
  });

  it('is frozen', () => {
    expect(Object.isFrozen(LocalDate.parse('2030-01-06'))).toBe(true);
  });
});

describe('localDateOf', () => {
  it('is the calendar date in the zone, not the UTC date', () => {
    // 17:00 Pacific on a Sunday is already Monday in UTC (S2).
    const instant = new Date('2030-01-07T01:00:00Z');
    expect(localDateOf(instant, 'America/Los_Angeles').toString()).toBe('2030-01-06');
    expect(localDateOf(instant, 'UTC').toString()).toBe('2030-01-07');
  });
});

describe('instantOf', () => {
  it('is the instant a local wall time names', () => {
    expect(instantOf(LocalDate.parse('2030-01-07'), '03:00', 'America/Los_Angeles').toISOString()).toBe('2030-01-07T11:00:00.000Z');
    expect(instantOf(LocalDate.parse('2030-07-08'), '03:00', 'America/Los_Angeles').toISOString()).toBe('2030-07-08T10:00:00.000Z');
  });

  it('a time in the spring-forward gap resolves to the next valid instant', () => {
    // 2030-03-10: Pacific clocks jump from 02:00 to 03:00.
    expect(instantOf(LocalDate.parse('2030-03-10'), '02:30', 'America/Los_Angeles').toISOString()).toBe('2030-03-10T10:00:00.000Z');
    // 2030-10-06: Sydney clocks jump from 02:00 to 03:00.
    expect(instantOf(LocalDate.parse('2030-10-06'), '02:30', 'Australia/Sydney').toISOString()).toBe('2030-10-05T16:00:00.000Z');
  });

  it('a time that occurs twice on a fall-back day resolves to the later one', () => {
    // 2030-11-03: Pacific 01:30 happens at 08:30Z (PDT) and again at 09:30Z (PST).
    expect(instantOf(LocalDate.parse('2030-11-03'), '01:30', 'America/Los_Angeles').toISOString()).toBe('2030-11-03T09:30:00.000Z');
    // 2030-04-07: Sydney 02:30 happens at 15:30Z (AEDT) and again at 16:30Z (AEST).
    expect(instantOf(LocalDate.parse('2030-04-07'), '02:30', 'Australia/Sydney').toISOString()).toBe('2030-04-06T16:30:00.000Z');
  });

  it('refuses a malformed time', () => {
    expect(() => instantOf(LocalDate.parse('2030-01-07'), '3am', 'UTC')).toThrow(expect.objectContaining({ code: 'invalid_local_time' }));
  });
});
