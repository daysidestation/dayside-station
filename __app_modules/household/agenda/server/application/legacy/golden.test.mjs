/**
 * The Phase 8 golden test: the legacy resolver and the target model (the
 * program translated, then resolved on read) agree on every open date of a
 * program that uses each rule kind, cell flag, availability form, presence
 * change and per-date fact.
 */
import { describe, expect, it } from 'vitest';
import { resolveTable } from '../../../portable/resolveTable.mjs';
import { CompareOccurrences } from '../usecases/CompareOccurrences.mjs';
import { programToSeries } from '../../domain/services/programToSeries.mjs';
import { Series } from '../../domain/entities/Series.mjs';
import { goldenProgram, goldenSeries } from '../../testing/__fixtures__/goldenProgram.mjs';

const DATES = ['2030-01-06', '2030-01-13', '2030-01-20', '2030-01-27', '2030-02-03'];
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

  it('a date that stays the same is logged once a day (the heartbeat), so a quiet day shows the check ran', () => {
    const program = goldenProgram();
    const infos = [];
    let now = new Date('2030-01-12T18:00:00Z');
    const compare = new CompareOccurrences({ logger: { info: (event, data) => infos.push({ event, data }), warn() {} }, clock: () => now });
    const poll = () => compare.comparePlanner({ householdId: 'home', seriesId: 'series-a', series: goldenSeries(), program, columns: legacyColumns(program), held: HELD, sequences: SEQUENCES });
    const sameFor = (date) => infos.filter((line) => line.event === 'agenda.occurrence.same' && line.data.date === date);
    poll(); poll();
    expect(sameFor('2030-01-13')).toHaveLength(1);
    now = new Date('2030-01-12T23:00:00Z');
    poll();
    expect(sameFor('2030-01-13')).toHaveLength(1);
    now = new Date('2030-01-13T09:00:00Z');
    poll(); poll();
    expect(sameFor('2030-01-13')).toHaveLength(2);
    expect(sameFor('2030-01-13')[1].data).toMatchObject({ seriesId: 'series-a', date: '2030-01-13', surface: 'planner', day: '2030-01-13' });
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
