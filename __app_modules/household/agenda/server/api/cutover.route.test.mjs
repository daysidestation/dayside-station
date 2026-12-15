/**
 * The cutover at the route (Phase 8): a date's own change, and its undo,
 * reach the TV's written list at once, with no keep pass asked for by hand.
 * Only an open meeting date of the series takes one. A bonus meeting (Phase 9)
 * is added at the route under the series flag and the closed held reads, and
 * its list is written at once.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { existsSync } from 'node:fs';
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
import { ApplyPlannedInProgram } from '../application/usecases/ApplyPlannedInProgram.mjs';
import { SwitchMaterializer } from '../application/usecases/SwitchMaterializer.mjs';
import { SwitchHeldReads } from '../application/usecases/SwitchHeldReads.mjs';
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
const span = { from: '2030-01-06', until: null };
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
const now = new Date('2030-01-03T12:00:00Z');
const listTitles = () => {
  const file = path.join(home, 'agendas', 'series', 'series-a', 'plans', writtenListFile('2030-01-06'));
  return yaml.load(readTextFromPath(file)).list.sections.flatMap((section) => section.items.map((item) => item.title));
};
const post = (url, body) => request(app).post(`${BASE}${url}`).send(body);

beforeEach(async () => {
  home = await createTempDir(path.join(tmpdir(), 'agenda-cutover-route-'));
  const pathForHousehold = () => home;
  ensureDir(path.join(home, 'agendas', 'series', 'series-a', 'plans'));
  writeFile(path.join(home, 'agendas', 'config.yml'), '# settings\nenabled: true\nmaterializer: series\n');
  const settings = new YamlAgendaSettings({ pathForHousehold, logger: quiet });
  const materializer = () => settings.materializer(HOUSEHOLD);
  const heldReads = () => settings.heldReads(HOUSEHOLD);
  writeFile(path.join(home, 'agendas', 'series', 'series-a', 'series.yml'), yaml.dump(series));
  const clock = () => now;
  const store = new YamlProgramStore({ pathForHousehold, lanes: new AgendaWriteLanes() });
  await store.writeProgram({ ...ids, document: program });
  const seriesModel = new YamlSeriesRepository({ pathForHousehold });
  const occurrences = new YamlOccurrenceRepository({ pathForHousehold });
  const serialization = new SeriesSerialization();
  const journal = new YamlJournal({ pathForHousehold, householdId: HOUSEHOLD, clock, logger: quiet });
  const syncState = new SeriesSyncState();
  logs = [];
  const sync = new SyncSeriesFromProgram({ store, series: seriesModel, occurrences, serialization, state: syncState, logger: quiet });
  const seriesColumns = new SeriesColumns({ series: seriesModel, occurrences, materializer, syncState, logger: quiet });
  const heldState = new HeldStateReader({ store, repository: occurrences, heldReads, logger: quiet });
  const writer = new OccurrenceWriter({
    store, directory: { resolve: async () => ({ display: { name: 'Person', avatar: null }, active: true }) },
    sequenceSource: { sequence: async () => ({ ids: [], title: 'None' }) }, clock, logger: quiet, seriesColumns, heldState,
  });
  const service = new AgendaProgramService({
    store, writer, clock, logger: quiet, materializer, heldState, syncSeries: (input) => (materializer() === 'series' ? sync.execute(input) : null),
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
      materializer, apply, undo: new Undo({ series: seriesModel, occurrences, journal, serialization, applyCommands: apply }),
      knowsOp: async (opId) => (await journal.find(opId)).length > 0,
      accepts: dateOwnCommandCheck({ series: seriesModel, occurrences, bonusMeetings: () => service.bonusMeetings() }),
      bonusMeetings: () => service.bonusMeetings(),
      changed: (scope) => service.rewriteLists(scope),
      plannedInProgram: new ApplyPlannedInProgram({ store, program: service, series: seriesModel, occurrences }),
      switchMaterializer: new SwitchMaterializer({
        series: { activeIds: async () => ['series-a'] },
        sync: (input) => sync.execute(input),
        settings: { set: (input) => new YamlAgendaHousekeeping({ pathForHousehold, steps: [], clock, logger: { info: (event, data) => logs.push({ event, data }) } }).setSetting(input) },
        rewrite: (input) => service.rewriteLists(input),
        logger: quiet,
      }),
      switchHeldReads: new SwitchHeldReads({
        series: { activeIds: async () => ['series-a'] },
        settings: { set: (input) => new YamlAgendaHousekeeping({ pathForHousehold, steps: [], clock, logger: { info: (event, data) => logs.push({ event, data }) } }).setSetting(input) },
        rewrite: (input) => service.rewriteLists(input),
        logger: quiet,
      }),
    },
  }));
});
afterEach(() => deleteDir(home));

describe('a date\'s own change at the route', () => {
  it('hiding an item takes it off the TV list at once, and the undo puts it back', async () => {
    expect(listTitles()).toEqual(['Item A', 'Item B']);
    const hide = await post('/series-a/commands', { op_id: 'op-1', commands: [{ aggregate: 'series-a/2030-01-06', type: 'hide', itemId: 'item-a' }] });
    expect(hide.status).toBe(200);
    expect(listTitles()).toEqual(['Item B']);
    const undo = await post('/series-a/commands/op-1/undo', {});
    expect(undo.status).toBe(200);
    expect(listTitles()).toEqual(['Item A', 'Item B']);
  });

  it('only an open meeting date of the series takes one', async () => {
    const notAMeeting = await post('/series-a/commands', { op_id: 'op-2', commands: [{ aggregate: 'series-a/2030-01-07', type: 'hide', itemId: 'item-a' }] });
    expect(notAMeeting).toMatchObject({ status: 409, body: { code: 'planned_in_program' } });
    const wholeSeries = await post('/series-a/commands', { op_id: 'op-3', commands: [{ aggregate: 'series-a', type: 'renameSection', sectionId: 'main', title: 'x' }] });
    expect(wholeSeries).toMatchObject({ status: 409, body: { code: 'planned_in_program' } });
    const sequenced = await post('/series-a/commands', { op_id: 'op-4', commands: [{ aggregate: 'series-a/2030-01-06-2', type: 'hide', itemId: 'item-a' }] });
    expect(sequenced).toMatchObject({ status: 409, body: { code: 'planned_in_program' } });
    expect(listTitles()).toEqual(['Item A', 'Item B']);
  });

  it('the rollback is an admin action: the flag set (archived, logged) and the lists rewritten at once; and back again', async () => {
    await post('/series-a/commands', { op_id: 'op-1', commands: [{ aggregate: 'series-a/2030-01-06', type: 'hide', itemId: 'item-a' }] });
    expect(listTitles()).toEqual(['Item B']);
    const back = await post('/settings/materializer', { materializer: 'legacy' });
    expect(back).toMatchObject({ status: 200, body: { materializer: 'legacy', series: ['series-a'] } });
    expect(readTextFromPath(path.join(home, 'agendas', 'config.yml'))).toBe('# settings\nenabled: true\nmaterializer: legacy\n');
    expect(listTitles()).toEqual(['Item A', 'Item B']);
    expect(logs.find((line) => line.event === 'agenda.settings.set').data).toMatchObject({ key: 'materializer', value: 'legacy' });
    const again = await post('/settings/materializer', { materializer: 'series' });
    expect(again.status).toBe(200);
    expect(listTitles()).toEqual(['Item B']);
    expect((await post('/settings/materializer', { materializer: 'other' })).status).toBe(422);
  });

  it('only a parent or a sysadmin may switch the materializer', async () => {
    const as = (roles) => request(app).post(`${BASE}/settings/materializer`).set('x-test-roles', roles).send({ materializer: 'legacy' });
    expect((await as('none')).status).toBe(401);
    expect((await as('member')).status).toBe(403);
    expect((await as('gaming-host')).status).toBe(403);
    expect(readTextFromPath(path.join(home, 'agendas', 'config.yml'))).toContain('materializer: series');
    expect((await as('parent')).status).toBe(200);
    expect((await as('sysadmin')).status).toBe(200);
  });

  it('the held read switch and its rollback are an admin action: the setting archived, logged and read at once', async () => {
    const settings = new YamlAgendaSettings({ pathForHousehold: () => home, logger: quiet });
    const on = await post('/settings/held-reads', { held_reads: 'closed' });
    expect(on).toMatchObject({ status: 200, body: { heldReads: 'closed', series: ['series-a'] } });
    expect(settings.heldReads(HOUSEHOLD)).toBe('closed');
    const back = await post('/settings/held-reads', { held_reads: 'legacy' });
    expect(back.status).toBe(200);
    expect(readTextFromPath(path.join(home, 'agendas', 'config.yml'))).toBe('# settings\nenabled: true\nmaterializer: series\nheld_reads: legacy\n');
    expect(settings.heldReads(HOUSEHOLD)).toBe('legacy');
    expect(logs.filter((line) => line.event === 'agenda.settings.set').map((line) => line.data.value)).toEqual(['closed', 'legacy']);
    expect((await post('/settings/held-reads', { held_reads: 'series' })).status).toBe(422);
    const as = (roles) => request(app).post(`${BASE}/settings/held-reads`).set('x-test-roles', roles).send({ held_reads: 'closed' });
    expect((await as('member')).status).toBe(403);
    expect((await as('gaming-host')).status).toBe(403);
  });
});

describe('a bonus meeting at the route (Phase 9)', () => {
  const plans = () => path.join(home, 'agendas', 'series', 'series-a', 'plans');
  const bonusList = (date, sequence = 0) => {
    const file = path.join(plans(), `${OccurrenceId.of('series-a', date, sequence).legacyPlanId()}.yml`);
    return existsSync(file) ? yaml.load(readTextFromPath(file)) : null;
  };

  it('is refused until the held reads are the closed date files, then added with its list written at once', async () => {
    const early = await post('/series-a/occurrences', { op_id: 'op-b1', date: '2030-01-09' });
    expect(early).toMatchObject({ status: 409, body: { code: 'held_reads_legacy' } });
    expect(bonusList('2030-01-09')).toBeNull();
    await post('/settings/held-reads', { held_reads: 'closed' });
    const added = await post('/series-a/occurrences', { op_id: 'op-b2', date: '2030-01-09', basis: 'template' });
    expect(added).toMatchObject({ status: 201, body: { op_id: 'op-b2', replayed: false, results: [{ occurrenceId: 'series-a/2030-01-09' }] } });
    expect(bonusList('2030-01-09')).toMatchObject({ meeting_on: '2030-01-09', status: 'open' });
    expect(bonusList('2030-01-09').list.sections[0].items.map((item) => item.title)).toEqual(['Item A', 'Item B']);
    expect((await post('/series-a/occurrences', { op_id: 'op-b2', date: '2030-01-09', basis: 'template' })).status).toBe(200);
  });

  it('a second meeting on a meeting date has its own list; a bonus takes all its own commands, a cancel and an un-cancel too', async () => {
    await post('/settings/held-reads', { held_reads: 'closed' });
    const added = await post('/series-a/occurrences', { op_id: 'op-b3', date: '2030-01-06', basis: 'empty' });
    expect(added.body.results[0].occurrenceId).toBe('series-a/2030-01-06-1');
    const bonus = 'series-a/2030-01-06-1';
    const commands = await post('/series-a/commands', { op_id: 'op-b4', commands: [
      { aggregate: bonus, type: 'addItem', item: { title: 'Film', target: 'video:3', action: 'Play' } },
      { aggregate: bonus, type: 'setTitle', value: 'Film night' },
      { aggregate: bonus, type: 'setNote', value: 'Popcorn' },
    ] });
    expect(commands.status).toBe(200);
    expect(bonusList('2030-01-06', 1).list.sections.flatMap((section) => section.items).map((item) => item.title)).toEqual(['Film']);
    expect(listTitles()).toEqual(['Item A', 'Item B']);
    expect((await post('/series-a/commands', { op_id: 'op-b5', commands: [{ aggregate: bonus, type: 'skip' }] })).status).toBe(200);
    expect((await post('/series-a/commands', { op_id: 'op-b6', commands: [{ aggregate: bonus, type: 'unskip' }] })).status).toBe(200);
    // Presence is the program's people's, on every meeting of a date.
    const presence = await post('/series-a/commands', { op_id: 'op-b7', commands: [{ aggregate: bonus, type: 'setPresence', presence: { away: ['user:parent-1'], added: [] } }] });
    expect(presence).toMatchObject({ status: 409, body: { code: 'planned_in_program' } });
  });

  it('is refused into the past', async () => {
    await post('/settings/held-reads', { held_reads: 'closed' });
    const past = await post('/series-a/occurrences', { op_id: 'op-b8', date: '2030-01-01' });
    expect(past.status).toBeGreaterThanOrEqual(400);
    expect(past.body.code).toBe('bonus_into_past');
  });
});

describe('what the program still plans, at the series route (Phase 9)', () => {
  const at = (date, command) => ({ aggregate: `series-a/${date}`, ...command });

  it('a skip is the program\'s own skip: the sync carries it into the date file, the TV moves on, and the undo brings it back', async () => {
    const skip = await post('/series-a/commands', { op_id: 'op-p1', commands: [at('2030-01-06', { type: 'skip' })] });
    expect(skip.status, JSON.stringify(skip.body)).toBe(200);
    expect(skip.body).toMatchObject({ op_id: 'op-p1', planned_in: 'program' });
    expect((await readProgram()).occurrences['2030-01-06']).toEqual({ skipped: true });
    expect((await readOccurrence('2030-01-06')).status).toBe('skipped');
    // A later program write (a planner edit) syncs again and keeps it.
    await post('/series-a/commands', { commands: [{ op_id: 'op-p2', type: 'set-note', date: '2030-01-13', note: 'Later' }] });
    expect((await readOccurrence('2030-01-06')).status).toBe('skipped');
    const undo = await post('/series-a/commands/op-p1/undo', {});
    expect(undo.status, JSON.stringify(undo.body)).toBe(200);
    expect((await readOccurrence('2030-01-06')).status).toBe('planned');
    const journal = await request(app).get(`${BASE}/series-a/journal?date=2030-01-06`);
    // "Changes this week" lists it from the program journal, as a planner edit.
    expect(journal.body.entries.map((entry) => entry.op_id)).toContain('op-p1');
  });

  it('a note, a move, presence and a selection reach the date file through the program', async () => {
    const send = (opId, command) => post('/series-a/commands', { op_id: opId, commands: [at('2030-01-13', command)] });
    expect((await send('op-n', { type: 'setNote', value: 'Bring snacks' })).status).toBe(200);
    expect((await send('op-m', { type: 'move', to: '2030-01-15' })).status).toBe(200);
    expect((await send('op-a', { type: 'setPresence', ref: 'user:parent-1', state: 'away' })).status).toBe(200);
    const select = await send('op-s', { type: 'changeItem', itemId: 'item-b', change: { selection: { value: 'video:2', mode: 'once' } } });
    expect(select.status, JSON.stringify(select.body)).toBe(200);
    const occurrence = (await readOccurrence('2030-01-13')).toPlain();
    expect(occurrence).toMatchObject({ note: 'Bring snacks', movedTo: '2030-01-15', presence: { away: ['user:parent-1'] } });
    expect(occurrence.itemChanges['item-b'].selection).toEqual({ value: 'video:2', mode: 'once' });
  });

  it('a series item\'s title is its row\'s; the program\'s refusal and the meeting day are named', async () => {
    const title = await post('/series-a/commands', { op_id: 'op-t', commands: [{ aggregate: 'series-a', type: 'changeItem', itemId: 'item-a', change: { title: 'Renamed' } }] });
    expect(title.status, JSON.stringify(title.body)).toBe(200);
    expect((await readProgram()).rows.a.title).toBe('Renamed');
    expect(listTitles()).toEqual(['Renamed', 'Item B']);
    const intoPast = await post('/series-a/commands', { op_id: 'op-r', commands: [at('2029-12-30', { type: 'skip' })] });
    expect(intoPast).toMatchObject({ status: 409, body: { code: 'program_refused' } });
    const day = await post('/series-a/commands', { op_id: 'op-d', commands: [{ aggregate: 'series-a', type: 'changeRecurrence', rule: { frequency: 'weekly', day: 'monday' }, since: '2030-01-07' }] });
    expect(day).toMatchObject({ status: 409, body: { code: 'meeting_day_in_planner' } });
    // Two at once is not one the program can take as one op.
    const two = await post('/series-a/commands', { op_id: 'op-2x', commands: [at('2030-01-13', { type: 'skip' }), at('2030-01-20', { type: 'skip' })] });
    expect(two).toMatchObject({ status: 409, body: { code: 'planned_in_program' } });
  });
});
