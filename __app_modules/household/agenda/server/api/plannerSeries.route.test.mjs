/**
 * The planner on the series at the route (Phase 10, `planner: series`): every
 * series command is applied straight to the series files, a batch included;
 * a change of meeting day is a series command; the planner's program bodies,
 * their undo and PUT /calendar are refused `planner_series`; and the switch
 * and its rollback (the program rebuilt from the series) are an admin action.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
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
import { dateOwnCommandCheck } from '../application/dateOwnCommands.mjs';
import { SwitchPlanner } from '../application/usecases/SwitchPlanner.mjs';
import { SeriesProgramView } from '../application/SeriesProgramView.mjs';
import { meetingDayCheck } from '../application/meetingDayCheck.mjs';
import { YamlAgendaSettings } from '../adapters/yaml/YamlAgendaSettings.mjs';
import { YamlAgendaHousekeeping } from '../adapters/housekeeping/YamlAgendaHousekeeping.mjs';
import { writtenListFile } from '../testing/writtenListIds.mjs';
import { HeldStateReader } from '../application/heldHistory.mjs';
import { OccurrenceId } from '../domain/ids.mjs';

const HOUSEHOLD = 'home';
const BASE = '/api/v1/admin/content/agendas';
const ids = { householdId: HOUSEHOLD, seriesId: 'series-a' };
const series = {
  schema: 'agenda-series/v2', household_id: HOUSEHOLD, series_id: 'series-a', revision: 0, title: 'Series A', status: 'active',
  calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: 'sunday', rollover: '03:00' },
};
const span = { from: '2030-01-01', until: null };
const program = {
  schema: 'agenda-program/v1', household_id: HOUSEHOLD, series_id: 'series-a', revision: 1,
  people: [{ id: 'p1', person: { kind: 'user', id: 'parent-1' } }],
  sections: [{ uid: 'main', title: 'Main', rows: ['a', 'b'] }],
  rows: {
    a: { title: 'Item A', item: { input: 'app:item-a', action: 'Open' }, rule: { kind: 'repeat' }, span },
    b: { title: 'Item B', item: { input: 'video:1', action: 'Play' }, rule: { kind: 'repeat' }, span },
  },
  occurrences: {},
};
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

let home;
let app;
let logs;
let readOccurrence;
let readProgram;
let programBytes;
let seriesModel;
const listFile = (date) => path.join(home, 'agendas', 'series', 'series-a', 'plans', writtenListFile(date));
const config = () => readTextFromPath(path.join(home, 'agendas', 'config.yml'));
const now = new Date('2030-01-03T12:00:00Z');
const listTitles = (date = '2030-01-06') => {
  const file = listFile(date);
  return yaml.load(readTextFromPath(file)).list.sections.flatMap((section) => section.items.map((item) => item.title));
};
const post = (url, body) => request(app).post(`${BASE}${url}`).send(body);

beforeEach(async () => {
  home = await createTempDir(path.join(tmpdir(), 'agenda-cutover-route-'));
  const pathForHousehold = () => home;
  ensureDir(path.join(home, 'agendas', 'series', 'series-a', 'plans'));
  writeFile(path.join(home, 'agendas', 'config.yml'), '# settings\nenabled: true\nmaterializer: series\nheld_reads: closed\n');
  const settings = new YamlAgendaSettings({ pathForHousehold, logger: quiet });
  const materializer = () => settings.materializer(HOUSEHOLD);
  const heldReads = () => settings.heldReads(HOUSEHOLD);
  const planner = () => settings.planner(HOUSEHOLD);
  writeFile(path.join(home, 'agendas', 'series', 'series-a', 'series.yml'), yaml.dump(series));
  const clock = () => now;
  const raw = new YamlProgramStore({ pathForHousehold, lanes: new AgendaWriteLanes() });
  await raw.writeProgram({ ...ids, document: program });
  seriesModel = new YamlSeriesRepository({ pathForHousehold });
  const occurrences = new YamlOccurrenceRepository({ pathForHousehold });
  const view = new SeriesProgramView({ store: raw, series: seriesModel, occurrences, planner, logger: quiet });
  const store = view.wrap();
  programBytes = () => readTextFromPath(path.join(home, 'agendas', 'series', 'series-a', 'program.yml'));
  const serialization = new SeriesSerialization();
  const journal = new YamlJournal({ pathForHousehold, householdId: HOUSEHOLD, clock, logger: quiet });
  const syncState = new SeriesSyncState();
  logs = [];
  const sync = new SyncSeriesFromProgram({ store: raw, series: seriesModel, occurrences, serialization, state: syncState, logger: quiet });
  const seriesColumns = new SeriesColumns({ series: seriesModel, occurrences, materializer, syncState, logger: quiet });
  const heldState = new HeldStateReader({ store, repository: occurrences, heldReads, logger: quiet });
  const writer = new OccurrenceWriter({
    store, directory: { resolve: async () => ({ display: { name: 'Person', avatar: null }, active: true }) },
    sequenceSource: { sequence: async () => ({ ids: [], title: 'None' }) }, clock, logger: quiet, seriesColumns, heldState,
  });
  const service = new AgendaProgramService({
    store, writer, clock, logger: quiet, materializer, heldState, planner, syncSeries: (input) => (materializer() === 'series' && planner() !== 'series' ? sync.execute(input) : null),
  });
  await service.writeLists({ ids, now });
  readOccurrence = (date) => occurrences.get({ householdId: HOUSEHOLD, occurrenceId: OccurrenceId.of('series-a', date) });
  readProgram = async () => (await store.readProgram(ids)).document;
  const apply = new ApplyCommands({ series: seriesModel, occurrences, journal, clock, serialization, logger: quiet });
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const roles = req.headers['x-test-roles'];
    if (roles !== 'none') req.user = { sub: 'parent-1', roles: roles ? roles.split(',') : ['parent'] };
    next();
  });
  app.use(BASE, createAdminAgendasRouter({
    householdId: HOUSEHOLD, planning: {}, program: service, logger: quiet,
    seriesCommands: {
      materializer, planner, apply, undo: new Undo({ series: seriesModel, occurrences, journal, serialization, applyCommands: apply }),
      knowsOp: async (opId) => (await journal.find(opId)).length > 0,
      accepts: dateOwnCommandCheck({ series: seriesModel, occurrences, bonusMeetings: () => service.bonusMeetings() }),
      bonusMeetings: () => service.bonusMeetings(),
      changed: (scope) => service.rewriteLists(scope),
      checkRecurrence: meetingDayCheck({ series: seriesModel, occurrences, clock }),
      switchPlanner: new SwitchPlanner({
        series: { activeIds: async () => ['series-a'] },
        sync: (input) => sync.execute(input),
        settings: { set: (input) => new YamlAgendaHousekeeping({ pathForHousehold, steps: [], clock, logger: { info: (event, data) => logs.push({ event, data }) } }).setSetting(input) },
        rewrite: (input) => service.rewriteLists(input),
        planner, materializer, heldReads,
        project: (input) => view.project(input),
        store: raw, clock, logger: quiet,
      }),
    },
  }));
});
afterEach(() => deleteDir(home));


const toSeries = () => post('/settings/planner', { planner: 'series' });
const command = (aggregate, type, extra = {}) => ({ aggregate, type, ...extra });

describe('the planner on the series, at the route', () => {
  it('the switch syncs, sets the setting (archived, logged) and rewrites the lists; nothing a screen shows changes', async () => {
    const list = readTextFromPath(listFile('2030-01-06'));
    const switched = await toSeries();
    expect(switched.status).toBe(200);
    expect(switched.body).toEqual({ planner: 'series', series: ['series-a'] });
    expect(config()).toContain('planner: series');
    expect(config()).toContain('# settings');
    expect(logs.map((line) => line.event)).toContain('agenda.settings.set');
    expect(readTextFromPath(listFile('2030-01-06'))).toBe(list);
  });

  it('a batch of structure and date commands is one op, reaches the TV list at once, and leaves the program file as it was', async () => {
    await toSeries();
    const bytes = programBytes();
    const answer = await post('/series-a/commands', {
      op_id: 'op-1',
      commands: [
        command('series', 'changeItem', { itemId: 'item-a', change: { title: 'First thing' } }),
        command('series', 'addItem', { item: { title: 'Story', target: 'book:1', action: 'Play', availability: { span: { from: '2030-01-06' } } }, placement: { section: 'main' } }),
        command('series-a/2030-01-06', 'hide', { itemId: 'item-b' }),
      ],
    });
    expect(answer.status).toBe(200);
    expect(answer.body.results[1]).toEqual({ itemId: 'story' });
    expect(listTitles()).toEqual(['First thing', 'Story']);
    expect(programBytes()).toBe(bytes);
    const undo = await post('/series-a/commands/op-1/undo', {});
    expect(undo.status).toBe(200);
    expect(listTitles()).toEqual(['Item A', 'Item B']);
  });

  it('sections and standing people are series commands too', async () => {
    await toSeries();
    const answer = await post('/series-a/commands', {
      op_id: 'op-2',
      commands: [
        command('series', 'addSection', { section: { title: 'Closing' } }),
        command('series', 'moveItem', { itemId: 'item-b', placement: { section: 'closing' } }),
        command('series', 'addStanding', { ref: 'user:child-1' }),
      ],
    });
    expect(answer.status).toBe(200);
    const stored = await seriesModel.get(ids);
    expect(stored.sections.map((section) => section.id)).toEqual(['main', 'closing']);
    expect(stored.standing).toEqual(['user:parent-1', 'user:child-1']);
    const plan = yaml.load(readTextFromPath(listFile('2030-01-06')));
    expect(plan.list.sections.map((section) => section.items.map((item) => item.title))).toEqual([['Item A'], ['Item B']]);
  });

  it('the planner\'s program bodies, their undo and the old meeting-day route answer 409 planner_series', async () => {
    await toSeries();
    const body = await post('/series-a/commands', { commands: [{ op_id: 'p-1', type: 'set-cell', row: 'a', date: '2030-01-13', value: { input: 'x:1' } }] });
    expect(body.status).toBe(409);
    expect(body.body.code).toBe('planner_series');
    const undo = await post('/series-a/commands/p-0/undo', { op_id: 'p-0:undo' });
    expect(undo.status).toBe(409);
    expect(undo.body.message).toMatch(/can no longer be undone/);
    const day = await request(app).put(`${BASE}/series-a/calendar`).set('If-Match', '"x"').send({ meeting_day: 'monday' });
    expect(day.status).toBe(409);
    expect(day.body.code).toBe('planner_series');
  });

  it('a new meeting day is a series command: refused while a meeting is still to come on the old day, then taken', async () => {
    await toSeries();
    const early = await post('/series-a/commands', { op_id: 'd-1', commands: [command('series', 'changeRecurrence', { rule: { frequency: 'weekly', day: 'tuesday' }, since: '2030-01-08' })] });
    expect(early.status).toBe(409);
    expect(early.body).toMatchObject({ code: 'meeting_day_not_yet', errors: [{ field: 'since' }] });
    const taken = await post('/series-a/commands', { op_id: 'd-2', commands: [command('series', 'changeRecurrence', { rule: { frequency: 'weekly', day: 'saturday' }, since: '2030-01-05' })] });
    expect(taken.status).toBe(200);
    expect(listTitles('2030-01-05')).toEqual(['Item A', 'Item B']);
    expect(existsSync(listFile('2030-01-06'))).toBe(false);
    expect(readdirSync(path.join(home, 'agendas', 'series', 'series-a', 'plans', '_rescheduled'))).toContain(writtenListFile('2030-01-06'));
    expect(listTitles('2030-01-12')).toEqual(['Item A', 'Item B']);
  });

  it('the rollback rebuilds the program from the series (backed up first), then the planner edits the program again', async () => {
    await toSeries();
    await post('/series-a/commands', { op_id: 'op-3', commands: [command('series', 'changeItem', { itemId: 'item-a', change: { title: 'First thing' } })] });
    const back = await post('/settings/planner', { planner: 'program' });
    expect(back.status).toBe(200);
    expect(config()).toContain('planner: program');
    expect((await readProgram()).rows.a.title).toBe('First thing');
    expect((await readProgram()).revision).toBe(2);
    expect(readdirSync(path.join(home, 'agendas', 'series', 'series-a', '_backups')).some((name) => name.startsWith('pre-rollback-'))).toBe(true);
    const edit = await post('/series-a/commands', { commands: [{ op_id: 'p-2', type: 'update-row', row: 'b', changes: { title: 'Second thing' } }] });
    expect(edit.status).toBe(200);
    expect(listTitles()).toEqual(['First thing', 'Second thing']);
    expect((await post('/settings/planner', { planner: 'other' })).status).toBe(422);
  });
});
