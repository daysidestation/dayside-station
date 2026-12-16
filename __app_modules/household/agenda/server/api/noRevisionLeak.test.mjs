/**
 * Standing test (Phase 8, F2): no file revision, digest or ETag inside an
 * agenda API body or a launch reference. A menu tile that carried one went 409
 * after any background write; staleness is semantic now (the item must still
 * be on the occurrence with the same action).
 *
 * Real adapters on a temp household: the meeting-night rig (repository,
 * ledger, codec, provider, projector, content adapter, launch service) behind
 * the real content list route, and the series command routes on the YAML
 * series, occurrence and journal adapters.
 */
import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { createTempDir, deleteDir, readTextFromPath } from '#system/utils/FileIO.mjs';
import yaml from 'js-yaml';
import { createSeriesRuntime, seriesPlain, writeSeriesFile, fakeDirectory } from '../testing/seriesRuntime.mjs';
import { ContentSourceRegistry } from '../../../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs';
import { RegistryContentCatalogGateway } from '../../../../../__capabilities/content-catalog/server/adapters/RegistryContentCatalogGateway.mjs';
import { ListBrowseService } from '../../../../../__capabilities/content-catalog/server/application/services/ListBrowseService.mjs';
import { createListRouter } from '../../../../../__capabilities/content-catalog/server/api/list.mjs';
import { LIST_ROUTE, listRoute } from '../../../../../__capabilities/content-catalog/portable/list-route.mjs';
import { AgendaContentId } from '../domain/ids.mjs';
import { createMeetingNightRig } from '../testing/meetingNightRig.mjs';
import { createAdminAgendasRouter } from './adminAgendas.mjs';
import { YamlSeriesRepository } from '../adapters/yaml/YamlSeriesRepository.mjs';
import { YamlOccurrenceRepository } from '../adapters/yaml/YamlOccurrenceRepository.mjs';
import { YamlJournal } from '../adapters/yaml/YamlJournal.mjs';
import { ApplyCommands } from '../application/usecases/ApplyCommands.mjs';
import { Undo } from '../application/usecases/Undo.mjs';
import { SeriesSerialization } from '../application/SeriesSerialization.mjs';
import { Series } from '../domain/entities/Series.mjs';
import { fixedClock } from '../testing/commandFakes.mjs';

const STORAGE_KEY = /revision|digest|etag/i;
// A series command answer carries no file version either (a launch answer's `consumer.version` is the item type's).
const COMMAND_KEY = /revision|digest|etag|version/i;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

/**
 * Every path in `body` whose key names a revision, digest, ETag or version.
 * `allowed` lists the paths a capability's own contract requires, with the
 * one value each may hold.
 */
function storageFields(body, allowed = {}, pattern = STORAGE_KEY) {
  const found = [];
  const walk = (value, at) => {
    if (Array.isArray(value)) { value.forEach((entry, index) => walk(entry, `${at}[${index}]`)); return; }
    if (!value || typeof value !== 'object') return;
    for (const [key, entry] of Object.entries(value)) {
      const here = at ? `${at}.${key}` : key;
      if (pattern.test(key) && !(Object.hasOwn(allowed, here) && allowed[here] === entry)) found.push(here);
      walk(entry, here);
    }
  };
  walk(body, '');
  return found;
}

/**
 * The series file's version, as the ETag text the admin series routes send
 * (`"series-v<n>"`): it must appear in no list or launch body. Lists are
 * computed on read and have no revision or digest of their own.
 */
async function storedMarks(rig) {
  const { version } = yaml.load(readTextFromPath(path.join(rig.dir, 'agendas', `${rig.seriesId}.yml`)));
  return [`series-v${version}`];
}

/** A background write: the series file changes between a menu and a tap. */
const backgroundWrite = (rig) => rig.changeSeries((plain) => { plain.title = `${plain.title} (changed)`; });

function expectClean(body, marks, allowed) {
  expect(storageFields(body, allowed)).toEqual([]);
  const text = JSON.stringify(body);
  for (const mark of marks) expect(text).not.toContain(mark);
}

/** The participant context's scope must carry a revision (the capability's contract); an occurrence's is always 0. */
const CONTEXT_SCOPE = { 'participant_context.scope.revision': 0 };

describe('no file revision, digest or ETag reaches a client', () => {
  let rig;
  let home;
  afterEach(() => {
    rig?.cleanup();
    rig = null;
    if (home) deleteDir(home);
    home = null;
  });

  it('the menu list, served through the content list route, after a background write', async () => {
    rig = await createMeetingNightRig({});
    backgroundWrite(rig);
    const registry = new ContentSourceRegistry();
    registry.register(rig.content);
    const gateway = new RegistryContentCatalogGateway({ registry });
    const browse = new ListBrowseService({ contentCatalog: gateway, contentIdResolver: { resolve: (id) => gateway.resolve(id) } });
    const app = express();
    app.use(LIST_ROUTE, createListRouter({ listBrowse: browse, viewerForRequest: () => ({ householdId: 'home', participant_id: 'parent-1' }) }));
    for (const contentId of [AgendaContentId.forCurrent(rig.seriesId).toString(), rig.occurrenceContentId]) {
      const res = await request(app).get(listRoute(contentId)).set('X-Dayside-Participant-Launch-Version', '1');
      expect(res.status, contentId).toBe(200);
      expect(res.body.items.length).toBeGreaterThan(0);
      expectClean(res.body, await storedMarks(rig));
    }
  });

  it('a launch reference decodes to (occurrence, item, action) only, a v1 reference included', async () => {
    rig = await createMeetingNightRig({});
    const row = (await rig.screenMenu()).items[0];
    const decoded = rig.codec.decode(row.participantLaunches.open.ref);
    expect(Object.keys(decoded).sort()).toEqual(['action', 'householdId', 'itemId', 'occurrenceId']);
    const v1 = `agl_${Buffer.from(JSON.stringify(['agenda-launch-ref/v1', 'home', rig.occurrence.legacyScopeId(), 'row-a', 7, 'open', 'a'.repeat(64)])).toString('base64url')}`;
    expect(rig.codec.decode(v1)).toEqual(decoded);
    expect(storageFields(decoded)).toEqual([]);
  });

  it('the launch answers: inspect, begin and resume', async () => {
    rig = await createMeetingNightRig({});
    const marks = await storedMarks(rig);
    const row = (await rig.screenMenu()).items[0];
    const ref = row.participantLaunches.open;
    const viewer = { participant_id: 'parent-1', householdId: 'home' };
    expectClean(await rig.service.inspect({ ref, action: 'open', viewer }), marks, CONTEXT_SCOPE);
    const ready = await rig.begin({ row, intent: 'open', requestId: 'r1' });
    expect(ready.kind).toBe('ready');
    expectClean(ready, marks, CONTEXT_SCOPE);
    backgroundWrite(rig);
    expectClean(await rig.service.begin({ ref, action: 'open', requestId: 'r2', intent: 'open', viewer }), await storedMarks(rig), CONTEXT_SCOPE);
  });

  it('the series command answers', async () => {
    home = await createTempDir(path.join(tmpdir(), 'agenda-no-revision-'));
    const agendasDir = () => path.join(home, 'agendas');
    const clock = fixedClock('2030-01-02T12:00:00Z');
    const series = new YamlSeriesRepository({ agendasDir });
    const occurrences = new YamlOccurrenceRepository({ agendasDir });
    const journal = new YamlJournal({ agendasDir, householdId: 'h', clock, logger: quiet });
    const serialization = new SeriesSerialization();
    const apply = new ApplyCommands({ series, occurrences, journal, clock, serialization, logger: quiet });
    await series.save({
      householdId: 'h',
      series: Series.fromPlain({
        id: 'series-a', title: 'Series A', status: 'active',
        recurrence: { timezone: 'UTC', rolloverTime: '03:00', rules: [{ frequency: 'weekly', day: 'sunday' }] },
        sections: [{ id: 'main', title: 'Main', items: ['item-a'] }],
        items: [{ id: 'item-a', title: 'Item A', target: 'song:1' }],
        standing: ['user:parent-1'],
      }),
      expectedVersion: 0,
    });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { sub: 'parent-1', roles: ['parent'] }; next(); });
    app.use('/agendas', createAdminAgendasRouter({
      householdId: 'h', planning: {}, program: {}, logger: quiet,
      seriesCommands: { apply, undo: new Undo({ series, occurrences, journal, serialization, applyCommands: apply }) },
    }));
    const answers = [
      await request(app).post('/agendas/series-a/commands').send({ op_id: 'op-1', commands: [{ aggregate: 'series-a/2030-01-13', type: 'addItem', item: { title: 'Talk', target: 'video:1' } }] }),
      await request(app).post('/agendas/series-a/commands').send({ op_id: 'op-1', commands: [{ aggregate: 'series-a/2030-01-13', type: 'addItem', item: { title: 'Talk' } }] }),
      await request(app).post('/agendas/series-a/occurrences').send({ op_id: 'op-2', date: '2030-01-09', basis: 'empty' }),
      await request(app).post('/agendas/series-a/commands/op-1/undo').send({}),
      await request(app).post('/agendas/series-a/commands/op-1/undo').send({}),
    ];
    for (const res of answers) {
      expect(res.status).toBeLessThan(500);
      expect(storageFields(res.body, {}, COMMAND_KEY)).toEqual([]);
    }
  });

  // The planner table read (`GET /:series/table`): the planner sends series
  // commands, which take no precondition, so the table carries no revision,
  // digest or ETag.
  it('the planner table read carries no revision, digest or ETag', async () => {
    home = await createTempDir(path.join(tmpdir(), 'agenda-table-leak-'));
    writeSeriesFile(home, seriesPlain({
      version: 4,
      sections: [{ id: 'main', title: 'Main', items: ['a'] }],
      items: [{ id: 'a', title: 'Item A', target: 'video:1', action: 'Play', availability: { span: { from: '2030-01-01' } } }],
      standing: ['user:parent-1'],
    }));
    const { service } = createSeriesRuntime({ dir: home, clock: fixedClock('2030-01-03T12:00:00Z'), directory: fakeDirectory(['user:parent-1']) });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { sub: 'parent-1', roles: ['parent'] }; next(); });
    app.use('/agendas', createAdminAgendasRouter({ householdId: 'home', planning: {}, program: service, logger: quiet }));
    const res = await request(app).get('/agendas/series-a/table');
    expect(res.status).toBe(200);
    expect(res.body.planner).toBe('series');
    // (Express's own weak ETag is a hash of this body, not of any file.)
    expect(res.headers.etag ?? '').toMatch(/^(W\/.*)?$/);
    expect(storageFields(res.body)).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain('series-v');
  });
});
