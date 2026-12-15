/**
 * The Phase 8 golden test: the legacy resolver and the target model (the
 * program translated, then resolved on read) agree on every open date of a
 * program that uses each rule kind, cell flag, availability form, presence
 * change and per-date fact.
 */
import { describe, expect, it } from 'vitest';
import { resolveTable } from '../../../portable/resolveTable.mjs';
import { CompareOccurrences } from '../usecases/CompareOccurrences.mjs';
import { programToSeries } from './programToSeries.mjs';
import { Series } from '../../domain/entities/Series.mjs';

const DATES = ['2030-01-06', '2030-01-13', '2030-01-20', '2030-01-27', '2030-02-03'];
const SPAN = { from: '2029-12-01', until: null };

export function goldenSeries() {
  return {
    schema: 'agenda-series/v2', household_id: 'home', series_id: 'series-a', revision: 1, title: 'Series A', status: 'active',
    image: '/media/img/series-a.jpg',
    calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: 'sunday', rollover: '03:00' },
  };
}

export function goldenProgram() {
  return {
    schema: 'agenda-program/v1', household_id: 'home', series_id: 'series-a', revision: 3,
    people: [
      { id: 'user-parent-1', person: { kind: 'user', id: 'parent-1' } },
      { id: 'guest-guest-1', person: { kind: 'guest', id: 'guest-1' }, on: ['2030-01-13'] },
      { id: 'user-child-1', person: { kind: 'user', id: 'child-1' }, away: ['2030-01-20'] },
      { id: 'user-child-2', person: { kind: 'user', id: 'child-2' } },
    ],
    sections: [
      { uid: 'opening', title: 'Opening', rows: ['row-hymn', 'row-spotlight', 'row-review'] },
      { uid: 'middle', rows: ['row-lesson', 'row-game', 'row-song', 'row-extra', 'row-clip', 'row-series'] },
    ],
    rows: {
      'row-hymn': { title: 'Opening Hymn', item: { continuous: false, shuffle: false }, rule: { kind: 'pick', when_empty: 'hold' }, span: SPAN, cells: { '2030-01-06': { input: 'hymn:1' }, '2030-01-20': { input: 'hymn:7', once: true } } },
      'row-spotlight': { title: 'Spotlight', item: { action: 'Open' }, rule: { kind: 'rotate', over: 'people', value: 'app:spotlight/{person.id}' }, span: SPAN },
      'row-review': { title: 'Review', label: 'Weekly', item: { input: 'app:review', action: 'Open', image: '/media/r.png' }, rule: { kind: 'repeat' }, span: SPAN, off: ['2030-01-13'] },
      'row-lesson': { title: 'Lesson', item: { image: '/media/l.jpg' }, rule: { kind: 'pick', when_empty: 'off' }, span: SPAN, cells: { '2030-01-13': { input: 'video:5' } } },
      'row-game': {
        title: 'Game', item: { input: 'app:game/one', action: 'Open' }, rule: { kind: 'repeat' }, span: SPAN,
        setup: { schema: 'agenda-activity-setup/v1', action: 'open', participants: { mode: 'explicit', ids: ['user-child-1', 'user-child-2'] }, consumer: { id: 'item-type-a', version: 1 }, settings: {} },
      },
      'row-song': { title: 'Song', item: { input: 'song:1' }, rule: { kind: 'rotate', values: ['song:1', 'song:2', 'song:3'] }, span: SPAN, cells: { '2030-01-13': { input: 'song:9', carry: true } } },
      'row-extra': { title: 'Child 2', item: { input: 'video:9' }, rule: { kind: 'repeat' }, span: SPAN, off_from: '2030-01-20', cells: { '2030-01-06': { input: 'video:10', carry: true } } },
      'row-series': { title: 'Episode', item: { action: 'Play' }, rule: { kind: 'next', within: 'show:1' }, span: SPAN, cells: { '2030-01-13': { input: 'ep:9', once: true } } },
      'row-clip': { title: 'Clip', item: { input: 'clip:1', continuous: true }, rule: { kind: 'repeat' }, on: ['2030-01-20'] },
    },
    occurrences: {
      '2030-01-27': { skipped: true },
      '2030-02-03': { held_on: '2030-02-04', note: 'Monday this week' },
    },
  };
}

const SEQUENCES = { 'row-series': ['ep:1', 'ep:2', 'ep:3'] };
const HELD = { 'row-series': 'ep:1', 'row-hymn': 'hymn:3', 'row-spotlight': 'app:spotlight/parent-1', 'row-song': 'song:2', 'row-review': 'app:review' };

function legacyColumns(program) {
  return resolveTable({ program, dates: DATES, held: HELD, sequences: SEQUENCES }).map((column) => ({ ...column, held: false }));
}

describe('golden: legacy and target model agree on open dates', () => {
  it('every open date agrees, item by item, with the people present', () => {
    const program = goldenProgram();
    const compare = new CompareOccurrences({ logger: { info() {}, warn() {} } });
    const result = compare.comparePlanner({ householdId: 'home', seriesId: 'series-a', series: goldenSeries(), program, columns: legacyColumns(program), held: HELD, sequences: SEQUENCES });
    expect(Object.fromEntries(result.diffs)).toEqual(Object.fromEntries(DATES.map((date) => [date, {}])));
    // It compared something real: the rotation walked, the carry stuck, the skip and the move showed.
    const spotlight = (date) => result.byDate.get(date).items.find((item) => item.itemId === 'spotlight').target;
    expect(['2030-01-06', '2030-01-13', '2030-01-20'].map(spotlight)).toEqual(['app:spotlight/child-1', 'app:spotlight/child-2', 'app:spotlight/parent-1']);
    expect(result.byDate.get('2030-01-20').items.find((item) => item.itemId === 'song').target).toBe('song:1');
    const episode = (date) => result.byDate.get(date).items.find((item) => item.itemId === 'episode').target;
    expect(['2030-01-06', '2030-01-13', '2030-01-20', '2030-02-03'].map(episode)).toEqual(['ep:2', 'ep:9', 'ep:3', 'ep:3']);
    expect(result.byDate.get('2030-01-27').skipped).toBe(true);
    expect(result.byDate.get('2030-02-03').heldOn).toBe('2030-02-04');
    expect(result.byDate.get('2030-01-13').participants).toContain('guest:guest-1');
  });

  it('a difference is found and logged once per series, date and surface, however often it is read', () => {
    const program = goldenProgram();
    const warnings = [];
    const compare = new CompareOccurrences({ logger: { info() {}, warn: (event, data) => warnings.push({ event, data }) } });
    const columns = legacyColumns(program);
    columns[1] = { ...columns[1], rows: columns[1].rows.map((row) => (row.rowId === 'row-song' ? { ...row, item: { ...row.item, input: 'song:8' } } : row)) };
    for (let poll = 0; poll < 5; poll += 1) {
      compare.comparePlanner({ householdId: 'home', seriesId: 'series-a', series: goldenSeries(), program, columns, held: HELD, sequences: SEQUENCES });
    }
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ event: 'agenda.occurrence.diff', data: { seriesId: 'series-a', date: '2030-01-13', surface: 'planner', changed: [{ itemId: 'song', field: 'target', legacy: 'song:8', series: 'song:9' }] } });
  });

  it('the translation is a valid Series with slugs, aliases for the old ids, and parameters stamped with the item type', () => {
    const translated = programToSeries({
      series: goldenSeries(), program: goldenProgram(), from: DATES[0],
      parametersOf: () => ({ itemType: 'item-type-a', schemaVersion: 2, item: { rounds: 3 }, perParticipant: {} }),
    });
    const series = Series.fromPlain(translated.series);
    expect(series.items.map((item) => item.id.toString())).toEqual(['opening-hymn', 'spotlight', 'review', 'lesson', 'game', 'song', 'child-2', 'clip', 'episode']);
    expect(series.canonicalItemId('row-game')).toBe('game');
    expect(series.item('game').defaults.toPlain()).toMatchObject({ itemType: 'item-type-a', schemaVersion: 2, item: { rounds: 3 } });
    expect(series.item('game').audience.toPlain()).toEqual({ only: ['user:child-1', 'user:child-2'] });
    expect(series.standing).toEqual(['user:parent-1', 'user:child-1', 'user:child-2']);
    expect(series.item('review').options).toEqual({ image: '/media/r.png' });
    expect(translated.occurrences.get('2030-01-13')).toMatchObject({ presence: { added: ['guest:guest-1'] }, itemChanges: { lesson: { selection: { value: 'video:5', mode: 'carry' } }, song: { selection: { value: 'song:9', mode: 'carry' } } } });
    expect(translated.occurrences.get('2030-01-20')).toMatchObject({ presence: { away: ['user:child-1'] }, itemChanges: { 'opening-hymn': { selection: { value: 'hymn:7', mode: 'once' } } } });
    expect(translated.diagnostics).toEqual([]);
  });

  it('reports what it cannot carry instead of throwing', () => {
    const program = goldenProgram();
    program.rows['row-hymn'].cells['2030-01-13'] = { input: 'hymn:2', title: 'Other' };
    program.rows['row-orphan'] = { title: 'Orphan', item: {}, rule: { kind: 'repeat' } };
    program.sections[0].rows.push('row-orphan');
    program.rows['row-song'].cells['2030-01-14'] = { input: 'song:3' };
    const { diagnostics } = programToSeries({ series: goldenSeries(), program, from: DATES[0] });
    expect(diagnostics.map((entry) => entry.code).sort()).toEqual(['cell_fields_dropped', 'date_not_a_meeting', 'row_never_listed']);
  });
});
