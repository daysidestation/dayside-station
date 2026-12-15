/**
 * One-off journeys through the series command routes on the real YAML
 * adapters (Phase 8): a one-off item, an extra meeting and a moved meeting
 * each write only the aggregate they name (plus the journal), and undo puts
 * it back. Answers carry no file version. While the flag is `legacy` the
 * program routes answer, and adding a meeting is refused.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { createTempDir, deleteDir } from '#system/utils/FileIO.mjs';
import { createAdminAgendasRouter } from './adminAgendas.mjs';
import { YamlSeriesRepository } from '../adapters/yaml/YamlSeriesRepository.mjs';
import { YamlOccurrenceRepository } from '../adapters/yaml/YamlOccurrenceRepository.mjs';
import { YamlJournal } from '../adapters/yaml/YamlJournal.mjs';
import { ApplyCommands } from '../application/usecases/ApplyCommands.mjs';
import { Undo } from '../application/usecases/Undo.mjs';
import { SeriesSerialization } from '../application/SeriesSerialization.mjs';
import { Series } from '../domain/entities/Series.mjs';
import { OccurrenceId } from '../domain/ids.mjs';
import { fixedClock } from '../testing/commandFakes.mjs';
import { treeFingerprint } from '../testing/treeFingerprint.mjs';

const HOUSEHOLD = 'h';
const BASE = '/api/v1/admin/content/agendas';
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

function seriesPlain() {
  return {
    id: 'series-a', title: 'Series A', status: 'active',
    recurrence: { timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: 'sunday' }] },
    sections: [{ id: 'main', title: 'Main', items: ['item-a'] }],
    items: [{ id: 'item-a', title: 'Item A', target: 'song:1' }],
    standing: ['user:parent-1'],
  };
}

describe('series command journeys', () => {
  let home;
  let materializer;
  let accepts;
  let program;
  let app;
  let occurrences;
  const changed = (before) => {
    const after = treeFingerprint(home);
    return [...new Set([...before.keys(), ...after.keys()])].filter((key) => before.get(key) !== after.get(key) && !key.endsWith('/')).sort();
  };
  const read = (date) => occurrences.get({ householdId: HOUSEHOLD, occurrenceId: OccurrenceId.of('series-a', date) });

  beforeEach(async () => {
    home = await createTempDir(path.join(tmpdir(), 'agenda-journeys-'));
    const pathForHousehold = () => home;
    const clock = fixedClock('2030-01-02T12:00:00Z');
    const series = new YamlSeriesRepository({ pathForHousehold });
    occurrences = new YamlOccurrenceRepository({ pathForHousehold });
    const journal = new YamlJournal({ pathForHousehold, householdId: HOUSEHOLD, clock, logger: quiet });
    const serialization = new SeriesSerialization();
    const apply = new ApplyCommands({ series, occurrences, journal, clock, serialization, logger: quiet });
    await series.save({ householdId: HOUSEHOLD, series: Series.fromPlain(seriesPlain()), expectedVersion: 0 });
    materializer = 'series';
    accepts = null;
    program = {
      calls: [],
      applyCommands: async (input) => { program.calls.push(input); return { legacy: true }; },
      undo: async (input) => { program.calls.push(input); return { legacyUndo: true }; },
    };
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { sub: 'parent-1', roles: ['parent'] }; next(); });
    app.use(BASE, createAdminAgendasRouter({
      householdId: HOUSEHOLD, planning: {}, program, logger: quiet,
      seriesCommands: {
        materializer: () => materializer, apply, undo: new Undo({ series, occurrences, journal, serialization, applyCommands: apply }),
        accepts: (command) => (accepts ? accepts(command) : true), knowsOp: async (opId) => (await journal.find(opId)).length > 0,
      },
    }));
  });
  afterEach(() => deleteDir(home));

  const post = (url, body) => request(app).post(`${BASE}${url}`).send(body);

  it('a one-off item writes only that date (and the journal); undo restores it', async () => {
    const before = treeFingerprint(home);
    const res = await post('/series-a/commands', { op_id: 'op-1', commands: [{ aggregate: 'series-a/2030-01-13', type: 'addItem', item: { title: 'Visitor talk', target: 'video:1' } }] });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ op_id: 'op-1', replayed: false, results: [{ itemId: 'once-visitor-talk' }] });
    expect(changed(before).filter((file) => !file.includes('/journal/'))).toEqual(['agendas/series-a/20300113.yml']);
    expect((await read('2030-01-13')).oneOffItems.map((item) => item.title)).toEqual(['Visitor talk']);

    const again = await post('/series-a/commands', { op_id: 'op-1', commands: [{ aggregate: 'series-a/2030-01-13', type: 'addItem', item: { title: 'Visitor talk' } }] });
    expect(again.body).toMatchObject({ replayed: true, results: [{ itemId: 'once-visitor-talk' }] });

    const undone = await post('/series-a/commands/op-1/undo', {});
    expect(undone.status).toBe(200);
    expect((await read('2030-01-13')).oneOffItems).toEqual([]);
    expect((await post('/series-a/commands/op-1/undo', {})).body).toMatchObject({ code: 'already_undone' });
  });

  it('an extra meeting writes only its own date; undo cancels it', async () => {
    const before = treeFingerprint(home);
    const res = await post('/series-a/occurrences', { op_id: 'op-2', date: '2030-01-09', basis: 'empty' });
    expect(res.status).toBe(201);
    expect(changed(before).filter((file) => !file.includes('/journal/'))).toEqual(['agendas/series-a/20300109.yml']);
    expect(await read('2030-01-09')).toMatchObject({ origin: 'extra', basis: 'empty', status: 'planned' });
    await post('/series-a/commands/op-2/undo', {});
    expect((await read('2030-01-09')).status).toBe('skipped');
  });

  it('a moved meeting keeps its id and file; undo moves it back; a taken date is a 409', async () => {
    const before = treeFingerprint(home);
    await post('/series-a/commands', { op_id: 'op-3', commands: [{ aggregate: 'series-a/2030-01-13', type: 'move', to: '2030-01-15' }] });
    expect(changed(before).filter((file) => !file.includes('/journal/'))).toEqual(['agendas/series-a/20300113.yml']);
    expect((await read('2030-01-13')).movedTo.toString()).toBe('2030-01-15');
    const taken = await post('/series-a/commands', { op_id: 'op-4', commands: [{ aggregate: 'series-a/2030-01-20', type: 'move', to: '2030-01-15' }] });
    expect(taken).toMatchObject({ status: 409, body: { code: 'date_taken' } });
    await post('/series-a/commands/op-3/undo', {});
    expect((await read('2030-01-13')).movedTo).toBeNull();
  });

  it('answers never carry a file version or revision', async () => {
    const res = await post('/series-a/commands', { op_id: 'op-5', commands: [{ aggregate: 'series-a/2030-01-13', type: 'hide', itemId: 'item-a' }] });
    expect(JSON.stringify(res.body)).not.toMatch(/version|revision|digest|etag/i);
  });

  it('while the flag is legacy the program answers, and adding a meeting is refused', async () => {
    materializer = 'legacy';
    const before = treeFingerprint(home);
    const res = await post('/series-a/commands', { commands: [{ type: 'set-cell', row: 'r', date: '2030-01-13' }] });
    expect(res.body).toEqual({ legacy: true });
    expect(program.calls).toHaveLength(1);
    const bonus = await post('/series-a/occurrences', { op_id: 'op-6', date: '2030-01-09' });
    expect(bonus).toMatchObject({ status: 409, body: { code: 'materializer_legacy' } });
    expect(changed(before)).toEqual([]);
  });

  it('the planner\'s own commands still reach the program under the series flag', async () => {
    const res = await post('/series-a/commands', { commands: [{ type: 'set-cell', row: 'r', date: '2030-01-13' }] });
    expect(res.body).toEqual({ legacy: true });
    const undo = await post('/series-a/commands/op-legacy/undo', { op_id: 'op-legacy-undo' });
    expect(undo.body).toEqual({ legacyUndo: true });
    expect(program.calls).toHaveLength(2);
  });

  it('at the cutover only what a date alone has is changed here; the rest is a 409 that points to the planner', async () => {
    accepts = (command) => ['addItem', 'removeItem', 'hide', 'place', 'setTitle', 'setDisplayStart'].includes(command.type) && command.aggregate?.includes('/');
    const before = treeFingerprint(home);
    const move = await post('/series-a/commands', { op_id: 'op-7', commands: [{ aggregate: 'series-a/2030-01-13', type: 'move', to: '2030-01-15' }] });
    expect(move).toMatchObject({ status: 409, body: { code: 'planned_in_program' } });
    const bonus = await post('/series-a/occurrences', { op_id: 'op-8', date: '2030-01-09' });
    expect(bonus).toMatchObject({ status: 409, body: { code: 'planned_in_program' } });
    expect(changed(before)).toEqual([]);
    const hide = await post('/series-a/commands', { op_id: 'op-9', commands: [{ aggregate: 'series-a/2030-01-13', type: 'hide', itemId: 'item-a' }] });
    expect(hide.status).toBe(200);
  });

  it('while the flag is legacy an undo goes to the program, and the series files and journal are untouched', async () => {
    materializer = 'legacy';
    const before = treeFingerprint(home);
    const res = await post('/series-a/commands/op-1/undo', { op_id: 'op-1-undo' });
    expect(res.body).toEqual({ legacyUndo: true });
    expect(program.calls).toEqual([expect.objectContaining({ opId: 'op-1', undoOpId: 'op-1-undo' })]);
    expect(changed(before)).toEqual([]);
  });

  it('refuses a malformed op', async () => {
    expect((await post('/series-a/commands', { op_id: 'bad id', commands: [{ type: 'hide' }] })).status).toBe(422);
    expect((await post('/series-a/commands', { op_id: 'op-7', commands: [] })).status).toBe(422);
    expect((await post('/series-a/occurrences', { op_id: 'op-8', date: '2030-1-9' })).status).toBe(422);
  });
});
