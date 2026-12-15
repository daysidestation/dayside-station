/**
 * Reads never write or lock (Phase 3): opening the planner's table or the
 * screen menu leaves the data tree byte-for-byte as it was and never waits on
 * the series write lane. Holding passed meetings, finishing a half-saved
 * meeting-day change and writing missing lists belong to the job and to commands.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlProgramStore } from '../adapters/YamlProgramStore.mjs';
import { AgendaWriteLanes } from '../adapters/AgendaWriteLanes.mjs';
import { OccurrenceWriter } from './OccurrenceWriter.mjs';
import { AgendaProgramService } from './AgendaProgramService.mjs';
import { YamlAgendaRepository } from '../adapters/YamlAgendaRepository.mjs';
import { AgendaContentAdapter } from '../adapters/AgendaContentAdapter.mjs';
import { AgendaLaunchRefCodec } from '../adapters/AgendaLaunchRefCodec.mjs';
import { AgendaMenuProjector } from './AgendaMenuProjector.mjs';
import { ProgramJobs } from './ProgramJobs.mjs';
import { EmbeddedListCodec } from '../../../../../__capabilities/content-catalog/server/list-codec.mjs';
import { ListMenuProjector } from '../../../../../__capabilities/content-catalog/server/list-menu-projector.mjs';
import { treeFingerprint } from '../testing/treeFingerprint.mjs';
import { writtenListFile } from '../testing/writtenListIds.mjs';
import { itemTypesOf } from '../testing/launchWiring.mjs';

const ids = { householdId: 'home', seriesId: 'series-a' };
// Meets on Sundays (2030-01-06 is one); a meeting date has passed at 03:00 UTC the day after.
const series = {
  schema: 'agenda-series/v2',
  household_id: 'home',
  series_id: 'series-a',
  revision: 0,
  title: 'Series A',
  status: 'active',
  calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: 'sunday', rollover: '03:00' },
};
const span = { from: '2030-01-06', until: null };
const program = (extra = {}) => ({
  schema: 'agenda-program/v1',
  household_id: 'home',
  series_id: 'series-a',
  revision: 1,
  people: [{ id: 'p1', person: { kind: 'user', id: 'parent-1' } }],
  sections: [{ uid: 'main', rows: ['a', 'r'] }],
  rows: {
    a: { title: 'Item A', item: { input: 'app:item-a', action: 'Open' }, rule: { kind: 'repeat' }, span },
    r: { title: 'Turn', item: {}, rule: { kind: 'rotate', values: ['x:1', 'x:2', 'x:3'] }, span },
  },
  occurrences: {},
  ...extra,
});

const directory = { resolve: async () => ({ display: { name: 'Parent 1', avatar: null }, active: true }) };
const sequenceSource = { sequence: async () => ({ ids: [], title: 'None' }) };
const logs = [];
const logger = {
  info: (event, data) => logs.push({ event, data }),
  warn: (event, data) => logs.push({ event, data }),
  error: (event, data) => logs.push({ event, data }),
  debug: () => {},
};
const events = (name) => logs.filter((entry) => entry.event === name);

let dir;
let now;
let store;
let service;
const clock = () => now;
const seriesDir = () => path.join(dir, 'agendas', 'series', 'series-a');
const listItems = (date) => {
  const file = path.join(seriesDir(), 'plans', writtenListFile(date));
  return yaml.load(readFileSync(file, 'utf8')).list.sections.flatMap((section) => section.items);
};

async function setUp(document = program()) {
  mkdirSync(path.join(seriesDir(), 'plans'), { recursive: true });
  writeFileSync(path.join(seriesDir(), 'series.yml'), yaml.dump(series));
  await store.writeProgram({ ...ids, document });
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-reads-'));
  logs.length = 0;
  store = new YamlProgramStore({ pathForHousehold: () => dir, lanes: new AgendaWriteLanes() });
  const writer = new OccurrenceWriter({ store, directory, sequenceSource, clock, logger });
  service = new AgendaProgramService({ store, writer, clock, logger });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** The job wrote 2030-01-06 and 2030-01-13 on the Saturday; it is now Monday noon, past the rollover, and no job has run since. */
async function passedNotHeld() {
  await setUp();
  now = new Date('2030-01-05T12:00:00Z');
  await service.keepCurrent(ids);
  now = new Date('2030-01-07T12:00:00Z');
}

describe('the planner table', () => {
  it('writes nothing', async () => {
    await passedNotHeld();
    const before = treeFingerprint(dir);
    await service.table(ids);
    expect(treeFingerprint(dir)).toEqual(before);
    expect(events('agenda.occurrence.held')).toEqual([]);
  });

  it('shows a passed, not-yet-held date from its written list without writing (Review Focus 3)', async () => {
    await passedNotHeld();
    const before = treeFingerprint(dir);
    const table = await service.table({ ...ids, from: '2030-01-06', count: 2 });
    expect(treeFingerprint(dir)).toEqual(before);

    const [passed, open] = table.columns;
    expect(passed).toMatchObject({ date: '2030-01-06', held: true, pendingHold: true });
    const written = listItems('2030-01-06');
    expect(passed.rows.map((row) => [row.rowId, row.item.input])).toEqual(written.map((item) => [item.uid, item.input]));
    expect(open).toMatchObject({ date: '2030-01-13', held: false });

    // Once the job has held it, the table reads the same, without the pending mark.
    await service.keepCurrent(ids);
    const after = await service.table({ ...ids, from: '2030-01-06', count: 2 });
    expect(after.columns[0].pendingHold).toBeUndefined();
    expect(after.columns[0].rows).toEqual(passed.rows);
    expect(after.columns[1]).toEqual(open);
  });

  it('shows a passed date with no written list as the job will fill it in, and leaves the writing to the job', async () => {
    await passedNotHeld();
    await service.keepCurrent(ids);
    // 2030-01-06 is held; 2030-01-13 passes with its list gone.
    now = new Date('2030-01-14T12:00:00Z');
    rmSync(path.join(seriesDir(), 'plans', writtenListFile('2030-01-13')));
    const before = treeFingerprint(dir);
    const table = await service.table({ ...ids, from: '2030-01-06', count: 2 });
    expect(table.columns[0]).toMatchObject({ date: '2030-01-06', held: true });
    expect(table.columns[0].pendingHold).toBeUndefined();
    expect(table.columns[1]).toMatchObject({ date: '2030-01-13', held: true, pendingHold: true });
    expect(treeFingerprint(dir)).toEqual(before);
    expect(events('agenda.occurrence.backfilled')).toEqual([]);

    // Its rows are the ones the job fills it in with, and the dates after it follow on from them.
    const pendingRows = table.columns[1].rows;
    expect(pendingRows.map((row) => row.rowId)).toEqual(['a', 'r']);
    const shown = await service.table({ ...ids, from: '2030-01-06', count: 3 });
    await service.keepCurrent(ids);
    expect(events('agenda.occurrence.backfilled').map((entry) => entry.data.date)).toEqual(['2030-01-13']);
    const after = await service.table({ ...ids, from: '2030-01-06', count: 3 });
    expect(after.columns[1].rows).toEqual(pendingRows);
    expect(after.columns[2]).toEqual(shown.columns[2]);
  });

  it("reads a half-finished meeting-day change with the program's day and finishes nothing", async () => {
    // The program was saved as meeting on Mondays from 2030-01-07; series.yml still says Sunday.
    await setUp(program({ meeting_day: { day: 'monday', since: '2030-01-07' } }));
    now = new Date('2030-01-03T12:00:00Z');
    const before = treeFingerprint(dir);
    const table = await service.table(ids);
    expect(table.current.date).toBe('2030-01-07');
    expect(table.series.calendar.meeting_day).toBe('monday');
    expect(treeFingerprint(dir)).toEqual(before);
    expect(events('agenda.series.meeting_day_finished')).toEqual([]);
  });

  it('resolves while the series lane is held', async () => {
    await passedNotHeld();
    let release;
    const held = store.withSeriesLane(ids, () => new Promise((resolve) => { release = resolve; }));
    try {
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('table waited for the lane')), 1000));
      const table = await Promise.race([service.table(ids), timeout]);
      expect(table.columns.length).toBeGreaterThan(0);
    } finally {
      release?.();
      await held;
    }
  });
});

describe('the screen menu', () => {
  /** The TV's source over the real store and service; `requestKeep` asks a real ProgramJobs on a hand-run scheduler. */
  function screen() {
    const scheduled = [];
    const scheduler = { after: (_ms, task) => { scheduled.push(task); return () => {}; }, every: () => () => {} };
    const kept = [];
    const keeping = { keepCurrent: async (keepIds) => { kept.push(keepIds.seriesId); return service.keepCurrent(keepIds); } };
    const jobs = new ProgramJobs({ householdId: 'home', store, service: keeping, clock, logger, scheduler });
    const asked = [];
    const repository = new YamlAgendaRepository({ pathForHousehold: () => dir, listCodec: EmbeddedListCodec });
    const projector = new AgendaMenuProjector({
      listProjector: new ListMenuProjector(),
      codec: new AgendaLaunchRefCodec(),
      resolveTarget: async () => ({ kind: 'content' }),
      catalog: itemTypesOf(() => null),
      logger,
    });
    const adapter = new AgendaContentAdapter({
      repository, projector, clock, logger, householdId: 'home',
      programs: { store, service },
      resolveHousehold: async () => 'home',
      requestKeep: (keepIds) => { asked.push(keepIds); jobs.request(keepIds); },
    });
    const menu = () => adapter.getList('agenda:series-a', { viewer: {}, participantLaunchVersion: 1 });
    const runScheduled = async () => {
      while (scheduled.length) {
        await scheduled.shift()();
      }
    };
    return { menu, asked, kept, runScheduled };
  }

  it('writes nothing, even with passed meetings not yet held', async () => {
    await passedNotHeld();
    const { menu } = screen();
    const before = treeFingerprint(dir);
    const served = await menu();
    expect(served.title).toBe('Series A · Sun Jan 13');
    expect(treeFingerprint(dir)).toEqual(before);
  });

  it('serves the fallback for a missing list and asks the job once', async () => {
    await passedNotHeld();
    rmSync(path.join(seriesDir(), 'plans', writtenListFile('2030-01-13')));
    const { menu, asked, kept, runScheduled } = screen();
    const before = treeFingerprint(dir);
    const first = await menu();
    const second = await menu();
    expect(treeFingerprint(dir)).toEqual(before);
    expect(first.notice).toBe("Showing Sun Jan 6's list");
    expect(second.notice).toBe("Showing Sun Jan 6's list");
    // The screen is told its list is on its way, so it asks again shortly.
    expect(first.pendingList).toBe(true);
    expect(asked).toEqual([ids, ids]);
    await runScheduled();
    expect(kept).toEqual(['series-a']);
    expect(events('agenda.program.keep_requested')).toHaveLength(1);
  });

  it('serves the written list once the job has run', async () => {
    await passedNotHeld();
    rmSync(path.join(seriesDir(), 'plans', writtenListFile('2030-01-13')));
    const { menu, runScheduled } = screen();
    await menu();
    await runScheduled();
    const served = await menu();
    expect(served.title).toBe('Series A · Sun Jan 13');
    expect(served.notice).toBeUndefined();
    expect(served.pendingList).toBeUndefined();
  });
});
