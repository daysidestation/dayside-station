import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { YamlSeriesRepository } from '../adapters/yaml/YamlSeriesRepository.mjs';
import { AgendaPlanningService } from '../application/AgendaPlanningService.mjs';
import { createAdminAgendasRouter } from './adminAgendas.mjs';
import { AgendaResourceAliases } from '../AgendaResourceAliases.mjs';
import { writeSeriesFile, seriesPlain } from '../testing/seriesRuntime.mjs';

const noAliases = () => new AgendaResourceAliases();

let dir;
let app;
let series;
let logged;
const agendasRoot = () => path.join(dir, 'agendas');
const purgedRoot = () => path.join(dir, 'agendas', '_purged');
const DATE_FILE = '20260107.yml';

function seed(id, title, day) {
  writeSeriesFile(dir, { ...seriesPlain({ id, day, title }) });
  mkdirSync(path.join(agendasRoot(), id), { recursive: true });
  writeFileSync(path.join(agendasRoot(), id, DATE_FILE), 'kept: true\n');
}

async function archive(seriesId) {
  const current = await request(app).get(`/agendas/${seriesId}`);
  return request(app).post(`/agendas/${seriesId}/archive`).set('If-Match', current.headers.etag).send({});
}

const purge = (seriesId, confirmTitle) => request(app).delete(`/agendas/${seriesId}`).send({ confirmTitle });
const listed = async () => series.list({ householdId: 'home' });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-purge-'));
  logged = [];
  series = new YamlSeriesRepository({ pathForHousehold: () => dir });
  const logger = { info: (event, data) => logged.push({ event, data }), warn() {}, error() {} };
  const planning = new AgendaPlanningService({
    series, clock: () => new Date('2026-12-08T15:30:00.123Z'), logger, aliases: noAliases(),
  });
  seed('together', 'Together', 'monday');
  seed('midweek', 'Midweek', 'wednesday');
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { sub: 'host', roles: ['parent'] }; next(); });
  app.use('/agendas', createAdminAgendasRouter({ householdId: 'home', planning, logger }));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('purging a series', () => {
  it('refuses an active series', async () => {
    expect(await purge('midweek', 'Midweek')).toMatchObject({ status: 409, body: { code: 'not_archived' } });
    expect(await listed()).toContain('midweek');
  });

  it('archives a series, then refuses a title that is not exact', async () => {
    const archived = await archive('midweek');
    expect(archived).toMatchObject({ status: 200, body: { status: 'archived', revision: 2 } });
    expect(archived.body.schema).toBe('agenda-series/v2');
    expect(await purge('midweek', 'midweek')).toMatchObject({ status: 422, body: { code: 'title_mismatch' } });
    expect(await purge('midweek', 'Midweek ')).toMatchObject({ status: 422, body: { code: 'title_mismatch' } });
    expect((await request(app).delete('/agendas/midweek').send({})).status).toBe(422);
    expect(await listed()).toContain('midweek');
  });

  it('moves an archived series and its date folder under _purged, out of the series list', async () => {
    expect((await archive('together')).status).toBe(200);
    const response = await purge('together', 'Together');
    expect(response).toMatchObject({
      status: 200,
      body: { seriesId: 'together', purgedTo: 'agendas/_purged/together-20261208T153000Z' },
    });
    expect(await listed()).toEqual(['midweek']);
    expect(existsSync(path.join(agendasRoot(), 'together'))).toBe(false);
    expect(existsSync(path.join(agendasRoot(), 'together.yml'))).toBe(false);
    const moved = path.join(purgedRoot(), 'together-20261208T153000Z');
    expect(readdirSync(moved).sort()).toEqual(['together', 'together.yml']);
    expect(readdirSync(path.join(moved, 'together'))).toEqual([DATE_FILE]);
    expect(logged.find((entry) => entry.event === 'agenda.series.purged').data)
      .toMatchObject({ seriesId: 'together', purgedTo: 'agendas/_purged/together-20261208T153000Z' });
    expect((await request(app).get('/agendas/together')).status).toBe(404);
  });

  it('never overwrites an earlier purge with the same stamp', async () => {
    mkdirSync(path.join(purgedRoot(), 'together-20261208T153000Z'), { recursive: true });
    await archive('together');
    const response = await purge('together', 'Together');
    expect(response.body.purgedTo).toBe('agendas/_purged/together-20261208T153000Z.1');
  });

  it('answers 404 for an unknown series', async () => {
    expect(await purge('missing', 'Missing')).toMatchObject({ status: 404, body: { code: 'not_found' } });
  });

  it('lists only series files, never _-prefixed folders or the date folders', async () => {
    mkdirSync(path.join(purgedRoot(), 'old'), { recursive: true });
    mkdirSync(path.join(agendasRoot(), '_backups'), { recursive: true });
    expect((await listed()).sort()).toEqual(['midweek', 'together']);
    expect((await request(app).get('/agendas')).body.series.map(({ document }) => document.series_id)).toEqual(['midweek', 'together']);
  });
});

describe('purge side effects', () => {
  function service({ aliases = noAliases(), repository = series } = {}) {
    const logger = { info: (event, data) => logged.push({ event, data }), warn: (event, data) => logged.push({ event, data }) };
    return new AgendaPlanningService({ series: repository, clock: () => new Date('2026-12-08T15:30:00Z'), logger, aliases });
  }
  const archiveDirect = async (planning, seriesId) => {
    const current = await planning.readSeries({ householdId: 'home', seriesId });
    await planning.archiveSeries({ householdId: 'home', seriesId, expectedEtag: current.etag });
  };

  it('refuses a series a list alias still points at', async () => {
    const aliases = new AgendaResourceAliases({ registrations: [{
      kind: 'list', id: 'old-list', owner: 'agenda', canonicalContentId: 'agenda:together',
      adminUrl: '/admin/content/agendas/together',
    }] });
    const planning = service({ aliases });
    await archiveDirect(planning, 'together');
    await expect(planning.purgeSeries({ householdId: 'home', seriesId: 'together', confirmTitle: 'Together' }))
      .rejects.toMatchObject({ code: 'alias_registered', aliases: [{ kind: 'list', id: 'old-list' }] });
    expect(await listed()).toContain('together');
  });

  it('refuses to purge when the alias check or the repository purge is not installed', async () => {
    const noPurge = { get: (...a) => series.get(...a), list: (...a) => series.list(...a), exists: (...a) => series.exists(...a), save: (...a) => series.save(...a) };
    for (const missing of [{ aliases: null }, { aliases: {} }, { repository: noPurge }]) {
      const planning = service(missing);
      await archiveDirect(planning, 'together').catch(() => {});
      await expect(planning.purgeSeries({ householdId: 'home', seriesId: 'together', confirmTitle: 'Together' }))
        .rejects.toMatchObject({ code: 'feature_unavailable' });
    }
    expect(await listed()).toContain('together');
  });

  it('reports a purge whose directory sync failed as done, not durable, and logs it', async () => {
    // The repository moved the files but could not sync the directory.
    class UnsyncedRepository extends YamlSeriesRepository {
      async purge(input) {
        const result = await super.purge(input);
        return { ...result, durable: false };
      }
    }
    const planning = service({ repository: new UnsyncedRepository({ pathForHousehold: () => dir }) });
    await archiveDirect(planning, 'together');
    const result = await planning.purgeSeries({ householdId: 'home', seriesId: 'together', confirmTitle: 'Together' });
    expect(result).toMatchObject({ purgedTo: 'agendas/_purged/together-20261208T153000Z', durable: false });
    expect(logged.find((entry) => entry.event === 'agenda.series.purged').data).toMatchObject({ durable: false });
    expect(logged.map((entry) => entry.event)).toContain('agenda.series.purge_unsynced');
    expect(await listed()).toEqual(['midweek']);
  });

  it('still fails a purge whose move did not happen', async () => {
    class BrokenRepository extends YamlSeriesRepository {
      async purge() {
        throw Object.assign(new Error('rename failed'), { code: 'EXDEV' });
      }
    }
    const planning = service({ repository: new BrokenRepository({ pathForHousehold: () => dir }) });
    await archiveDirect(planning, 'together');
    await expect(planning.purgeSeries({ householdId: 'home', seriesId: 'together', confirmTitle: 'Together' }))
      .rejects.toMatchObject({ code: 'EXDEV' });
    expect(logged.map((entry) => entry.event)).not.toContain('agenda.series.purged');
    expect((await listed()).sort()).toEqual(['midweek', 'together']);
  });
});
