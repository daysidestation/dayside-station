/**
 * The planner's own edits on the series, at the route (Phase 10, PR 1b). The
 * planner sends each edit as the series commands that say what it changed
 * (seriesCommandsFor), with its own words for it (`said`): they land in the
 * series files, reach the TV list at once and are one op of the series
 * journal, which "Changes this week" lists with who made it. A row's settings
 * are the item's default parameters, written back as the row's settings by
 * the item type, so the table and a launch read them. The table carries no
 * revision and no ETag. After a rollback, an op of the series planner can no
 * longer be undone (the program plans again), but a date's own change can.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { createTempDir, deleteDir, ensureDir, readTextFromPath, writeFile } from '#system/utils/FileIO.mjs';
import { createAdminAgendasRouter } from './adminAgendas.mjs';
import { YamlProgramStore } from '../adapters/YamlProgramStore.mjs';
import { AgendaWriteLanes } from '../adapters/AgendaWriteLanes.mjs';
import { YamlSeriesRepository } from '../adapters/yaml/YamlSeriesRepository.mjs';
import { YamlOccurrenceRepository } from '../adapters/yaml/YamlOccurrenceRepository.mjs';
import { YamlJournal } from '../adapters/yaml/YamlJournal.mjs';
import { ApplyCommands } from '../application/usecases/ApplyCommands.mjs';
import { Undo } from '../application/usecases/Undo.mjs';
import { SeriesSerialization } from '../application/SeriesSerialization.mjs';
import { OccurrenceWriter } from '../application/OccurrenceWriter.mjs';
import { AgendaProgramService } from '../application/AgendaProgramService.mjs';
import { SeriesColumns } from '../application/usecases/SeriesColumns.mjs';
import { SyncSeriesFromProgram, SeriesSyncState } from '../application/usecases/SyncSeriesFromProgram.mjs';
import { ResolveLaunchSource } from '../application/usecases/ResolveLaunchSource.mjs';
import { asJournaledDateOwn, dateOwnCommandCheck } from '../application/dateOwnCommands.mjs';
import { SwitchPlanner } from '../application/usecases/SwitchPlanner.mjs';
import { SeriesProgramView } from '../application/SeriesProgramView.mjs';
import { meetingDayCheck } from '../application/meetingDayCheck.mjs';
import { changeEntries } from '../application/dateChangeEntries.mjs';
import { launchEntryOf } from '../application/launchEntries.mjs';
import { ConsumerRegistryItemTypes } from '../adapters/itemTypes/ConsumerRegistryItemTypes.mjs';
import { YamlAgendaSettings } from '../adapters/yaml/YamlAgendaSettings.mjs';
import { YamlAgendaHousekeeping } from '../adapters/housekeeping/YamlAgendaHousekeeping.mjs';
import { writtenListFile } from '../testing/writtenListIds.mjs';
import { HeldStateReader } from '../application/heldHistory.mjs';
import { applyCommand } from '../../portable/programCommands.mjs';
import { seriesCommandsFor } from '../../portable/seriesCommandsFor.mjs';

const HOUSEHOLD = 'home';
const BASE = '/api/v1/admin/content/agendas';
const ids = { householdId: HOUSEHOLD, seriesId: 'series-a' };
const legacySeries = {
  schema: 'agenda-series/v2', household_id: HOUSEHOLD, series_id: 'series-a', revision: 0, title: 'Series A', status: 'active',
  calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: 'sunday', rollover: '03:00' },
};
const span = { from: '2030-01-01', until: null };
const setup = (settings) => ({ schema: 'agenda-activity-setup/v1', action: 'open', participants: { mode: 'plan' }, consumer: { id: 'item-type-a', version: 1 }, settings });
const program = {
  schema: 'agenda-program/v1', household_id: HOUSEHOLD, series_id: 'series-a', revision: 1,
  people: [{ id: 'p1', person: { kind: 'user', id: 'parent-1' } }, { id: 'c1', person: { kind: 'user', id: 'child-1' } }],
  sections: [{ uid: 'main', title: 'Main', rows: ['a', 'b', 'g'] }],
  rows: {
    a: { title: 'Item A', item: { input: 'app:item-a', action: 'Open' }, rule: { kind: 'repeat' }, span },
    b: { title: 'Item B', item: { input: 'video:1', action: 'Play' }, rule: { kind: 'repeat' }, span },
    g: { title: 'Game', item: { input: 'app:game', action: 'Open' }, rule: { kind: 'repeat' }, span, setup: setup({ rounds: 1, modes: { c1: 'text' } }) },
  },
  occurrences: {},
};
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

// An item type with a parameter schema whose settings document is `{rounds, modes: {<person>: mode}}`.
const itemType = {
  id: 'item-type-a', version: 1, schemaVersion: 1,
  remapParticipantKeys: ({ settings, keyMap }) => ({
    ...settings,
    modes: Object.fromEntries(Object.entries(settings.modes ?? {}).filter(([key]) => keyMap[key] !== null).map(([key, mode]) => [keyMap[key] ?? key, mode])),
  }),
  migrate: (parameters) => ({
    itemType: 'item-type-a', schemaVersion: 1,
    item: parameters.item.rounds === undefined ? {} : { rounds: parameters.item.rounds },
    perParticipant: Object.fromEntries(Object.entries(parameters.item.modes ?? {}).map(([ref, mode]) => [ref, { mode }])),
  }),
  settingsOf: ({ parameters, settings }) => ({
    ...settings, rounds: parameters.item.rounds,
    modes: Object.fromEntries(Object.entries(parameters.perParticipant).map(([ref, values]) => [ref, values.mode])),
  }),
};
const catalog = new ConsumerRegistryItemTypes({ registry: { resolve: () => null, get: (ref) => (ref?.id === itemType.id ? itemType : null) } });

let home;
let app;
let service;
const now = new Date('2030-01-03T12:00:00Z');
const listFile = (date) => path.join(home, 'agendas', 'series', 'series-a', 'plans', writtenListFile(date));
const readList = (date = '2030-01-06') => yaml.load(readTextFromPath(listFile(date)));
const listTitles = (date = '2030-01-06') => readList(date).list.sections.flatMap((section) => section.items.map((item) => item.title));
const post = (url, body) => request(app).post(`${BASE}${url}`).set('X-Dayside-Client', 'planner-test').send(body);
const table = async () => (await request(app).get(`${BASE}/series-a/table?from=2030-01-06&count=3`)).body;

beforeEach(async () => {
  home = await createTempDir(path.join(tmpdir(), 'agenda-planner-ui-'));
  const pathForHousehold = () => home;
  ensureDir(path.join(home, 'agendas', 'series', 'series-a', 'plans'));
  writeFile(path.join(home, 'agendas', 'config.yml'), 'enabled: true\nmaterializer: series\nheld_reads: closed\n');
  const settings = new YamlAgendaSettings({ pathForHousehold, logger: quiet });
  const materializer = () => settings.materializer(HOUSEHOLD);
  const heldReads = () => settings.heldReads(HOUSEHOLD);
  const planner = () => settings.planner(HOUSEHOLD);
  writeFile(path.join(home, 'agendas', 'series', 'series-a', 'series.yml'), yaml.dump(legacySeries));
  const clock = () => now;
  const raw = new YamlProgramStore({ pathForHousehold, lanes: new AgendaWriteLanes() });
  await raw.writeProgram({ ...ids, document: program });
  const seriesModel = new YamlSeriesRepository({ pathForHousehold });
  const occurrences = new YamlOccurrenceRepository({ pathForHousehold });
  const parametersOf = (input) => catalog.legacyParameters(input);
  const settingsOf = (input) => catalog.legacySettings(input);
  const view = new SeriesProgramView({ store: raw, series: seriesModel, occurrences, planner, parametersOf, settingsOf, logger: quiet });
  const store = view.wrap();
  const serialization = new SeriesSerialization();
  const journal = new YamlJournal({ pathForHousehold, householdId: HOUSEHOLD, clock, logger: quiet });
  const syncState = new SeriesSyncState();
  const sync = new SyncSeriesFromProgram({ store: raw, series: seriesModel, occurrences, parametersOf, serialization, state: syncState, logger: quiet });
  const seriesColumns = new SeriesColumns({ series: seriesModel, occurrences, materializer, syncState, logger: quiet });
  const heldState = new HeldStateReader({ store, repository: occurrences, heldReads, logger: quiet });
  const writer = new OccurrenceWriter({
    store, directory: { resolve: async () => ({ display: { name: 'Person', avatar: null }, active: true }) },
    sequenceSource: { sequence: async () => ({ ids: [], title: 'None' }) }, clock, logger: quiet, seriesColumns, heldState,
  });
  const itemIds = async (input) => {
    const aggregate = await seriesModel.get(input);
    return Object.fromEntries(Object.keys(aggregate.itemAliases ?? {}).map((rowId) => [rowId, aggregate.canonicalItemId(rowId)]));
  };
  const dateChanges = async (input) => {
    const aggregate = await seriesModel.get(input);
    const rows = new Map(Object.entries(aggregate.itemAliases ?? {}).map(([rowId, slug]) => [slug, rowId]));
    return changeEntries(await journal.dateChanges(input), (itemId) => rows.get(itemId) ?? null);
  };
  service = new AgendaProgramService({
    store, writer, clock, logger: quiet, materializer, heldState, planner, itemIds, dateChanges,
    syncSeries: (input) => (materializer() === 'series' && planner() !== 'series' ? sync.execute(input) : null),
  });
  await service.writeLists({ ids, now });
  await sync.execute(ids);
  const apply = new ApplyCommands({ series: seriesModel, occurrences, journal, clock, serialization, logger: quiet });
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { sub: 'parent-1', roles: ['parent'] };
    next();
  });
  app.use(BASE, createAdminAgendasRouter({
    householdId: HOUSEHOLD, planning: {}, program: service, logger: quiet,
    seriesCommands: {
      materializer, planner, apply, undo: new Undo({ series: seriesModel, occurrences, journal, serialization, applyCommands: apply }),
      knowsOp: async (opId) => (await journal.find(opId)).length > 0,
      commandsOf: async (opId) => (await journal.find(opId)).filter((record) => record.state === 'applied').map((record) => asJournaledDateOwn(record.command)),
      accepts: dateOwnCommandCheck({ series: seriesModel, occurrences, bonusMeetings: () => service.bonusMeetings() }),
      bonusMeetings: () => service.bonusMeetings(),
      changed: (scope) => service.rewriteLists(scope),
      checkRecurrence: meetingDayCheck({ series: seriesModel, occurrences, clock }),
      plannerUiReady: () => true,
      switchPlanner: new SwitchPlanner({
        series: { activeIds: async () => ['series-a'] },
        sync: (input) => sync.execute(input),
        settings: { set: (input) => new YamlAgendaHousekeeping({ pathForHousehold, steps: [], clock, logger: quiet }).setSetting(input) },
        rewrite: (input) => service.rewriteLists(input),
        archive: (input) => new YamlAgendaHousekeeping({ pathForHousehold, steps: [], clock, logger: quiet }).archiveSeriesFiles(input),
        planner, materializer, heldReads,
        project: (input) => view.project(input),
        store: raw, clock, logger: quiet,
      }),
    },
  }));
});
afterEach(() => deleteDir(home));

/** One planner edit as the planner sends it under `planner: series`: what it changed, as series commands, with its words. */
async function edit(opId, command, shown = null) {
  const before = shown ?? (await table());
  const after = applyCommand(before.program, command, { currentDate: before.current.date, calendar: before.series.calendar }).program;
  const commands = seriesCommandsFor({ before: before.program, after, seriesId: 'series-a', from: before.current.date, itemIds: before.itemIds, defaultsOf: before.defaultsOf });
  return post('/series-a/commands', { op_id: opId, commands, said: { type: command.type, row: command.row, date: command.date } });
}

describe('the planner\'s edits on the series', () => {
  it('the table under the series carries no revision and no ETag, and names each row\'s item', async () => {
    const onProgram = await table();
    expect(onProgram.revision).toBe(1);
    expect(onProgram.series.etag).toEqual(expect.any(String));
    expect(onProgram.planner).toBeUndefined();
    expect((await post('/settings/planner', { planner: 'series' })).status).toBe(200);
    const shown = await table();
    expect(shown.planner).toBe('series');
    expect(shown.itemIds).toEqual({ a: 'item-a', b: 'item-b', g: 'game' });
    expect(JSON.stringify(shown)).not.toMatch(/"(revision|etag|digest)"/i);
  });

  it('a pick lands in the date file, reaches the TV list at once, and is one entry of "Changes this week" with who made it', async () => {
    await post('/settings/planner', { planner: 'series' });
    const answer = await edit('op-pick', { type: 'set-cell', row: 'b', date: '2030-01-06', value: { input: 'video:7' } });
    expect(answer.status).toBe(200);
    expect(readList().list.sections[0].items.find((item) => item.title === 'Item B').input).toBe('video:7');
    expect((await table()).program.rows.b.cells['2030-01-06']).toEqual({ input: 'video:7' });
    const changes = await request(app).get(`${BASE}/series-a/journal?date=2030-01-06`);
    expect(changes.body.entries).toEqual([{
      op_id: 'op-pick', at: now.toISOString(), type: 'set-cell', said: { type: 'set-cell', row: 'b', date: '2030-01-06' }, actor: 'parent-1', device: 'planner-test',
    }]);
    const undone = await post('/series-a/commands/op-pick/undo', { op_id: 'op-pick-undo' });
    expect(undone.status).toBe(200);
    expect(readList().list.sections[0].items.find((item) => item.title === 'Item B').input).toBe('video:1');
  });

  it('a row\'s settings are its item\'s defaults: the table and the TV list say them, and a launch reads them', async () => {
    await post('/settings/planner', { planner: 'series' });
    const shown = await table();
    shown.defaultsOf = ({ row, refByEntry }) => ({
      itemType: 'item-type-a', schemaVersion: 1, item: { rounds: row.setup.settings.rounds },
      perParticipant: Object.fromEntries(Object.entries(row.setup.settings.modes).map(([id, mode]) => [refByEntry.get(id), { mode }])),
    });
    const changed = { ...shown.program.rows.g.setup, settings: { rounds: 4, modes: { c1: 'image', p1: 'reader' } } };
    expect((await edit('op-settings', { type: 'update-row', row: 'g', changes: { setup: changed } }, shown)).status).toBe(200);
    expect((await table()).program.rows.g.setup.settings).toEqual({ rounds: 4, modes: { c1: 'image', p1: 'reader' } });
    const plan = readList();
    const uid = plan.list.sections[0].items.find((item) => item.title === 'Game').uid;
    expect(plan.activity_settings[uid].settings).toEqual({ rounds: 4, modes: { c1: 'image', p1: 'reader' } });
    const resolver = new ResolveLaunchSource({ items: { read: async () => null }, catalog, directory: { display: async () => null }, resolveTarget: () => null, authorize: async () => true, logger: quiet });
    const parameters = resolver.storedParameters(launchEntryOf(plan, uid), { id: 'item-type-a', schemaVersion: 1, migrate: itemType.migrate });
    expect(parameters).toEqual({ itemType: 'item-type-a', schemaVersion: 1, item: { rounds: 4 }, perParticipant: { 'user:child-1': { mode: 'image' }, 'user:parent-1': { mode: 'reader' } } });
  });

  it('program entries from before the switch are listed as no longer undoable', async () => {
    const programEdit = await post('/series-a/commands', { commands: [{ op_id: 'p-1', type: 'set-cell', row: 'a', date: '2030-01-06', value: { input: 'app:item-a/2' } }] });
    expect(programEdit.status).toBe(200);
    await post('/settings/planner', { planner: 'series' });
    const changes = await request(app).get(`${BASE}/series-a/journal?date=2030-01-06`);
    expect(changes.body.entries.map((entry) => [entry.op_id, entry.undoable])).toEqual([['p-1', false]]);
  });

  it('after a rollback an op of the series planner is refused 409 planner_program; a date\'s own change still undoes', async () => {
    await post('/settings/planner', { planner: 'series' });
    expect((await edit('op-title', { type: 'update-row', row: 'a', changes: { title: 'First thing' } })).status).toBe(200);
    expect((await post('/series-a/commands', { op_id: 'op-hide', commands: [{ aggregate: 'series-a/2030-01-06', type: 'hide', itemId: 'item-b' }] })).status).toBe(200);
    expect((await post('/settings/planner', { planner: 'program' })).status).toBe(200);
    const refused = await post('/series-a/commands/op-title/undo', {});
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: 'planner_program', message: expect.stringMatching(/can no longer be undone/) });
    expect(listTitles()).toEqual(['First thing', 'Game']);
    expect((await post('/series-a/commands/op-hide/undo', {})).status).toBe(200);
    expect(listTitles()).toEqual(['First thing', 'Item B', 'Game']);
  });
});
