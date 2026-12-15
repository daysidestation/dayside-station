import { describe, expect, it } from 'vitest';
import { OccurrenceId, isSeriesId } from './OccurrenceId.mjs';
import { AgendaContentId } from './AgendaContentId.mjs';

const first = OccurrenceId.of('series-a', '2030-01-06');

describe('OccurrenceId', () => {
  it('a series id is never a folder the agendas folder keeps for itself (series, runtime, migrations, config)', () => {
    for (const reserved of ['series', 'runtime', 'migrations', 'config']) {
      expect(isSeriesId(reserved)).toBe(false);
      expect(() => OccurrenceId.of(reserved, '2030-01-06')).toThrow(/Invalid series id/);
      expect(() => AgendaContentId.forCurrent(reserved)).toThrow();
    }
    expect(isSeriesId('series-a')).toBe(true);
  });

  it.each([
    ['series-a/2030-01-06', {}],
    ['series-a.occ-2030-01-06', {}],
    ['occ-2030-01-06', { seriesId: 'series-a' }],
    ['series-a/2030-01-06', { seriesId: 'series-a' }],
  ])('every spelling of one meeting parses to an equal id: %s', (text, options) => {
    const parsed = OccurrenceId.parse(text, options);
    expect(parsed.equals(first)).toBe(true);
    expect(parsed.toString()).toBe('series-a/2030-01-06');
  });

  it('a second meeting the same day has sequence 1, round-trips, and is another id', () => {
    const second = OccurrenceId.parse('series-a/2030-01-06-1');
    expect(second.sequence).toBe(1);
    expect(second.toString()).toBe('series-a/2030-01-06-1');
    expect(OccurrenceId.parse(second.toString()).equals(second)).toBe(true);
    expect(second.equals(first)).toBe(false);
    expect(second.fileStem()).toBe('20300106-1');
    expect(first.fileStem()).toBe('20300106');
  });

  it('has one spelling per id: -0, a negative or a non-integer sequence is refused', () => {
    for (const text of ['series-a/2030-01-06-0', 'series-a/2030-01-06-01', 'series-a/2030-01-06--1', 'series-a/2030-01-06-1.5']) {
      expect(() => OccurrenceId.parse(text), text).toThrow(expect.objectContaining({ code: 'invalid_occurrence_id' }));
    }
    for (const sequence of [-1, 1.5, '1', NaN]) {
      expect(() => OccurrenceId.of('series-a', '2030-01-06', sequence)).toThrow(expect.objectContaining({ code: 'invalid_occurrence_id' }));
    }
  });

  it('a bare legacy plan id needs its series', () => {
    expect(() => OccurrenceId.parse('occ-2030-01-06')).toThrow(expect.objectContaining({ name: 'ValidationError', code: 'invalid_occurrence_id', field: 'occurrence', value: 'occ-2030-01-06' }));
  });

  it('an id of another series is refused when the series is given', () => {
    expect(() => OccurrenceId.parse('series-b/2030-01-06', { seriesId: 'series-a' })).toThrow(expect.objectContaining({ code: 'invalid_occurrence_id' }));
    expect(() => OccurrenceId.parse('series-b.occ-2030-01-06', { seriesId: 'series-a' })).toThrow(expect.objectContaining({ code: 'invalid_occurrence_id' }));
  });

  it('a date that does not exist is refused', () => {
    for (const text of ['series-a/2030-02-30', 'series-a/2030-13-01', 'series-a.occ-2030-02-29', 'series-a/30-01-06']) {
      expect(() => OccurrenceId.parse(text), text).toThrow(expect.objectContaining({ code: 'invalid_occurrence_id', field: 'occurrence' }));
    }
    expect(() => OccurrenceId.of('series-a', '2030-02-30')).toThrow(expect.objectContaining({ field: 'occurrence' }));
    expect(OccurrenceId.of('series-a', '2032-02-29').date).toBe('2032-02-29');
  });

  it('a series id with "/", "." or ":" (or upper case) is refused', () => {
    for (const seriesId of ['a/b', 'a.b', 'a:b', 'Series', '', '-a', '..']) {
      expect(() => OccurrenceId.of(seriesId, '2030-01-06'), seriesId).toThrow(expect.objectContaining({ code: 'invalid_occurrence_id' }));
    }
    expect(() => OccurrenceId.parse('a.b.occ-2030-01-06')).toThrow(expect.objectContaining({ code: 'invalid_occurrence_id' }));
  });

  it('writes today\'s legacy spellings for the first meeting of a day', () => {
    expect(first.legacyPlanId()).toBe('occ-2030-01-06');
    expect(first.legacyScopeId()).toBe('series-a.occ-2030-01-06');
    expect(first.legacyAnonymousScope()).toBe('series-a.occ-2030-01-06');
  });

  it('a further meeting of a day (a bonus) has its own written list and launch scope (Phase 9)', () => {
    const second = OccurrenceId.of('series-a', '2030-01-06', 1);
    expect(second.legacyPlanId()).toBe('occ-2030-01-06-1');
    expect(second.legacyScopeId()).toBe('series-a.occ-2030-01-06-1');
    expect(OccurrenceId.parse(second.legacyPlanId(), { seriesId: 'series-a' }).equals(second)).toBe(true);
    expect(OccurrenceId.parse(second.legacyScopeId()).equals(second)).toBe(true);
    expect(OccurrenceId.parse('series-a.occ-2030-01-06-1').equals(first)).toBe(false);
    expect(OccurrenceId.tryParse('occ-2030-01-06-0', { seriesId: 'series-a' })).toBeNull();
  });

  it('legacy spellings parse back to the same id', () => {
    expect(OccurrenceId.parse(first.legacyScopeId()).equals(first)).toBe(true);
    expect(OccurrenceId.parse(first.legacyPlanId(), { seriesId: 'series-a' }).equals(first)).toBe(true);
  });

  it('tryParse answers null for text that is not an occurrence id', () => {
    expect(OccurrenceId.tryParse('ap_123')).toBeNull();
    expect(OccurrenceId.tryParse(42)).toBeNull();
    expect(OccurrenceId.tryParse('series-a/2030-01-06').equals(first)).toBe(true);
  });

  it('is frozen and serialises as its canonical string', () => {
    expect(Object.isFrozen(first)).toBe(true);
    expect(() => { first.date = '2030-01-13'; }).toThrow();
    expect(JSON.stringify({ id: first })).toBe('{"id":"series-a/2030-01-06"}');
  });
});
