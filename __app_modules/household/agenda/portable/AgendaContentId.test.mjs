import { describe, expect, it } from 'vitest';
import { AgendaContentId } from './AgendaContentId.mjs';
import { OccurrenceId } from './OccurrenceId.mjs';

const occurrence = OccurrenceId.of('series-a', '2030-01-06');

describe('AgendaContentId', () => {
  it.each([
    ['agenda:series-a', 'series'],
    ['agenda:series-a/current', 'current'],
    ['agenda:series-a/weeks', 'weeks'],
  ])('parses %s as the %s route and writes it back unchanged', (text, route) => {
    const id = AgendaContentId.parse(text);
    expect(id.route).toBe(route);
    expect(id.seriesId).toBe('series-a');
    expect(id.occurrence).toBeUndefined();
    expect(id.toString()).toBe(text);
  });

  it('a written list\'s plan id is an occurrence, spelled as it was given', () => {
    const id = AgendaContentId.parse('agenda:series-a/plans/occ-2030-01-06');
    expect(id.route).toBe('occurrence');
    expect(id.occurrence.equals(occurrence)).toBe(true);
    expect(id.planId).toBe('occ-2030-01-06');
    expect(id.toString()).toBe('agenda:series-a/plans/occ-2030-01-06');
  });

  it('a date address is an occurrence too, and equals the plans spelling', () => {
    const byDate = AgendaContentId.parse('agenda:series-a/2030-01-06');
    expect(byDate.occurrence.equals(occurrence)).toBe(true);
    expect(byDate.toString()).toBe('agenda:series-a/2030-01-06');
    expect(byDate.equals(AgendaContentId.forOccurrence(occurrence))).toBe(true);
    expect(AgendaContentId.parse('agenda:series-a/2030-01-06-1').occurrence.sequence).toBe(1);
  });

  it.each(['ap_0123abcd', 'migration-2030-01-06'])('a retired weekly plan id (%s) is a plan', (planId) => {
    const id = AgendaContentId.parse(`agenda:series-a/plans/${planId}`);
    expect(id.route).toBe('plan');
    expect(id.planId).toBe(planId);
    expect(id.occurrence).toBeUndefined();
    expect(id.equals(AgendaContentId.forPlan('series-a', planId))).toBe(true);
  });

  it('an aliased weekly plan id parses to the occurrence it became, keeping its spelling', () => {
    const id = AgendaContentId.parse('agenda:series-a/plans/ap_0123abcd', { aliases: { ap_0123abcd: '2030-01-06' } });
    expect(id.route).toBe('occurrence');
    expect(id.occurrence.equals(occurrence)).toBe(true);
    expect(id.toString()).toBe('agenda:series-a/plans/ap_0123abcd');
  });

  it('round-trips an occurrence through its canonical spelling, a further meeting of a day included (Phase 8)', () => {
    const id = AgendaContentId.forOccurrence(occurrence);
    expect(id.toString()).toBe('agenda:series-a/2030-01-06');
    expect(id.planId).toBeUndefined();
    const second = AgendaContentId.forOccurrence(OccurrenceId.of('series-a', '2030-01-06', 1));
    expect(second.toString()).toBe('agenda:series-a/2030-01-06-1');
    expect(AgendaContentId.parse(second.toString()).equals(second)).toBe(true);
    // The old spelling (links written before Phase 8) still names the same list.
    expect(AgendaContentId.parse('agenda:series-a/plans/occ-2030-01-06').equals(id)).toBe(true);
    expect(AgendaContentId.parse(id.toString()).occurrence.equals(occurrence)).toBe(true);
    expect(AgendaContentId.parse(id.toString()).equals(id)).toBe(true);
  });

  it('builds the series, current and weeks ids', () => {
    expect(AgendaContentId.forSeries('series-a').toString()).toBe('agenda:series-a');
    expect(AgendaContentId.forCurrent('series-a').toString()).toBe('agenda:series-a/current');
    expect(AgendaContentId.forWeeks('series-a').toString()).toBe('agenda:series-a/weeks');
    expect(AgendaContentId.forPlan('series-a', 'occ-2030-01-06').occurrence.equals(occurrence)).toBe(true);
  });

  it('accepts an id without its prefix only when asked', () => {
    expect(AgendaContentId.parse('series-a/current', { local: true }).route).toBe('current');
    expect(() => AgendaContentId.parse('series-a/current')).toThrow(expect.objectContaining({ code: 'invalid_content_id' }));
    expect(AgendaContentId.forOccurrence(occurrence).path()).toBe('series-a/2030-01-06');
  });

  it('an occurrence of one series never equals the same date in another (F17)', () => {
    const other = AgendaContentId.forOccurrence(OccurrenceId.of('series-b', '2030-01-06'));
    expect(other.equals(AgendaContentId.forOccurrence(occurrence))).toBe(false);
  });

  it.each([
    'agenda:', 'agenda:Series', 'agenda:a.b/current', 'agenda:series-a/other', 'agenda:series-a/plans',
    'agenda:series-a/plans/', 'agenda:series-a/plans/../x', 'agenda:series-a/2030-02-30',
    'agenda:series-a/current/x', 'agenda:series-a/plans/a/b', 'media:series-a',
  ])('refuses %s', (text) => {
    expect(() => AgendaContentId.parse(text)).toThrow(expect.objectContaining({ name: 'ValidationError', code: 'invalid_content_id' }));
  });

  it('is frozen', () => {
    const id = AgendaContentId.forCurrent('series-a');
    expect(Object.isFrozen(id)).toBe(true);
  });
});
