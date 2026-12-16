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
import { meetingDayCarry } from '../application/meetingDayCarry.mjs';
import { meetingDayChange } from '../../portable/meetingDay.mjs';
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
let uiReady;
let seriesOccurrences;
let checks;
const listFile = (date) => path.join(home, 'agendas', 'series', 'series-a', 'plans', writtenListFile(date));
const config = () => readTextFromPath(path.join(home, 'agendas', 'config.yml'));
let now = new Date('2030-01-03T12:00:00Z');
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
  uiReady = true;
  checks = 0;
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
  seriesOccurrences = occurrences;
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
      checkRecurrence: (list, scope, options) => { checks += 1; return meetingDayCheck({ series: seriesModel, occurrences, clock })(list, scope, options); },
      carryMeetingDay: meetingDayCarry({ series: seriesModel, occurrences, clock }),
      inverseOf: (opId) => journal.inverseOf(opId),
      plannerUiReady: () => uiReady,
      switchPlanner: new SwitchPlanner({
        series: { activeIds: async () => ['series-a'] },
        sync: (input) => sync.execute(input),
        settings: { set: (input) => new YamlAgendaHousekeeping({ pathForHousehold, steps: [], clock, logger: { info: (event, data) => logs.push({ event, data }) } }).setSetting(input) },
        rewrite: (input) => service.rewriteLists(input),
        archive: (input) => new YamlAgendaHousekeeping({ pathForHousehold, steps: [], clock, logger: quiet }).archiveSeriesFiles(input),
        planner, materializer, heldReads,
        project: (input) => view.project(input),
        store: raw, clock, logger: quiet,
      }),
    },
  }));
});
afterEach(() => { deleteDir(home); now = new Date('2030-01-03T12:00:00Z'); });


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

  it('a new meeting day is a series command: refused while a meeting is still to come on the old day before the moving ones, then taken', async () => {
    await toSeries();
    const early = await post('/series-a/commands', { op_id: 'd-1', commands: [command('series', 'changeRecurrence', { rule: { frequency: 'weekly', day: 'tuesday' }, since: '2030-01-15' })] });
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
    const archives = readdirSync(path.join(home, 'agendas', '_archive')).filter((name) => name.startsWith('planner-'));
    expect(archives.length).toBeGreaterThan(0);
    expect(existsSync(path.join(home, 'agendas', '_archive', archives[0], 'series-a.yml'))).toBe(true);
    const edit = await post('/series-a/commands', { commands: [{ op_id: 'p-2', type: 'update-row', row: 'b', changes: { title: 'Second thing' } }] });
    expect(edit.status).toBe(200);
    expect(listTitles()).toEqual(['First thing', 'Second thing']);
    expect((await post('/settings/planner', { planner: 'other' })).status).toBe(422);
  });

  it('the switch to series waits for the planner\'s screen (409 planner_ui_not_ready); the rollback is always open', async () => {
    uiReady = false;
    const refused = await toSeries();
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('planner_ui_not_ready');
    expect(config()).not.toContain('planner: series');
    expect((await post('/settings/planner', { planner: 'program' })).status).toBe(200);
  });

  it('the rollback of a series with an item that has no dates writes a valid program (the row with `on: []`)', async () => {
    await toSeries();
    await post('/series-a/commands', { op_id: 'op-4', commands: [command('series', 'changeItem', { itemId: 'item-a', change: { availability: { on: [] } } })] });
    const back = await post('/settings/planner', { planner: 'program' });
    expect(back.status).toBe(200);
    expect((await readProgram()).rows.a.on).toEqual([]);
    expect(listTitles()).toEqual(['Item B']);
  });

  it('a new meeting day carries the later dates\' picks, notes, skips, presence and one-date item dates with it; undo puts them back', async () => {
    await toSeries();
    const facts = await post('/series-a/commands', {
      op_id: 'f-1',
      commands: [
        command('series-a/2030-01-13', 'changeItem', { itemId: 'item-b', change: { selection: { value: 'video:7', mode: 'once' } } }),
        command('series-a/2030-01-13', 'setPresence', { ref: 'user:parent-1', state: 'away' }),
        command('series-a/2030-01-20', 'setNote', { value: 'Bring snacks' }),
        command('series-a/2030-01-27', 'skip'),
        command('series', 'changeItem', { itemId: 'item-a', change: { availability: { span: { from: '2030-01-01' }, off: ['2030-01-20'] } } }),
      ],
    });
    expect(facts.status).toBe(200);
    const filesBefore = readdirSync(path.join(home, 'agendas', 'series-a')).sort();
    const change = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'saturday' });
    expect(change).toMatchObject({ from: '2030-01-06', first: '2030-01-05', shift: -1 });
    const moved = await post('/series-a/commands', { op_id: 'f-2', commands: [command('series', 'changeRecurrence', { rule: { frequency: 'weekly', day: 'saturday' }, since: change.first })] });
    expect(moved.status).toBe(200);
    const on = async (date) => (await readOccurrence(date)).toPlain();
    expect((await on('2030-01-12')).itemChanges).toEqual({ 'item-b': { selection: { value: 'video:7', mode: 'once' } } });
    expect((await on('2030-01-12')).presence).toEqual({ away: ['user:parent-1'] });
    expect((await on('2030-01-19')).note).toBe('Bring snacks');
    expect((await on('2030-01-26')).status).toBe('skipped');
    for (const date of ['2030-01-13', '2030-01-20']) {
      const old = await on(date);
      expect(old).toMatchObject({ status: 'skipped' });
      expect(old.itemChanges ?? old.note ?? old.presence ?? null).toBe(null);
    }
    expect((await seriesModel.get(ids)).toPlain().items.find((item) => item.id === 'item-a').availability.off).toEqual(['2030-01-19']);
    expect(listTitles('2030-01-12')).toEqual(['Item A', 'Item B']);
    const undo = await post('/series-a/commands/f-2/undo', {});
    expect(undo.status).toBe(200);
    expect((await on('2030-01-13')).itemChanges).toEqual({ 'item-b': { selection: { value: 'video:7', mode: 'once' } } });
    expect((await on('2030-01-13')).status).toBe('planned');
    expect((await on('2030-01-20')).note).toBe('Bring snacks');
    expect((await on('2030-01-12')).itemChanges ?? null).toBe(null);
    // No planned date file is left on the new day.
    expect(readdirSync(path.join(home, 'agendas', 'series-a')).sort()).toEqual(filesBefore);
    expect((await seriesModel.get(ids)).toPlain().items.find((item) => item.id === 'item-a').availability.off).toEqual(['2030-01-20']);
  });

  it('an unskip, or an undo, that would put a meeting back on the old day before the new one starts is refused', async () => {
    await toSeries();
    expect((await post('/series-a/commands', { op_id: 's-1', commands: [command('series-a/2030-01-06', 'skip')] })).status).toBe(200);
    const change = meetingDayChange({ now, calendar: series.calendar, occurrences: { '2030-01-06': { skipped: true } }, meetingDay: 'tuesday' });
    const moved = await post('/series-a/commands', { op_id: 's-2', commands: [command('series', 'changeRecurrence', { rule: { frequency: 'weekly', day: 'tuesday' }, since: '2030-01-08' })] });
    expect(change.first).toBe('2030-01-08');
    expect(moved.status).toBe(200);
    const unskip = await post('/series-a/commands', { op_id: 's-3', commands: [command('series-a/2030-01-06', 'unskip')] });
    expect(unskip.status).toBe(409);
    expect(unskip.body).toMatchObject({ code: 'meeting_day_not_yet' });
    const undo = await post('/series-a/commands/s-1/undo', {});
    expect(undo.status).toBe(409);
    expect(undo.body.code).toBe('meeting_day_not_yet');
  });

  const dateFiles = () => (existsSync(path.join(home, 'agendas', 'series-a')) ? readdirSync(path.join(home, 'agendas', 'series-a')) : []).filter((name) => name.endsWith('.yml')).sort();
  const plainOn = async (date) => (await readOccurrence(date)).toPlain();
  const dayTo = (opId, day, since) => post('/series-a/commands', { op_id: opId, commands: [command('series', 'changeRecurrence', { rule: { frequency: 'weekly', day }, since })] });

  it('a later meeting moved off its day moves with the new day, and the undo puts it back', async () => {
    await toSeries();
    expect((await post('/series-a/commands', { op_id: 'm-1', commands: [command('series-a/2030-01-20', 'move', { to: '2030-01-21' }), command('series-a/2030-01-20', 'setNote', { value: 'Monday' })] })).status).toBe(200);
    const { first } = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'saturday' });
    const moved = await dayTo('m-2', 'saturday', first);
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(await plainOn('2030-01-19')).toMatchObject({ movedTo: '2030-01-21', note: 'Monday', status: 'planned' });
    const undo = await post('/series-a/commands/m-2/undo', {});
    expect(undo.status, JSON.stringify(undo.body)).toBe(200);
    expect(await plainOn('2030-01-20')).toMatchObject({ movedTo: '2030-01-21', note: 'Monday', status: 'planned' });
  });

  it('a meeting moved onto the new day: the change and its undo both go through, and the undo leaves no date files behind', async () => {
    await toSeries();
    expect((await post('/series-a/commands', { op_id: 'n-1', commands: [command('series-a/2030-01-20', 'move', { to: '2030-01-19' })] })).status).toBe(200);
    const files = dateFiles();
    const before = await plainOn('2030-01-20');
    const { first } = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'saturday' });
    expect((await dayTo('n-2', 'saturday', first)).status).toBe(200);
    expect((await plainOn('2030-01-19')).movedTo).toBeUndefined();
    const undo = await post('/series-a/commands/n-2/undo', {});
    expect(undo.status, JSON.stringify(undo.body)).toBe(200);
    expect(await plainOn('2030-01-20')).toEqual(before);
    expect(dateFiles()).toEqual(files);
  });

  it('a bonus on a new date is a conflict: the change is refused and the bonus untouched', async () => {
    await toSeries();
    expect((await post('/series-a/commands', { op_id: 'b-1', commands: [command('series', 'addBonus', { date: '2030-01-19' }), command('series-a/2030-01-20', 'setNote', { value: 'Sunday plans' })] })).status).toBe(200);
    const files = dateFiles();
    const bonus = readTextFromPath(path.join(home, 'agendas', 'series-a', files.find((name) => name.startsWith('20300119'))));
    const { first } = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'saturday' });
    const refused = await dayTo('b-2', 'saturday', first);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('date_conflict');
    expect(dateFiles()).toEqual(files);
    expect(readTextFromPath(path.join(home, 'agendas', 'series-a', files.find((name) => name.startsWith('20300119'))))).toBe(bonus);
  });

  it('the day changed and changed back: the facts return to the old day, the skips the first change left are free', async () => {
    await toSeries();
    expect((await post('/series-a/commands', { op_id: 'w-1', commands: [command('series-a/2030-01-13', 'setNote', { value: 'Week two' }), command('series-a/2030-01-27', 'skip')] })).status).toBe(200);
    const there = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'wednesday' });
    expect((await dayTo('w-2', 'wednesday', there.first)).status).toBe(200);
    expect((await plainOn('2030-01-16')).note).toBe('Week two');
    const back = meetingDayChange({ now, calendar: { ...series.calendar, meeting_day: 'wednesday' }, meetingDay: 'sunday' });
    const returned = await dayTo('w-3', 'sunday', back.first);
    expect(returned.status, JSON.stringify(returned.body)).toBe(200);
    expect(await plainOn('2030-01-13')).toMatchObject({ note: 'Week two', status: 'planned' });
    expect((await plainOn('2030-01-20')).status).toBe('planned');
    expect((await plainOn('2030-01-27')).status).toBe('skipped');
    expect(listTitles('2030-01-06')).toEqual(['Item A', 'Item B']);
  });

  it('either way round, `since` is the first new-day date meetingDayChange gives: a later day carries the next meeting forward', async () => {
    await toSeries();
    expect((await post('/series-a/commands', { op_id: 't-1', commands: [command('series-a/2030-01-06', 'setNote', { value: 'First' })] })).status).toBe(200);
    const change = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'tuesday' });
    expect(change).toMatchObject({ from: '2030-01-06', first: '2030-01-08', shift: 2 });
    const moved = await dayTo('t-2', 'tuesday', change.first);
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(await plainOn('2030-01-08')).toMatchObject({ note: 'First', status: 'planned' });
    expect(await plainOn('2030-01-06')).toMatchObject({ status: 'skipped' });
    expect((await plainOn('2030-01-06')).note).toBeUndefined();
    expect(listTitles('2030-01-08')).toEqual(['Item A', 'Item B']);
  });

  it('a retried meeting-day op replays without being checked again', async () => {
    await toSeries();
    const { first } = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'saturday' });
    expect((await dayTo('r-1', 'saturday', first)).status).toBe(200);
    const seen = checks;
    const again = await dayTo('r-1', 'saturday', first);
    expect(again.status).toBe(200);
    expect(again.body.replayed).toBe(true);
    expect(checks).toBe(seen);
  });

  it('a meeting tonight on the old day is not carried away: refused meeting_tonight, launched or not', async () => {
    await toSeries();
    now = new Date('2030-01-06T18:00:00Z');
    const change = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'tuesday' });
    const refused = await dayTo('k-1', 'tuesday', change.first);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('meeting_tonight');
    const tonight = await readOccurrence('2030-01-06');
    tonight.markLaunched(new Date('2030-01-06T18:30:00Z'));
    await seriesOccurrences.save({ householdId: HOUSEHOLD, occurrence: tonight, expectedVersion: tonight.version });
    const launched = await dayTo('k-2', 'tuesday', change.first);
    expect(launched.status).toBe(409);
    expect(launched.body.code).toBe('meeting_tonight');
    expect((await plainOn('2030-01-06')).status).toBe('planned');
  });

  it('a later day\'s change is undone, with or without picks planned on the moving dates', async () => {
    for (const picks of [false, true]) {
      await toSeries();
      const op = picks ? 'u-p' : 'u-n';
      if (picks) {
        expect((await post('/series-a/commands', { op_id: `${op}-0`, commands: [command('series-a/2030-01-06', 'changeItem', { itemId: 'item-b', change: { selection: { value: 'video:7', mode: 'once' } } })] })).status).toBe(200);
      }
      const files = dateFiles();
      const change = meetingDayChange({ now, calendar: series.calendar, meetingDay: 'tuesday' });
      expect((await dayTo(op, 'tuesday', change.first)).status).toBe(200);
      const undo = await post(`/series-a/commands/${op}/undo`, {});
      expect(undo.status, JSON.stringify(undo.body)).toBe(200);
      expect((await plainOn('2030-01-06')).status).toBe('planned');
      if (picks) expect((await plainOn('2030-01-06')).itemChanges).toEqual({ 'item-b': { selection: { value: 'video:7', mode: 'once' } } });
      expect(dateFiles()).toEqual(files);
      expect((await seriesModel.get(ids)).toPlain().recurrence.rules).toHaveLength(1);
      expect((await post('/settings/planner', { planner: 'program' })).status).toBe(200);
    }
  });

  it('under planner: program a date put back to its default keeps its file (nothing deleted)', async () => {
    expect((await post('/series-a/commands', { op_id: 'g-1', commands: [command('series-a/2030-01-13', 'hide', { itemId: 'item-b' })] })).status).toBe(200);
    expect((await post('/series-a/commands/g-1/undo', {})).status).toBe(200);
    expect((await plainOn('2030-01-13')).itemChanges).toBeUndefined();
    expect(dateFiles()).toContain('20300113.yml');
  });

  it('a posted restoreRecurrence is refused: it is only ever an undo\'s inverse', async () => {
    await toSeries();
    expect((await dayTo('x-1', 'tuesday', '2030-01-08')).status).toBe(200);
    const before = (await seriesModel.get(ids)).toPlain().recurrence;
    const friday = { ...before, rules: [before.rules[0], { frequency: 'weekly', day: 'friday', since: '2030-02-01' }] };
    const refused = await post('/series-a/commands', { op_id: 'x-2', commands: [command('series', 'restoreRecurrence', { recurrence: friday })] });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('restore_recurrence_is_undo');
    expect((await seriesModel.get(ids)).toPlain().recurrence).toEqual(before);
  });

  it('a no-op restoreRecurrence posted beside an unskip does not let the old day back in', async () => {
    await toSeries();
    expect((await post('/series-a/commands', { op_id: 'y-1', commands: [command('series-a/2030-01-06', 'skip')] })).status).toBe(200);
    expect((await dayTo('y-2', 'tuesday', '2030-01-15')).status).toBe(200);
    const recurrence = (await seriesModel.get(ids)).toPlain().recurrence;
    const sneak = await post('/series-a/commands', { op_id: 'y-3', commands: [command('series', 'restoreRecurrence', { recurrence }), command('series-a/2030-01-13', 'unskip')] });
    expect(sneak.status).toBe(409);
    expect((await plainOn('2030-01-13')).status).toBe('skipped');
    // Nor does the check alone exempt an unskip because a restoreRecurrence sits in the list.
    const check = meetingDayCheck({ series: seriesModel, occurrences: seriesOccurrences, clock: () => now });
    await expect(check([command('series', 'restoreRecurrence', { recurrence }), command('series-a/2030-01-13', 'unskip')], ids)).rejects.toMatchObject({ code: 'meeting_day_not_yet' });
    // Only the undo route grants it.
    await expect(check([command('series', 'restoreRecurrence', { recurrence }), command('series-a/2030-01-13', 'unskip')], ids, { undo: true })).resolves.toBeUndefined();
  });

  it('an unskip posted with a change of meeting day is refused', async () => {
    await toSeries();
    expect((await post('/series-a/commands', { op_id: 'z-1', commands: [command('series-a/2030-01-06', 'skip')] })).status).toBe(200);
    const both = await post('/series-a/commands', { op_id: 'z-2', commands: [command('series', 'changeRecurrence', { rule: { frequency: 'weekly', day: 'tuesday' }, since: '2030-01-08' }), command('series-a/2030-01-06', 'unskip')] });
    expect(both.status).toBe(409);
    expect(both.body.code).toBe('meeting_day_not_yet');
    expect((await plainOn('2030-01-06')).status).toBe('skipped');
    expect((await seriesModel.get(ids)).toPlain().recurrence.rules).toHaveLength(1);
  });
});

