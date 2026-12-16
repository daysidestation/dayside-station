import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { createTempDir, deleteDir, ensureDir, writeFile } from '#system/utils/FileIO.mjs';
import { SeriesProgramView } from './SeriesProgramView.mjs';
import { Series } from '../domain/entities/Series.mjs';
import { YamlSeriesRepository } from '../adapters/yaml/YamlSeriesRepository.mjs';
import { YamlOccurrenceRepository } from '../adapters/yaml/YamlOccurrenceRepository.mjs';
import { LocalDate } from '../domain/value-objects/LocalDate.mjs';
import { WEEKDAYS } from '../../portable/occurrences.mjs';

const ids = { householdId: 'home', seriesId: 'series-a' };
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const DAY = WEEKDAYS[LocalDate.parse('2030-01-06').weekdayIndex()];
const ROW_A = '3f2a8c10-0000-4000-8000-000000000001';

function seriesPlain(overrides = {}) {
  return {
    id: 'series-a',
    title: 'Series A',
    status: 'active',
    recurrence: { timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: DAY, since: '2029-12-30' }] },
    sections: [{ id: 'main', title: 'Main', items: ['item-a', 'item-b'] }],
    items: [
      { id: 'item-a', title: 'Item A', target: 'song:1', action: 'Play', rule: { kind: 'rotate', values: ['song:1', 'song:2'] }, availability: {} },
      { id: 'item-b', title: 'Item B', target: 'video:9', action: 'Play', availability: {} },
    ],
    standing: ['user:parent-1', 'user:child-1'],
    itemAliases: { [ROW_A]: 'item-a' },
    options: { resume: false, seconds: 0, fixed_order: true },
    ...overrides,
  };
}

describe('SeriesProgramView: the program read from the series files alone', () => {
  let home;
  let view;
  const agendas = () => path.join(home, 'agendas');
  const writeYaml = (rel, value) => {
    ensureDir(path.dirname(path.join(agendas(), rel)));
    writeFile(path.join(agendas(), rel), yaml.dump(value));
  };

  beforeEach(async () => {
    home = await createTempDir(path.join(tmpdir(), 'agenda-view-'));
    const agendasDir = () => path.join(home, 'agendas');
    view = new SeriesProgramView({
      series: new YamlSeriesRepository({ agendasDir }),
      occurrences: new YamlOccurrenceRepository({ agendasDir }),
      logger: quiet,
    });
    writeYaml('series-a.yml', { schema: 'agenda-series/v3', version: 3, ...seriesPlain() });
  });
  afterEach(() => deleteDir(home));

  it('keys each row by the item\'s first alias (else its slug), carries the play options, and seats the standing people', async () => {
    const { document: program } = await view.readProgram(ids);
    expect(Object.keys(program.rows)).toEqual([ROW_A, 'item-b']);
    expect(program.sections).toEqual([{ uid: 'main', title: 'Main', rows: [ROW_A, 'item-b'] }]);
    expect(program.metadata).toEqual({ resume: false, seconds: 0, fixed_order: true });
    expect(program.people.map((entry) => entry.id)).toEqual(['user-parent-1', 'user-child-1']);
    expect(program.rows[ROW_A].rule).toEqual({ kind: 'rotate', values: ['song:1', 'song:2'] });
  });

  it('reads the v2 series document from the series, at its version', async () => {
    const found = await view.readSeries(ids);
    expect(found.document).toMatchObject({
      schema: 'agenda-series/v2', household_id: 'home', series_id: 'series-a', revision: 3, title: 'Series A', status: 'active',
      calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: DAY, rollover: '03:00', since: '2029-12-30' },
    });
    expect(found.etag).toBe('"series-v3"');
    expect(await view.listSeriesIds({ householdId: 'home' })).toEqual(['series-a']);
  });

  it('takes a closed date\'s skip from its closed file, and facts from the first open date on from the open files', async () => {
    writeYaml('series-a/20300106.yml', {
      schema: 'agenda-occurrence/v1', version: 1, id: 'series-a/2030-01-06', origin: 'recurring', status: 'skipped',
      closed: { at: '2030-01-07T03:00:00.000Z', on: '2030-01-07' },
    });
    writeYaml('series-a/20300113.yml', {
      schema: 'agenda-occurrence/v1', version: 1, id: 'series-a/2030-01-13', origin: 'recurring', status: 'skipped',
    });
    const { document: program } = await view.readProgram(ids);
    expect(program.occurrences).toEqual({ '2030-01-06': { skipped: true }, '2030-01-13': { skipped: true } });
    // Every-date items start on the first open date.
    expect(program.rows['item-b'].span).toEqual({ from: '2030-01-07', until: null });
  });

  it('has no program for a series with no file, or with no meeting-day rule', async () => {
    expect(await view.readProgram({ ...ids, seriesId: 'series-b' })).toBeNull();
    writeYaml('series-a.yml', { schema: 'agenda-series/v3', version: 1, ...seriesPlain({ recurrence: { timezone: 'UTC', rolloverTime: '03:00', rules: [] } }) });
    expect(await view.readProgram(ids)).toBeNull();
    expect(await view.readSeries(ids)).toBeNull();
  });

  it('refuses an op after which an item on every date has nowhere to start (projection_invalid)', async () => {
    writeYaml('series-a.yml', { schema: 'agenda-series/v3', version: 1, ...seriesPlain({ items: seriesPlain().items.map((item) => ({ ...item, availability: { on: [] } })) }) });
    // No open date and no closed one: an item on every date cannot be placed.
    const current = await view.aggregate(ids);
    await expect(view.checkPending({ ...ids, series: current, occurrences: [] })).resolves.toBeUndefined();
    const next = structuredClone(current.toPlain());
    next.items.push({ id: 'always', title: 'Always', target: 'video:9', action: 'Play', rule: { kind: 'repeat' }, availability: {} });
    next.sections[0].items.push('always');
    await expect(view.checkPending({ ...ids, series: Series.fromPlain(next), occurrences: [] }))
      .rejects.toMatchObject({ code: 'projection_invalid', problems: ['availability_not_projected:always'] });
  });
});
