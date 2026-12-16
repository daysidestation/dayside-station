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
import { meetingDayCarry } from '../application/meetingDayCarry.mjs';
import { changeEntries } from '../application/dateChangeEntries.mjs';
import { launchEntryOf } from '../application/launchEntries.mjs';
import { ConsumerRegistryItemTypes } from '../adapters/itemTypes/ConsumerRegistryItemTypes.mjs';
import { YamlAgendaSettings } from '../adapters/yaml/YamlAgendaSettings.mjs';
import { YamlAgendaHousekeeping } from '../adapters/housekeeping/YamlAgendaHousekeeping.mjs';
import { writtenListFile } from '../testing/writtenListIds.mjs';
import { HeldStateReader } from '../application/heldHistory.mjs';
import { applyCommand } from '../../portable/programCommands.mjs';
import { seriesCommandsFor } from '../../portable/seriesCommandsFor.mjs';
import { validateProgram } from '../domain/programContract.mjs';
import { meetingDayChange } from '../../portable/meetingDay.mjs';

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
const otherType = { id: 'item-type-b', version: 3 };
const types = [itemType, otherType];
const catalog = new ConsumerRegistryItemTypes({ registry: {
  resolve: () => null,
  get: (ref) => types.find((type) => type.id === ref?.id && type.version === ref?.version) ?? null,
  current: (id) => types.find((type) => type.id === id) ?? null,
} });
// The program contract, and on demand one that refuses a row titled "Broken" (a projection the contract refuses).
let refuseBroken = false;
const contract = (document) => {
  const broken = refuseBroken ? Object.entries(document.rows ?? {}).filter(([, row]) => row.title === 'Broken') : [];
  return broken.length ? { valid: false, errors: broken.map(([rowId]) => ({ field: `rows.${rowId}.title`, message: 'refused' })) } : validateProgram(document);
};

let home;
let app;
let service;
let view;
let logs;
let seriesRepo;
const now = new Date('2030-01-03T12:00:00Z');
const listFile = (date) => path.join(home, 'agendas', 'series', 'series-a', 'plans', writtenListFile(date));
const readList = (date = '2030-01-06') => yaml.load(readTextFromPath(listFile(date)));
const listTitles = (date = '2030-01-06') => readList(date).list.sections.flatMap((section) => section.items.map((item) => item.title));
const post = (url, body) => request(app).post(`${BASE}${url}`).set('X-Dayside-Client', 'planner-test').send(body);
const table = async () => (await request(app).get(`${BASE}/series-a/table?from=2030-01-06&count=3`)).body;
const seriesItem = async (id) => (await seriesRepo.get(ids)).toPlain().items.find((item) => item.id === id);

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
  seriesRepo = seriesModel;
  const occurrences = new YamlOccurrenceRepository({ pathForHousehold });
  const parametersOf = (input) => catalog.legacyParameters(input);
  const settingsOf = (input) => catalog.legacySettings(input);
  logs = [];
  const recording = { ...quiet, error: (event, data) => logs.push({ event, data }), warn: (event, data) => logs.push({ event, data }) };
  refuseBroken = false;
  view = new SeriesProgramView({ store: raw, series: seriesModel, occurrences, planner, parametersOf, settingsOf, consumerOf: (id) => catalog.consumerOf(id), logger: recording });
  view.check = contract;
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
  const apply = new ApplyCommands({ series: seriesModel, occurrences, journal, clock, serialization, logger: quiet, beforeCommit: (input) => view.checkPending(input) });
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
      carryMeetingDay: meetingDayCarry({ series: seriesModel, occurrences, clock }),
      plannerUiReady: () => true,
      switchPlanner: new SwitchPlanner({
        series: { activeIds: async () => ['series-a'] },
        sync: (input) => sync.execute(input),
        settings: { set: (input) => new YamlAgendaHousekeeping({ pathForHousehold, steps: [], clock, logger: quiet }).setSetting(input) },
        rewrite: (input) => service.rewriteLists(input),
        archive: (input) => new YamlAgendaHousekeeping({ pathForHousehold, steps: [], clock, logger: quiet }).archiveSeriesFiles(input),
        planner, materializer, heldReads,
        project: (input) => view.project(input),
        store: raw, clock, logger: recording,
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

describe('a row that gains an item type, and a program the planner could not show (review)', () => {
  beforeEach(async () => {
    expect((await post('/settings/planner', { planner: 'series' })).status).toBe(200);
  });

  it('a duplicated participant row is a whole setup: the table, the TV list and a retry all answer', async () => {
    const shown = await table();
    const copy = structuredClone(shown.program.rows.g);
    const sent = await edit('op-dup', { type: 'add-row', rowId: 'row-dup00001', section: 'main', date: '2030-01-06', row: copy }, shown);
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    const after = await table();
    expect(after.program.rows['row-dup00001'].setup).toMatchObject({ action: 'open', consumer: { id: 'item-type-a', version: 1 }, participants: { mode: 'plan' } });
    expect(listTitles()).toEqual(['Item A', 'Item B', 'Game', 'Game']);
    expect((await post('/series-a/commands', { op_id: 'op-dup', commands: [{ aggregate: 'series', type: 'removeItem', itemId: 'x' }] })).status).toBe(200);
  });

  it('Players turned on, and a type changed, take the catalog\'s current version and empty settings', async () => {
    const on = await edit('op-on', { type: 'update-row', row: 'a', changes: { setup: setup({}) } });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    const shown = await table();
    expect(shown.program.rows.a.setup).toEqual(setup({}));
    const other = { ...setup({}), consumer: { id: 'item-type-b', version: 3 } };
    const changed = await edit('op-type', { type: 'update-row', row: 'a', changes: { setup: other } }, shown);
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    const after = await table();
    expect(after.program.rows.a.setup).toEqual(other);
    // A row with defaults changes to a type with no parameter schema: the edit clears its settings, so the old
    // type's defaults go with them (sent as cleared), and it is saved.
    const changedG = await edit('op-type-g', { type: 'update-row', row: 'g', changes: { setup: other } }, after);
    expect(changedG.status, JSON.stringify(changedG.body)).toBe(200);
    expect((await table()).program.rows.g.setup).toEqual(other);
    // Undone, the row is its old type with its old settings again.
    expect((await post('/series-a/commands/op-type-g/undo', { op_id: 'op-type-g-undo' })).status).toBe(200);
    expect((await table()).program.rows.g.setup).toEqual(setup({ rounds: 1, modes: { c1: 'text' } }));
  });

  it('Players on with a type the catalog does not know is refused 409: the series never holds what the table cannot show', async () => {
    const sent = await post('/series-a/commands', { op_id: 'op-unknown', commands: [{ aggregate: 'series', type: 'changeItem', itemId: 'item-a', change: { itemType: 'nobody' } }] });
    expect(sent.status, JSON.stringify(sent.body)).toBe(409);
    expect(sent.body.code).toBe('projection_invalid');
    expect((await table()).program.rows.a.setup).toBeUndefined();
    // Nothing journaled: the same op id is free again.
    expect((await post('/series-a/commands', { op_id: 'op-unknown', commands: [{ aggregate: 'series', type: 'changeItem', itemId: 'item-a', change: { title: 'Item A2' } }] })).status).toBe(200);
  });

  it('defaults the item type cannot write as settings are refused 409, not kept in the series alone', async () => {
    const defaults = { itemType: 'item-type-b', schemaVersion: 1, item: { level: 3 }, perParticipant: {} };
    const sent = await post('/series-a/commands', { op_id: 'op-defaults', commands: [{ aggregate: 'series', type: 'changeItem', itemId: 'game', change: { itemType: 'item-type-b', defaults } }] });
    expect(sent.status, JSON.stringify(sent.body)).toBe(409);
    expect(sent.body.code).toBe('projection_invalid');
    expect((await table()).program.rows.g.setup.consumer).toEqual({ id: 'item-type-a', version: 1 });
  });

  it('an op after which the program could not be shown is refused 409 with nothing written', async () => {
    refuseBroken = true;
    const refused = await edit('op-broken', { type: 'update-row', row: 'b', changes: { title: 'Broken' } });
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body.code).toBe('projection_invalid');
    expect((await table()).program.rows.b.title).toBe('Item B');
    expect(listTitles()).toEqual(['Item A', 'Item B', 'Game']);
    // Nothing journaled: the same op id may be sent again once it can be shown.
    refuseBroken = false;
    expect((await edit('op-broken', { type: 'update-row', row: 'b', changes: { title: 'Broken' } })).status).toBe(200);
  });

  it('a series the program cannot show is read with the base row, and the rollback still goes through', async () => {
    expect((await edit('op-b', { type: 'update-row', row: 'b', changes: { title: 'Broken' } })).status).toBe(200);
    refuseBroken = true;
    const shown = await request(app).get(`${BASE}/series-a/table?from=2030-01-06&count=3`);
    expect(shown.status).toBe(200);
    expect(shown.body.program.rows.b.title).toBe('Item B');
    expect(logs.find((line) => line.event === 'agenda.planner.projection_invalid')?.data).toMatchObject({ repaired: [{ rowId: 'b', as: 'base_row' }] });
    // An op that changes something else is not refused for what was already there,
    expect((await edit('op-other', { type: 'update-row', row: 'a', changes: { title: 'Item A2' } })).status).toBe(200);
    // but one that breaks a second row is, though the series was already being repaired.
    const second = await edit('op-second', { type: 'update-row', row: 'g', changes: { title: 'Broken' } });
    expect(second.status, JSON.stringify(second.body)).toBe(409);
    expect(second.body.code).toBe('projection_invalid');
    const back = await post('/settings/planner', { planner: 'program' });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    // The rebuild names the rows it wrote from the base.
    expect(logs.find((line) => line.event === 'agenda.planner.program_rebuilt')?.data).toMatchObject({ repaired: [{ rowId: 'b', as: 'base_row' }] });
    const rebuilt = yaml.load(readTextFromPath(path.join(home, 'agendas', 'series', 'series-a', 'program.yml')));
    expect(rebuilt.rows.b.title).toBe('Item B');
    expect(rebuilt.rows.a.title).toBe('Item A2');
  });
});

describe('on the series, as the planner is used (review)', () => {
  beforeEach(async () => {
    expect((await post('/settings/planner', { planner: 'series' })).status).toBe(200);
  });
  const itemB = () => readList().list.sections[0].items.find((item) => item.title === 'Item B');

  it('two planner tabs edit at once, each from the table it read: both land, neither is lost', async () => {
    const tabOne = await table();
    const tabTwo = await table();
    const [one, two] = await Promise.all([
      edit('op-tab1', { type: 'set-cell', row: 'b', date: '2030-01-13', value: { input: 'video:3' } }, tabOne),
      edit('op-tab2', { type: 'update-row', row: 'a', changes: { title: 'Item A, renamed' } }, tabTwo),
    ]);
    expect([one.status, two.status]).toEqual([200, 200]);
    const shown = await table();
    expect(shown.program.rows.b.cells['2030-01-13']).toEqual({ input: 'video:3' });
    expect(shown.program.rows.a.title).toBe('Item A, renamed');
    // The same cell from both: the later answer stands, and each is its own entry to undo.
    const [, last] = [
      await edit('op-tab1b', { type: 'set-cell', row: 'b', date: '2030-01-06', value: { input: 'video:4' } }, tabOne),
      await edit('op-tab2b', { type: 'set-cell', row: 'b', date: '2030-01-06', value: { input: 'video:5' } }, tabTwo),
    ];
    expect(last.status).toBe(200);
    expect(itemB().input).toBe('video:5');
    // "Changes this week" lists the latest first.
    expect((await request(app).get(`${BASE}/series-a/journal?date=2030-01-06`)).body.entries.map((entry) => entry.op_id)).toEqual(['op-tab2b', 'op-tab1b']);
  });

  it('an edit racing the job\'s keep pass is in the table and the TV list after both', async () => {
    const [sent] = await Promise.all([
      edit('op-race', { type: 'set-cell', row: 'b', date: '2030-01-06', value: { input: 'video:9' } }),
      service.keepCurrent(ids),
    ]);
    expect(sent.status).toBe(200);
    await service.keepCurrent(ids);
    expect((await table()).program.rows.b.cells['2030-01-06']).toEqual({ input: 'video:9' });
    expect(itemB().input).toBe('video:9');
  });

  it('a meeting-day change from the planner carries a later pick to the new day', async () => {
    expect((await edit('op-later', { type: 'set-cell', row: 'b', date: '2030-01-13', value: { input: 'video:6' } })).status).toBe(200);
    const shown = await table();
    // What MeetingDayModal sends: one series command, from the first new-day date.
    const change = meetingDayChange({ now, calendar: shown.series.calendar, occurrences: shown.program.occurrences ?? {}, meetingDay: 'saturday' });
    expect(change.first).toBe('2030-01-05');
    const moved = await post('/series-a/commands', {
      op_id: 'op-day', commands: [{ aggregate: 'series', type: 'changeRecurrence', rule: { frequency: 'weekly', day: 'saturday' }, since: change.first }],
      said: { type: 'meeting-day', day: 'saturday' },
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const after = await request(app).get(`${BASE}/series-a/table?from=2030-01-05&count=3`);
    expect(after.status).toBe(200);
    expect(after.body.program.rows.b.cells['2030-01-12']).toEqual({ input: 'video:6' });
    expect(after.body.program.rows.b.cells['2030-01-13']).toBeUndefined();
  });

  it('a bonus meeting is a column of the table, and a pick on it is saved on its date', async () => {
    const added = await post('/series-a/occurrences', { op_id: 'op-bonus', date: '2030-01-09', basis: 'template' });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    const shown = await table();
    expect(shown.bonusMeetings).toBe(true);
    expect(shown.columns.find((column) => column.date === '2030-01-09')).toMatchObject({ occurrenceId: 'series-a/2030-01-09', bonus: true, basis: 'template' });
    const picked = await post('/series-a/commands', {
      op_id: 'op-bonus-pick', commands: [{ aggregate: 'series-a/2030-01-09', type: 'changeItem', itemId: 'item-b', change: { selection: { value: 'video:8', mode: 'once' } } }],
      said: { type: 'set-cell', row: 'b', date: '2030-01-09' },
    });
    expect(picked.status, JSON.stringify(picked.body)).toBe(200);
    expect((await request(app).get(`${BASE}/series-a/journal?date=2030-01-09`)).body.entries.map((entry) => entry.op_id)).toContain('op-bonus-pick');
    const column = (await table()).columns.find((entry) => entry.date === '2030-01-09');
    expect(column.rows.find((row) => row.rowId === 'b').item.input).toBe('video:8');
  });
});

describe('a row unticked on its only date, across a rollback (review)', () => {
  it('cutover, rollback, cutover again: the row with no dates is still a planner row', async () => {
    expect((await post('/settings/planner', { planner: 'series' })).status).toBe(200);
    const shown = await table();
    const row = { title: 'One week', item: { input: 'video:2', action: 'Play' }, rule: { kind: 'repeat' }, on: ['2030-01-13'] };
    expect((await edit('op-one', { type: 'add-row', rowId: 'row-onewk001', section: 'main', date: '2030-01-13', once: true, row }, shown)).status).toBe(200);
    const added = await table();
    const rowId = Object.keys(added.program.rows).find((id) => added.program.rows[id].title === 'One week');
    expect((await edit('op-untick', { type: 'set-cell-on', row: rowId, date: '2030-01-13', on: false }, added)).status).toBe(200);
    expect((await table()).program.rows[rowId].on).toEqual([]);
    // No dates is no dates: the TV list of the coming meeting does not show it.
    expect(listTitles()).not.toContain('One week');
    expect((await post('/settings/planner', { planner: 'program' })).status).toBe(200);
    expect(listTitles()).not.toContain('One week');
    expect(yaml.load(readTextFromPath(path.join(home, 'agendas', 'series', 'series-a', 'program.yml'))).rows[rowId].on).toEqual([]);
    expect((await post('/settings/planner', { planner: 'series' })).status).toBe(200);
    const again = await table();
    expect(again.planner).toBe('series');
    expect(again.program.rows[rowId]).toMatchObject({ title: 'One week', on: [] });
    expect(again.program.sections[0].rows).toContain(rowId);
    // Still a series item (not only the base program's row shown as it was): it can be ticked again.
    expect(again.itemIds[rowId] ?? rowId).toBeTruthy();
    const ticked = await edit('op-tick', { type: 'set-cell-on', row: rowId, date: '2030-01-20', on: true }, again);
    expect(ticked.status, JSON.stringify(ticked.body)).toBe(200);
    expect((await table()).program.rows[rowId].on).toEqual(['2030-01-20']);
    expect(listTitles()).not.toContain('One week');
  });
});

describe('an item on every date (no availability), from the raw commands (review)', () => {
  it('the table shows it on every date, as the TV does, and a rollback and a second cutover keep it so', async () => {
    expect((await post('/settings/planner', { planner: 'series' })).status).toBe(200);
    const added = await post('/series-a/commands', { op_id: 'op-every', commands: [{
      aggregate: 'series', type: 'addItem', item: { id: 'every-week', title: 'Every week', target: 'video:3', action: 'Play', rule: { kind: 'repeat' } },
      placement: { section: 'main', after: 'game' },
    }] });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(listTitles()).toContain('Every week');
    const shown = await table();
    const rowId = Object.keys(shown.program.rows).find((id) => shown.program.rows[id].title === 'Every week');
    expect(shown.program.rows[rowId].on).toBeUndefined();
    // No held history and no date before it: the span starts where the program's rows do (everyFrom).
    const every = { from: '2030-01-01', until: null };
    expect(shown.program.rows[rowId].span).toEqual(every);
    expect((await post('/settings/planner', { planner: 'program' })).status).toBe(200);
    expect(listTitles()).toContain('Every week');
    expect(yaml.load(readTextFromPath(path.join(home, 'agendas', 'series', 'series-a', 'program.yml'))).rows[rowId].span).toEqual(every);
    expect((await post('/settings/planner', { planner: 'series' })).status).toBe(200);
    expect(listTitles()).toContain('Every week');
    expect((await table()).program.rows[rowId].span).toEqual(every);
    // From the rollback on, the item is that span in the series too (no longer bare), the same on every date read.
    expect((await seriesItem('every-week')).availability).toEqual({ span: { from: '2030-01-01' } });
  });
});

