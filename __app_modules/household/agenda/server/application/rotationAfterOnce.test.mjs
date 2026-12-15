/**
 * A one-off (`once`) value on a held meeting moves no rotation (H9): the
 * next meeting's turn is the one after the rotation's own last value, before
 * the date is held and after, whichever way held reads go.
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
import { HeldStateReader } from './heldHistory.mjs';
import { SeriesColumns } from './usecases/SeriesColumns.mjs';
import { SyncSeriesFromProgram } from './usecases/SyncSeriesFromProgram.mjs';
import { CloseDueOccurrences } from './usecases/CloseDueOccurrences.mjs';
import { YamlSeriesRepository } from '../adapters/yaml/YamlSeriesRepository.mjs';
import { YamlOccurrenceRepository } from '../adapters/yaml/YamlOccurrenceRepository.mjs';
import { YamlAgendaHousekeeping } from '../adapters/housekeeping/YamlAgendaHousekeeping.mjs';
import backfill from '../adapters/housekeeping/steps/2026-12-15-backfill-closed-occurrences.mjs';
import { SeriesSerialization } from './SeriesSerialization.mjs';
import { WrittenListSchedule } from '../adapters/writtenList/WrittenListSchedule.mjs';
import { WrittenListContents, WrittenListPresentation } from '../adapters/writtenList/WrittenListContents.mjs';
import { launchActivity, knownPeople } from '../testing/occurrenceFakes.mjs';
import { OccurrenceId } from '../domain/ids.mjs';

const ids = { householdId: 'home', seriesId: 'series-a' };
const series = {
  schema: 'agenda-series/v2', household_id: 'home', series_id: 'series-a', revision: 0, title: 'Series A', status: 'active',
  calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: 'sunday', rollover: '03:00' },
};
const span = { from: '2030-01-06', until: null };
const program = {
  schema: 'agenda-program/v1', household_id: 'home', series_id: 'series-a', revision: 1,
  people: [
    { id: 'p1', person: { kind: 'user', id: 'parent-1' } },
    { id: 'c1', person: { kind: 'user', id: 'child-1' } },
  ],
  sections: [{ uid: 'main', title: 'Main', rows: ['a', 's'] }],
  rows: {
    a: { title: 'Item A', item: { input: 'app:item-a', action: 'Open' }, rule: { kind: 'repeat' }, span },
    s: { title: 'Song', item: { action: 'Play' }, rule: { kind: 'rotate', values: ['song:1', 'song:2', 'song:3'] }, span },
  },
  occurrences: {},
};
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

let dir;
let reads = 'closed';
let now;
let service;
let occurrences;
let closing;
const clock = () => now;
const seriesDir = () => path.join(dir, 'agendas', 'series', 'series-a');
const listFile = (occurrenceId) => path.join(seriesDir(), 'plans', `${OccurrenceId.parse(occurrenceId).legacyPlanId()}.yml`);
const listOf = (occurrenceId) => yaml.load(readFileSync(listFile(occurrenceId), 'utf8'));
const inputs = (plan) => Object.fromEntries(plan.list.sections.flatMap((section) => section.items.map((item) => [item.uid, item.input ?? null])));
const occurrence = (occurrenceId) => occurrences.get({ householdId: 'home', occurrenceId: OccurrenceId.parse(occurrenceId) });

/** A tap on the TV: the launch marks the date, as ItemLaunched does. */
async function launched(occurrenceId, at) {
  const found = await occurrence(occurrenceId);
  found.markLaunched(new Date(at));
  await occurrences.save({ householdId: 'home', occurrence: found, expectedVersion: found.version });
}

/** The job's pass at an instant: the legacy keep (hold, then write), then the closing job. */
async function pass(at) {
  now = new Date(at);
  await service.keepCurrent(ids);
  await closing.execute(ids);
  await service.rewriteLists(ids);
}

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-rotation-'));
  now = new Date('2030-01-03T12:00:00Z');
  const pathForHousehold = () => dir;
  const store = new YamlProgramStore({ pathForHousehold, lanes: new AgendaWriteLanes() });
  const seriesModel = new YamlSeriesRepository({ pathForHousehold });
  occurrences = new YamlOccurrenceRepository({ pathForHousehold });
  const serialization = new SeriesSerialization();
  const materializer = () => 'series';
  const seriesColumns = new SeriesColumns({ series: seriesModel, occurrences, materializer, logger: quiet });
  const sync = new SyncSeriesFromProgram({ store, series: seriesModel, occurrences, logger: quiet, serialization });
  const heldState = new HeldStateReader({ store, repository: occurrences, heldReads: () => reads, logger: quiet });
  const directory = { resolve: async () => ({ display: { name: 'Person', avatar: null }, active: true }) };
  const writer = new OccurrenceWriter({ store, directory, sequenceSource: { sequence: async () => ({ ids: [], title: 'None' }) }, clock, logger: quiet, seriesColumns, heldState });
  service = new AgendaProgramService({ store, writer, clock, logger: quiet, materializer, heldState, syncSeries: (input) => sync.execute(input) });
  closing = new CloseDueOccurrences({
    schedule: new WrittenListSchedule({ store }), occurrences, launchActivity: launchActivity(),
    contents: new WrittenListContents({ store }), presentation: new WrittenListPresentation(),
    directory: knownPeople(['user:parent-1', 'user:child-1']), clock, logger: quiet, serialization,
  });

  mkdirSync(path.join(seriesDir(), 'plans'), { recursive: true });
  writeFileSync(path.join(seriesDir(), 'series.yml'), yaml.dump(series));
  await store.writeProgram({ ...ids, document: program });
  await service.syncFromProgram(ids);
  // Sundays the 6th and 13th held; the backfill writes their closed files, as a deploy does.
  await service.keepCurrent(ids);
  now = new Date('2030-01-07T12:00:00Z');
  await service.keepCurrent(ids);
  await new YamlAgendaHousekeeping({ pathForHousehold, steps: [backfill], clock, logger: quiet, occurrences }).runPending({ householdId: 'home' });
  await launched('series-a/2030-01-13', '2030-01-13T20:00:00Z');
  await pass('2030-01-14T12:00:00Z');
});
afterEach(() => {
  reads = 'closed';
  rmSync(dir, { recursive: true, force: true });
});

describe('a rotation after a held meeting that played a one-off value', () => {
  const planner = (command, opId) => service.applyCommands({ ...ids, commands: [{ ...command, op_id: opId }], actor: 'parent-1', device: null });
  const song = (occurrenceId) => inputs(listOf(occurrenceId)).s;

  for (const mode of ['closed', 'legacy']) {
    it(`goes on from the rotation's own last value once the date is held (held reads ${mode})`, async () => {
      reads = mode;
      const next = song('series-a/2030-01-27');
      await planner({ type: 'set-cell', date: '2030-01-20', row: 's', value: { input: 'song:9', once: true } }, 'once-20');
      expect(song('series-a/2030-01-20')).toBe('song:9');
      // While the 20th is open the 27th takes the turn the 20th would have had.
      const whileOpen = song('series-a/2030-01-27');
      expect(whileOpen).not.toBe(next);
      await launched('series-a/2030-01-20', '2030-01-20T19:00:00Z');
      await pass('2030-01-21T12:00:00Z');
      expect(song('series-a/2030-01-27')).toBe(whileOpen);
      const table = await service.table({ ...ids, from: '2030-01-27', count: 1 });
      expect(table.columns[0].rows.find((row) => row.rowId === 's').item.input).toBe(whileOpen);
      // The held values are still what played, and the two held stores agree (no false held diff).
      expect((await service.heldValues(ids)).s).toBe('song:9');
    });

    it(`still flags the same one-off on the next Sunday as a repeat once the first is held (held reads ${mode})`, async () => {
      reads = mode;
      const flagsOn = async (date) => (await service.table({ ...ids, from: date, count: 1 })).columns[0].rows.find((row) => row.rowId === 's').flags;
      await planner({ type: 'set-cell', date: '2030-01-20', row: 's', value: { input: 'song:9', once: true } }, 'once-20');
      await planner({ type: 'set-cell', date: '2030-01-27', row: 's', value: { input: 'song:9', once: true } }, 'once-27');
      expect(await flagsOn('2030-01-27')).toContain('repeats_last');
      await launched('series-a/2030-01-20', '2030-01-20T19:00:00Z');
      await pass('2030-01-21T12:00:00Z');
      expect(song('series-a/2030-01-27')).toBe('song:9');
      expect(await flagsOn('2030-01-27')).toContain('repeats_last');
    });
  }
});
