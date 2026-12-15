import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createTempDir, deleteDir } from '#system/utils/FileIO.mjs';
import { SeriesColumns } from './SeriesColumns.mjs';
import { SyncSeriesFromProgram } from './SyncSeriesFromProgram.mjs';
import { YamlSeriesRepository } from '../../adapters/yaml/YamlSeriesRepository.mjs';
import { YamlOccurrenceRepository } from '../../adapters/yaml/YamlOccurrenceRepository.mjs';
import { OccurrenceId } from '../../domain/ids.mjs';
import { resolveTable } from '../../../portable/resolveTable.mjs';
import { goldenProgram, goldenSeries } from '../../testing/__fixtures__/goldenProgram.mjs';

const ids = { householdId: 'h', seriesId: 'series-a' };
const DATES = ['2030-01-13', '2030-01-20', '2030-01-27', '2030-02-03'];
const SEQUENCES = { 'row-series': ['ep:1', 'ep:2', 'ep:3'] };
const HELD = { 'row-series': 'ep:1', 'row-hymn': 'hymn:3', 'row-spotlight': 'app:spotlight/parent-1', 'row-song': 'song:2', 'row-review': 'app:review' };

let home;
let occurrences;
let flag;
let logs;
let columns;
const program = goldenProgram();
const legacy = () => resolveTable({ program, dates: DATES, held: HELD, sequences: SEQUENCES });
const change = async (date, ...commands) => {
  const occurrence = await occurrences.get({ householdId: 'h', occurrenceId: OccurrenceId.of('series-a', date) });
  for (const command of commands) occurrence.apply(command);
  await occurrences.save({ householdId: 'h', occurrence, expectedVersion: occurrence.version });
};
const read = () => columns.overlay({ ids, program, columns: legacy(), held: HELD, sequences: SEQUENCES });

beforeEach(async () => {
  home = await createTempDir(path.join(tmpdir(), 'agenda-columns-'));
  const series = new YamlSeriesRepository({ pathForHousehold: () => home });
  occurrences = new YamlOccurrenceRepository({ pathForHousehold: () => home });
  const store = { readSeries: async () => ({ document: goldenSeries() }), readProgram: async () => ({ document: program }), readHistory: async () => ({ held: { '2030-01-06': {} } }) };
  await new SyncSeriesFromProgram({ store, series, occurrences, logger: {} }).execute(ids);
  flag = 'series';
  logs = [];
  columns = new SeriesColumns({ series, occurrences, materializer: () => flag, logger: { warn: (event, data) => logs.push({ event, data }) } });
});
afterEach(() => deleteDir(home));

describe('SeriesColumns: the open dates read from the series files', () => {
  // Each row of an open column also names its series item; otherwise the read is the legacy table's.
  const withoutItemIds = (columns) => columns.map((column) => ({ ...column, rows: column.rows.map(({ itemId, ...row }) => row) }));

  it('with nothing but the program, reads exactly as the legacy table (each row naming its series item)', async () => {
    const columns = await read();
    expect(withoutItemIds(columns)).toEqual(legacy());
    expect(columns.every((column) => column.rows.every((row) => typeof row.itemId === 'string'))).toBe(true);
    expect(columns[0].rows.find((row) => row.rowId === 'row-song').itemId).toBe('song');
  });

  it('a one-off item, a hidden item and a start time show on their date only', async () => {
    await change('2030-01-20',
      { type: 'addItem', item: { title: 'Visitor talk', target: 'video:77', action: 'Play' } },
      { type: 'hide', itemId: 'song' },
      { type: 'setDisplayStart', value: '18:30' });
    const [first, second] = await read();
    expect(withoutItemIds([first])).toEqual([legacy()[0]]);
    expect(second.displayStart).toBe('18:30');
    const song = second.rows.find((row) => row.rowId === 'row-song');
    expect(song).toMatchObject({ state: 'off', hidden: true, itemId: 'song' });
    const visitor = second.rows.find((row) => row.rowId === 'once-visitor-talk');
    expect(visitor).toMatchObject({ oneOff: true, itemId: 'once-visitor-talk', state: 'on', title: 'Visitor talk', item: { input: 'video:77', action: 'Play' }, section: expect.any(String) });
    expect(second.rows.at(-1).rowId).toBe('once-visitor-talk');
  });

  it('under the legacy flag, or when the series cannot be read, the legacy table is the answer (logged once)', async () => {
    await change('2030-01-20', { type: 'setDisplayStart', value: '18:30' });
    flag = 'legacy';
    expect(await read()).toEqual(legacy());
    flag = 'series';
    deleteDir(path.join(home, 'agendas'));
    await read();
    expect(await read()).toEqual(legacy());
    expect(logs.map((line) => line.event)).toEqual(['agenda.occurrence.series_read_failed']);
  });
});
