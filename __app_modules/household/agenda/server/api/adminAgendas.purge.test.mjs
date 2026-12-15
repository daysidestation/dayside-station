import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { YamlAgendaRepository } from '../adapters/YamlAgendaRepository.mjs';
import { AgendaWriteLanes } from '../adapters/AgendaWriteLanes.mjs';
import { AgendaPlanningService } from '../application/AgendaPlanningService.mjs';
import { createAdminAgendasRouter } from './adminAgendas.mjs';
import { AgendaResourceAliases } from '../AgendaResourceAliases.mjs';
import { writtenListFile } from '../testing/writtenListIds.mjs';

const noAliases = () => new AgendaResourceAliases();
const noStore = { forgetSeries() {} };

const v1 = {
  schema: 'agenda-series/v1', series_id: 'together', household_id: 'home', revision: 0, title: 'Together',
  calendar: { frequency: 'weekly', timezone: 'UTC', week_starts_on: 'monday', default_day: 'monday' },
  status: 'active', defaults: { participants: [], list: { sections: [] }, activity_settings: {} },
};
const v2 = {
  schema: 'agenda-series/v2', household_id: 'home', series_id: 'midweek', revision: 0, title: 'Midweek',
  status: 'active',
  calendar: { frequency: 'weekly', timezone: 'UTC', meeting_day: 'wednesday', rollover: '03:00' },
};

let dir;
let app;
let repository;
let logged;
const seriesRoot = () => path.join(dir, 'agendas', 'series');
const purgedRoot = () => path.join(dir, 'agendas', '_purged');

function writeSeries(document) {
  const folder = path.join(seriesRoot(), document.series_id);
  mkdirSync(path.join(folder, 'plans'), { recursive: true });
  writeFileSync(path.join(folder, 'series.yml'), yaml.dump(document));
  writeFileSync(path.join(folder, 'plans', writtenListFile('2026-01-07')), 'kept: true\n');
}

async function archive(seriesId) {
  const current = await request(app).get(`/agendas/${seriesId}`);
  return request(app).post(`/agendas/${seriesId}/archive`).set('If-Match', current.headers.etag).send({});
}

const purge = (seriesId, confirmTitle) => request(app).delete(`/agendas/${seriesId}`).send({ confirmTitle });
const listed = async () => (await repository.listSeries({ householdId: 'home' })).map((s) => s.document.series_id);

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-purge-'));
  logged = [];
  repository = new YamlAgendaRepository({ pathForHousehold: () => dir, lanes: new AgendaWriteLanes() });
  const logger = { info: (event, data) => logged.push({ event, data }), warn() {}, error() {} };
  const planning = new AgendaPlanningService({
    repository, clock: () => new Date('2026-12-08T15:30:00.123Z'), ids: {},
    validateActivities: async () => ({ valid: true, errors: [] }), logger,
    aliases: noAliases(), programStore: noStore,
  });
  writeSeries(v1);
  writeSeries(v2);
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

  it('archives a program series, then refuses a title that is not exact', async () => {
    const archived = await archive('midweek');
    expect(archived).toMatchObject({ status: 200, body: { status: 'archived', revision: 1 } });
    expect(archived.body.schema).toBe('agenda-series/v2');
    expect(await purge('midweek', 'midweek')).toMatchObject({ status: 422, body: { code: 'title_mismatch' } });
    expect(await purge('midweek', 'Midweek ')).toMatchObject({ status: 422, body: { code: 'title_mismatch' } });
    expect((await request(app).delete('/agendas/midweek').send({})).status).toBe(422);
    expect(await listed()).toContain('midweek');
  });

  it('moves an archived series under _purged, out of the series list', async () => {
    expect((await archive('together')).status).toBe(200);
    const response = await purge('together', 'Together');
    expect(response).toMatchObject({
      status: 200,
      body: { seriesId: 'together', purgedTo: 'agendas/_purged/together-20261208T153000Z' },
    });
    expect(await listed()).toEqual(['midweek']);
    expect(existsSync(path.join(seriesRoot(), 'together'))).toBe(false);
    const moved = path.join(purgedRoot(), 'together-20261208T153000Z');
    expect(readdirSync(moved).sort()).toEqual(['plans', 'series.yml']);
    expect(readdirSync(path.join(moved, 'plans'))).toEqual([writtenListFile('2026-01-07')]);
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

  it('skips _-prefixed folders when listing series', async () => {
    mkdirSync(path.join(seriesRoot(), '_purged', 'old'), { recursive: true });
    mkdirSync(path.join(seriesRoot(), '_backups'), { recursive: true });
    expect((await listed()).sort()).toEqual(['midweek', 'together']);
  });
});

describe('purge side effects', () => {
  function service({ aliases = noAliases(), programStore = noStore } = {}) {
    const logger = { info: (event, data) => logged.push({ event, data }), warn: (event, data) => logged.push({ event, data }) };
    return new AgendaPlanningService({
      repository, clock: () => new Date('2026-12-08T15:30:00Z'), ids: {},
      validateActivities: async () => ({ valid: true, errors: [] }), logger, aliases, programStore,
    });
  }
  const archiveDirect = async (planning, seriesId) => {
    const current = await repository.readSeries({ householdId: 'home', seriesId });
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

  it('refuses to purge when the alias check or the program store is not installed', async () => {
    for (const missing of [{ aliases: null }, { programStore: null }, { aliases: {} }]) {
      const planning = service(missing);
      await archiveDirect(planning, 'together').catch(() => {});
      await expect(planning.purgeSeries({ householdId: 'home', seriesId: 'together', confirmTitle: 'Together' }))
        .rejects.toMatchObject({ code: 'feature_unavailable' });
    }
    expect(await listed()).toContain('together');
  });

  it('forgets the program store\'s memory of the series inside the lane', async () => {
    const forgotten = [];
    const planning = service({ programStore: { forgetSeries: (ids) => forgotten.push(ids) } });
    await archiveDirect(planning, 'midweek');
    await planning.purgeSeries({ householdId: 'home', seriesId: 'midweek', confirmTitle: 'Midweek' });
    expect(forgotten).toEqual([{ householdId: 'home', seriesId: 'midweek' }]);
  });

  it('reports a purge whose directory sync failed as done, not durable, and logs it', async () => {
    const { renameSync } = await import('node:fs');
    // The rename lands, then the directory fsync throws.
    class UnsyncedRepository extends YamlAgendaRepository {
      moveFolder(source, target) {
        renameSync(source, target);
        throw Object.assign(new Error('fsync failed'), { code: 'EIO' });
      }
    }
    repository = new UnsyncedRepository({ pathForHousehold: () => dir, lanes: new AgendaWriteLanes() });
    const planning = service();
    await archiveDirect(planning, 'together');
    const result = await planning.purgeSeries({ householdId: 'home', seriesId: 'together', confirmTitle: 'Together' });
    expect(result).toMatchObject({ purgedTo: 'agendas/_purged/together-20261208T153000Z', durable: false });
    expect(logged.find((entry) => entry.event === 'agenda.series.purged').data).toMatchObject({ durable: false });
    expect(logged.map((entry) => entry.event)).toContain('agenda.series.purge_unsynced');
    expect(await listed()).toEqual(['midweek']);
  });

  it('still fails a purge whose rename did not happen', async () => {
    class BrokenRepository extends YamlAgendaRepository {
      moveFolder() {
        throw Object.assign(new Error('rename failed'), { code: 'EXDEV' });
      }
    }
    repository = new BrokenRepository({ pathForHousehold: () => dir, lanes: new AgendaWriteLanes() });
    const planning = service();
    await archiveDirect(planning, 'together');
    await expect(planning.purgeSeries({ householdId: 'home', seriesId: 'together', confirmTitle: 'Together' }))
      .rejects.toMatchObject({ code: 'EXDEV' });
    expect(logged.map((entry) => entry.event)).not.toContain('agenda.series.purged');
    expect((await listed()).sort()).toEqual(['midweek', 'together']);
  });
});
