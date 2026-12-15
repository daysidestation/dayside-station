import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, cpSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { YamlProgramStore } from '../adapters/YamlProgramStore.mjs';
import { AgendaWriteLanes } from '../adapters/AgendaWriteLanes.mjs';
import { OccurrenceWriter } from '../application/OccurrenceWriter.mjs';
import { AgendaProgramService } from '../application/AgendaProgramService.mjs';
import { ProgramMigration } from '../application/ProgramMigration.mjs';
import { createAdminAgendasRouter } from './adminAgendas.mjs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, '..', 'application', '__fixtures__', 'program-migration');

const span = { from: '2025-12-31', until: null };
const calendar = { frequency: 'weekly', timezone: 'America/Los_Angeles', meeting_day: 'wednesday', rollover: '03:00' };
const seriesV2 = (seriesId) => ({
  schema: 'agenda-series/v2',
  household_id: 'home',
  series_id: seriesId,
  revision: 0,
  title: 'Midweek',
  status: 'active',
  calendar,
});
const program = {
  schema: 'agenda-program/v1',
  household_id: 'home',
  series_id: 'midweek',
  revision: 0,
  people: [],
  sections: [{ uid: 'main', rows: ['a'] }],
  rows: { a: { title: 'Song', item: {}, rule: { kind: 'pick', when_empty: 'hold' }, span } },
  occurrences: {},
};
const logger = { info() {}, warn() {}, error() {} };
const sequenceSource = {
  sequence: async ({ contentId }) => {
    if (contentId === 'src:box') {
      return { ids: ['s:1', 's:2'], title: 'Box' };
    }
    throw Object.assign(new Error("This can't be played in order"), { code: 'not_sequenceable' });
  },
};

let dir;
let app;
const base = '/agendas/midweek';
const write = (seriesId, name, document) => {
  const folder = path.join(dir, 'agendas', 'series', seriesId);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, name), yaml.dump(document));
};
const setCell = (opId, date, input) => ({ op_id: opId, type: 'set-cell', row: 'a', date, value: { input } });
const cellOf = (body, date) => body.columns.find((column) => column.date === date).rows[0].item.input;

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-http-'));
  const clock = () => new Date('2026-01-05T20:00:00Z');
  const store = new YamlProgramStore({ pathForHousehold: () => dir, lanes: new AgendaWriteLanes() });
  const directory = { resolve: async () => null };
  const writer = new OccurrenceWriter({ store, directory, sequenceSource, clock, logger });
  const service = new AgendaProgramService({ store, writer, clock, logger });
  write('midweek', 'series.yml', seriesV2('midweek'));
  await store.writeProgram({ householdId: 'home', seriesId: 'midweek', document: program });
  write('weekly', 'series.yml', { ...seriesV2('weekly'), schema: 'agenda-series/v1' });
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { sub: 'host', roles: ['parent'] };
    next();
  });
  const programMigration = new ProgramMigration({ store, clock });
  const router = createAdminAgendasRouter({
    householdId: 'home',
    planning: null,
    program: service,
    programMigration,
    logger,
  });
  app.use('/agendas', router);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('program routes', () => {
  it('answers 409 for a series still on weekly plans', async () => {
    const response = await request(app).get('/agendas/weekly/table');
    expect(response).toMatchObject({ status: 409, body: { code: 'series_not_migrated' } });
  });

  it('returns the table with held, current and following dates by default', async () => {
    const response = await request(app).get(`${base}/table`);
    expect(response.status).toBe(200);
    expect(response.body.current.date).toBe('2026-01-07');
    expect(response.body.columns).toHaveLength(9);
    expect(response.body.columns.map((column) => column.held).slice(0, 3)).toEqual([true, true, false]);
    const ranged = await request(app).get(`${base}/table?from=2026-01-07&count=2`);
    expect(ranged.body.columns.map((column) => column.date)).toEqual(['2026-01-07', '2026-01-14']);
    expect((await request(app).get(`${base}/table?count=999`)).status).toBe(422);
    expect((await request(app).get(`${base}/table?from=soon`)).status).toBe(422);
  });

  it('applies a command, shows it in the table, and treats a repeat as harmless', async () => {
    const first = await request(app).post(`${base}/commands`).set('X-Dayside-Client', 'laptop')
      .send({ commands: [setCell('op-1', '2026-01-14', 'src:song/2')] });
    expect(first).toMatchObject({ status: 200, body: { revision: 1, applied: ['op-1'], rejected: [] } });
    const table = await request(app).get(`${base}/table?from=2026-01-07&count=2`);
    expect(cellOf(table.body, '2026-01-14')).toBe('src:song/2');
    const repeat = await request(app).post(`${base}/commands`)
      .send({ commands: [setCell('op-1', '2026-01-14', 'src:song/2')] });
    expect(repeat.body).toMatchObject({ revision: 1, applied: ['op-1'] });
    const journal = await request(app).get(`${base}/journal?date=2026-01-14`);
    expect(journal.body.entries).toHaveLength(1);
    expect(journal.body.entries[0]).toMatchObject({ op_id: 'op-1', actor: 'host', device: 'laptop' });
  });

  it('undoes a command', async () => {
    await request(app).post(`${base}/commands`).send({ commands: [setCell('op-1', '2026-01-14', 'src:song/2')] });
    const unnamed = await request(app).post(`${base}/commands/op-1/undo`).send({});
    expect(unnamed.status).toBe(422);
    const undo = await request(app).post(`${base}/commands/op-1/undo`).send({ op_id: 'u-1' });
    expect(undo).toMatchObject({ status: 200, body: { revision: 2, applied: ['u-1'] } });
    const table = await request(app).get(`${base}/table?from=2026-01-07&count=2`);
    expect(table.body.columns[1].rows[0].item.input).toBeUndefined();
    expect((await request(app).post(`${base}/commands/missing/undo`).send({ op_id: 'u-2' })).status).toBe(404);
  });

  it('refuses a malformed batch', async () => {
    expect((await request(app).post(`${base}/commands`).send({ commands: [] })).status).toBe(422);
    expect((await request(app).post(`${base}/commands`).send({ commands: [1] })).status).toBe(422);
    expect((await request(app).post(`${base}/commands`).send({ other: true })).status).toBe(422);
    // Ops are idempotent per cell; there is no whole-document revision check to ask for.
    const commands = [setCell('op-1', '2026-01-14', 'src:song/2')];
    const withRevision = await request(app).post(`${base}/commands`).send({ commands, base_revision: 0 });
    expect(withRevision.status).toBe(422);
  });

  it('checks whether a source can be walked in order', async () => {
    const ok = await request(app).post(`${base}/rules/check`).send({ within: 'src:box' });
    expect(ok).toMatchObject({ status: 200, body: { ok: true, title: 'Box' } });
    const refused = await request(app).post(`${base}/rules/check`).send({ within: 'src:song/1' });
    expect(refused).toMatchObject({ status: 422, body: { code: 'not_sequenceable' } });
  });

  it('dry-runs a move to the program model without writing', async () => {
    cpSync(fixtures, path.join(dir, 'agendas', 'series', 'together'), { recursive: true });
    const before = readdirSync(path.join(dir, 'agendas', 'series', 'together')).sort();
    const dryRun = '/agendas/together/program-migration/dry-run';
    const response = await request(app).post(dryRun).send({ meetingDay: 'sunday' });
    expect(response.status).toBe(200);
    expect(response.body.report.blockers).toEqual([]);
    expect(response.body.program.schema).toBe('agenda-program/v1');
    expect(readdirSync(path.join(dir, 'agendas', 'series', 'together')).sort()).toEqual(before);
    const bad = await request(app).post(dryRun).send({ meetingDay: 'someday' });
    expect(bad.status).toBe(422);
  });

  it('is unavailable when the program service is not installed', async () => {
    const bare = express();
    bare.use(express.json());
    bare.use((req, _res, next) => {
      req.user = { sub: 'host', roles: ['parent'] };
      next();
    });
    bare.use('/agendas', createAdminAgendasRouter({ householdId: 'home', planning: null, logger }));
    expect((await request(bare).get(`${base}/table`)).status).toBe(503);
  });
});
