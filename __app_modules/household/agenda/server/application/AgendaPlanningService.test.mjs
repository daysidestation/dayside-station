import { it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlAgendaRepository } from '../adapters/YamlAgendaRepository.mjs';
import { YamlProgramStore } from '../adapters/YamlProgramStore.mjs';
import { validateProgram } from '../domain/programContract.mjs';
import { AgendaPlanningService } from './AgendaPlanningService.mjs';

let dir, repo, store, service;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'agenda-'));
  repo = new YamlAgendaRepository({ pathForHousehold: () => dir });
  store = new YamlProgramStore({ pathForHousehold: () => dir });
  service = new AgendaPlanningService({
    repository: repo,
    programStore: store,
    clock: () => new Date('2026-11-16T20:00:00Z'),
    householdTimezone: 'America/Los_Angeles',
    logger: { info() {} },
  });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const seriesFile = (id, file) => path.join(dir, 'agendas', 'series', id, file);

it('creates a series planned as one program, with an empty program and the chosen meeting day', async () => {
  const created = await service.createSeries({ householdId: 'home', title: ' Game Night ', meetingDay: 'tuesday' });
  expect(created.etag).toMatch(/^"/);
  expect(created.document).toMatchObject({
    schema: 'agenda-series/v2',
    series_id: 'game-night',
    title: 'Game Night',
    status: 'active',
    revision: 0,
    calendar: { frequency: 'weekly', timezone: 'America/Los_Angeles', meeting_day: 'tuesday', rollover: '03:00' },
  });
  const program = yaml.load(readFileSync(seriesFile('game-night', 'program.yml'), 'utf8'));
  expect(validateProgram(program).valid).toBe(true);
  expect(program).toMatchObject({ people: [], sections: [{ uid: 'main', rows: [] }], rows: {}, occurrences: {} });
  expect(await store.readHistory({ householdId: 'home', seriesId: 'game-night' })).toEqual({ held: {}, aliases: {} });
});

it('gives a second series of the same title an unused id', async () => {
  await service.createSeries({ householdId: 'home', title: 'Game Night', meetingDay: 'tuesday' });
  const second = await service.createSeries({ householdId: 'home', title: 'Game Night', meetingDay: 'friday' });
  expect(second.document.series_id).toBe('game-night-2');
  expect((await repo.listSeries({ householdId: 'home' })).map(({ document }) => document.series_id))
    .toEqual(['game-night', 'game-night-2']);
});

it('takes a chosen id, and refuses one already in use', async () => {
  await service.createSeries({ householdId: 'home', title: 'A', meetingDay: 'monday', seriesId: 'chosen' });
  await expect(service.createSeries({ householdId: 'home', title: 'B', meetingDay: 'monday', seriesId: 'chosen' }))
    .rejects.toMatchObject({ code: 'identity_conflict' });
  expect((await repo.readSeries({ householdId: 'home', seriesId: 'chosen' })).document.title).toBe('A');
});

it('never names a series after a folder the agendas folder keeps for itself', async () => {
  await expect(service.createSeries({ householdId: 'home', title: 'A', meetingDay: 'monday', seriesId: 'runtime' }))
    .rejects.toMatchObject({ code: 'invalid_request', errors: [{ field: 'series_id' }] });
  const named = await service.createSeries({ householdId: 'home', title: 'Series', meetingDay: 'monday' });
  expect(named.document.series_id).toBe('series-2');
});

it('refuses a missing title, an unknown day or an unsafe id', async () => {
  await expect(service.createSeries({ householdId: 'home', title: '  ', meetingDay: 'someday', seriesId: '../x' }))
    .rejects.toMatchObject({
      code: 'invalid_request',
      errors: [{ field: 'title' }, { field: 'meeting_day' }, { field: 'series_id' }],
    });
  expect(await repo.listSeries({ householdId: 'home' })).toEqual([]);
});

it('is unavailable without the program store or the household timezone', async () => {
  const bare = new AgendaPlanningService({ repository: repo, clock: () => new Date(), logger: { info() {} } });
  await expect(bare.createSeries({ householdId: 'home', title: 'A', meetingDay: 'monday' }))
    .rejects.toMatchObject({ code: 'feature_unavailable' });
});

it('archives a series it created', async () => {
  const created = await service.createSeries({ householdId: 'home', title: 'A', meetingDay: 'monday' });
  const archived = await service.archiveSeries({ householdId: 'home', seriesId: 'a', expectedEtag: created.etag });
  expect(archived.document.status).toBe('archived');
  await expect(service.archiveSeries({ householdId: 'home', seriesId: 'a', expectedEtag: created.etag }))
    .rejects.toMatchObject({ code: 'revision_conflict' });
});

it('sets and clears the series picture, with the series ETag', async () => {
  const created = await service.createSeries({ householdId: 'home', title: 'A', meetingDay: 'monday' });
  const set = await service.setSeriesImage({ householdId: 'home', seriesId: 'a', expectedEtag: created.etag, image: '/media/img/lists/art.jpg' });
  expect(set.document.image).toBe('/media/img/lists/art.jpg');
  await expect(service.setSeriesImage({ householdId: 'home', seriesId: 'a', expectedEtag: created.etag, image: null }))
    .rejects.toMatchObject({ code: 'revision_conflict' });
  const cleared = await service.setSeriesImage({ householdId: 'home', seriesId: 'a', expectedEtag: set.etag, image: null });
  expect(cleared.document).not.toHaveProperty('image');
  // The program store reads the same series, picture and all.
  expect((await store.readSeries({ householdId: 'home', seriesId: 'a' })).document).not.toHaveProperty('image');
});

it('refuses a picture that is neither a media path nor a web address', async () => {
  const created = await service.createSeries({ householdId: 'home', title: 'A', meetingDay: 'monday' });
  for (const image of ['', 'file:///etc/passwd', 'img.jpg', '/media/a b.jpg', 42]) {
    await expect(service.setSeriesImage({ householdId: 'home', seriesId: 'a', expectedEtag: created.etag, image }))
      .rejects.toMatchObject({ code: 'invalid_request' });
  }
});

it('seeds the people who are always here, and refuses malformed ones before writing', async () => {
  const people = [{ id: 'p1', person: { kind: 'user', id: 'member-1' } }, { id: 'p2', anonymous: true, name: 'Guest' }];
  await service.createSeries({ householdId: 'home', title: 'A', meetingDay: 'monday', people });
  expect(yaml.load(readFileSync(seriesFile('a', 'program.yml'), 'utf8')).people).toEqual(people);
  await expect(service.createSeries({ householdId: 'home', title: 'B', meetingDay: 'monday', people: [{ id: 'p1', bogus: true }] }))
    .rejects.toMatchObject({ code: 'invalid_request' });
  expect((await repo.listSeries({ householdId: 'home' })).map(({ document }) => document.series_id)).toEqual(['a']);
});
