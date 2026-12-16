import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { createAdminAgendasRouter } from './adminAgendas.mjs';
import { createSeriesRuntime, heldOccurrencePlain, seriesPlain, writeSeriesFile, writeOccurrenceFile } from '../testing/seriesRuntime.mjs';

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
const base = '/agendas/series-a';
const seriesFile = () => path.join(dir, 'agendas', 'series-a.yml');
const closed = (date) => heldOccurrencePlain({ date, values: { a: 'src:song/1' } });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-http-'));
  const clock = () => new Date('2026-01-05T20:00:00Z');
  writeSeriesFile(dir, seriesPlain({
    day: 'wednesday', timezone: 'America/Los_Angeles',
    sections: [{ id: 'main', title: '', items: ['a'] }],
    items: [{ id: 'a', title: 'Song', target: 'src:song/1', action: 'Play', availability: { span: { from: '2025-12-17' } } }],
  }));
  writeOccurrenceFile(dir, closed('2025-12-24'));
  writeOccurrenceFile(dir, closed('2025-12-31'));
  const { service } = createSeriesRuntime({ dir, clock, logger, sequenceSource });
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { sub: 'host', roles: ['parent'] };
    next();
  });
  app.use('/agendas', createAdminAgendasRouter({ householdId: 'home', planning: null, program: service, logger }));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('program routes', () => {
  it('returns the table with held, current and following dates by default', async () => {
    const response = await request(app).get(`${base}/table`);
    expect(response.status).toBe(200);
    expect(response.body.current.date).toBe('2026-01-07');
    expect(response.body.columns.map((column) => column.held).slice(0, 3)).toEqual([true, true, false]);
    const ranged = await request(app).get(`${base}/table?from=2026-01-07&count=2`);
    expect(ranged.body.columns.map((column) => column.date)).toEqual(['2026-01-07', '2026-01-14']);
    expect((await request(app).get(`${base}/table?count=999`)).status).toBe(422);
    expect((await request(app).get(`${base}/table?from=soon`)).status).toBe(422);
  });

  it('refuses the program\'s own commands, their undo and a meeting-day change with 409 planner_series, writing nothing', async () => {
    const before = readFileSync(seriesFile(), 'utf8');
    const command = { op_id: 'op-1', type: 'set-cell', row: 'a', date: '2026-01-14', value: { input: 'src:song/2' } };
    expect(await request(app).post(`${base}/commands`).send({ commands: [command] }))
      .toMatchObject({ status: 409, body: { code: 'planner_series' } });
    expect(await request(app).post(`${base}/commands/op-1/undo`).send({ op_id: 'u-1' }))
      .toMatchObject({ status: 409, body: { code: 'planner_series' } });
    expect(await request(app).put(`${base}/calendar`).send({ meeting_day: 'friday' }))
      .toMatchObject({ status: 409, body: { code: 'planner_series' } });
    expect(readFileSync(seriesFile(), 'utf8')).toBe(before);
  });

  it('refuses a malformed batch before anything else', async () => {
    expect((await request(app).post(`${base}/commands`).send({ commands: [] })).status).toBe(422);
    expect((await request(app).post(`${base}/commands`).send({ commands: [1] })).status).toBe(422);
    expect((await request(app).post(`${base}/commands`).send({ other: true })).status).toBe(422);
  });

  it('checks whether a source can be walked in order', async () => {
    const ok = await request(app).post(`${base}/rules/check`).send({ within: 'src:box' });
    expect(ok).toMatchObject({ status: 200, body: { ok: true, title: 'Box' } });
    const refused = await request(app).post(`${base}/rules/check`).send({ within: 'src:song/1' });
    expect(refused).toMatchObject({ status: 422, body: { code: 'not_sequenceable' } });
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
