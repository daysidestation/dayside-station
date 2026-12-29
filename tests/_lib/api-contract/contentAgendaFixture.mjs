import { errorHandlerMiddleware } from '#system/http/middleware/index.mjs';
import YAML from 'yaml';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { mediaOwner, mediaActions, mountMediaFixture } from './mediaFixture.mjs';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, onTestFinished } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { createAdminAgendasRouter } from '../../../__app_modules/household/agenda/server/api/adminAgendas.mjs';
import { AgendaProgramService } from '../../../__app_modules/household/agenda/server/application/AgendaProgramService.mjs';
import { YamlOccurrenceRepository } from '../../../__app_modules/household/agenda/server/adapters/yaml/YamlOccurrenceRepository.mjs';
import { YamlJournal } from '../../../__app_modules/household/agenda/server/adapters/yaml/YamlJournal.mjs';
import { ApplyCommands } from '../../../__app_modules/household/agenda/server/application/usecases/ApplyCommands.mjs';
import { Undo } from '../../../__app_modules/household/agenda/server/application/usecases/Undo.mjs';
import { SeriesSerialization } from '../../../__app_modules/household/agenda/server/application/SeriesSerialization.mjs';
import { AgendaPlanningService } from '../../../__app_modules/household/agenda/server/application/AgendaPlanningService.mjs';
import { YamlSeriesRepository } from '../../../__app_modules/household/agenda/server/adapters/yaml/YamlSeriesRepository.mjs';
import { createAdminContentRouter } from '../../../__capabilities/content-catalog/server/api/admin/content.mjs';
import { createStudyRouter } from '../../../__capabilities/content-catalog/server/composition/api-context.mjs';
import { createAdminContentSegmentsRouter } from '../../../__capabilities/content-catalog/server/api/admin/contentSegments.mjs';
import { ListManagementService } from '../../../__capabilities/content-catalog/server/application/services/ListManagementService.mjs';
import { createCatalogRouter } from '../../../__capabilities/content-catalog/server/api/catalog.mjs';
import { createContentRouter } from '../../../__capabilities/content-catalog/server/api/content.mjs';
import { createDisplayRouter } from '../../../__capabilities/content-catalog/server/api/display.mjs';
import { createInfoRouter } from '../../../__capabilities/content-catalog/server/api/info.mjs';
import { createLibraryRouter } from '../../../__capabilities/content-catalog/server/api/library.mjs';
import { createListRouter } from '../../../__capabilities/content-catalog/server/api/list.mjs';
import { createLocalContentRouter } from '../../../__capabilities/content-catalog/server/api/localContent.mjs';
import { createSiblingsRouter } from '../../../__capabilities/content-catalog/server/api/siblings.mjs';
import { createNeutralStreamRouter } from '../../../__capabilities/content-catalog/server/api/stream.mjs';
import { createTextRouter } from '../../../__capabilities/content-catalog/server/api/text.mjs';
import { createParticipantLaunchesRouter } from '../../../__capabilities/content-catalog/server/api/participantLaunches.mjs';
import { ComposePresentationUseCase } from '../../../__capabilities/playback/server/application/usecases/ComposePresentationUseCase.mjs';
import { ParticipantLaunchService } from '../../../__capabilities/content-catalog/server/application/participants/ParticipantLaunchService.mjs';
import { ParticipantConsumerRegistry } from '../../../__capabilities/content-catalog/server/application/participants/ParticipantConsumerRegistry.mjs';
import { MemoryLaunchRepository } from '../../../__capabilities/content-catalog/server/application/participants/launch/MemoryLaunchRepository.mjs';
import { createContentTargetResolver, createParticipantTargetResolver } from '#composition/participants/targetResolver.mjs';
import { UpdateContentProgress } from '../../../__capabilities/playback/server/application/usecases/UpdateContentProgress.mjs';
import { inventory } from '../../../scripts/access/api-inventory.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { validateApiDocument } from '#composition/access/openApiValidation.mjs';
import { checkSurfaceCoverage } from '#composition/access/surfaceCatalog.mjs';
import { installLearning } from '#composition/learning.mjs';
import { installRooms } from '../../../__capabilities/learning/server/composition.mjs';
import { checkApiContracts } from '../../../scripts/access/check-api-contracts.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

// The page manifest route: one book that answers, one whose source is down.
const pageManifestFixture = async (source, localId) => localId === 'down'
  ? { kind: 'failed', source, localId }
  : { kind: 'found', source, localId, manifest: {
    title: 'Fixture book', totalPages: 1, readingDirection: 'ltr', credits: [],
    pages: [{ index: 1, url: '/api/v1/proxy/komga/page/' + localId + '/1', width: 1200, height: 1800, label: 'Page 1', description: 'Scanned page 1 of 1' }],
  } };

export const contentOwner = '__capabilities/content-catalog';
export const learningOwner = '__capabilities/learning';
export const agendaOwner = '__app_modules/household/agenda';

export async function contentAgendaFixture({ reviewBaseline = false } = {}) {
  const catalog = new ActionCatalog();
  const member = { householdId: 'home', personId: 'p', storageKey: 'p', accountId: 'a', roles: ['admin'], ageClass: 'adult', active: true };
  const grants = ['admin.content.read', 'admin.content.write', 'content.read', 'content.write', 'participant-launches.write', 'participant-launches.read', 'learning.read', ...mediaActions].map(action => ({
    id: action, action, scope: 'household', effect: 'allow', grantee: { kind: 'account', id: 'a' },
  }));
  grants.push(...['learning.preparation.read', 'learning.preparation.write'].map(action => ({
    id: action, action, scope: 'self', effect: 'allow', grantee: { kind: 'account', id: 'a' },
  })));
  const session = { live: true };
  const runtime = { catalog, routes: { enabledFor: () => true, isCurrent: () => true },
    directory: { forAccount: () => member, storageOwner: () => member },
    sessionStore: { resolve: () => session.live },
    accessService: new AccessService({ audit: () => true, catalog, memberships: { forAccount: () => member, member: (_home, id) => member.personId === id ? member : null }, clock: () => 1,
      policies: { read: () => ({ householdId: 'home', revision: 1, grants }) } }) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agenda-contract-'));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  let learning, rooms, media;
  const playbackDenied = new Set();
  const agendasDir = id => path.join(dir, id, 'agendas');
  const clock = () => new Date('2026-11-16T20:00:00Z');
  const series = new YamlSeriesRepository({ agendasDir });
  const planning = new AgendaPlanningService({ series, clock, householdTimezone: 'UTC', logger: {} });
  const occurrences = new YamlOccurrenceRepository({ agendasDir });
  const journal = new YamlJournal({ agendasDir, householdId: 'home', clock, logger: {} });
  const serialization = new SeriesSerialization();
  const apply = new ApplyCommands({ series, occurrences, journal, clock, serialization, logger: {} });
  const program = new AgendaProgramService({
    store: { readProgram() {} }, heldState: { read() {} }, clock, logger: {},
    lists: { openTable() {}, source: async ids => planning.readSeries(ids),
      sequenceSource: { sequence: async () => ({ ids: ['plex:123'] }) } },
  });
  const seriesCommands = { apply, undo: new Undo({ series, occurrences, journal, serialization, applyCommands: apply }),
    knowsOp: async opId => (await journal.find(opId)).length > 0 };
  const lists = {};
  const sample = {
    title: 'Family', metadata: { namespace: 'family', versions: { nt: ['nirv'] } },
    sections: [{ items: [{ uid: 'first', title: 'Matthew 1', wait_until: '2026-12-28', skip_after: '2027-01-03',
      play: { contentId: 'scriptures:23146' } }] }],
  };
  const documents = new Map([['family', { yaml: YAML.stringify(sample), revision: 'r1' }]]);
  const listManagementService = new ListManagementService({ listStore: {
    listByType: () => [{ name: 'family', metadata: sample.metadata }],
    readWatchlist: name => documents.get(name) ?? { yaml: 'items: []', revision: 'r1' },
    parseWatchlist: yaml => YAML.parse(yaml),
    saveWatchlist(name, home, { yaml }) {
      const saved = { yaml, revision: 'r2' };
      documents.set(name, saved);
      return saved;
    },
    createList(type, name, home) {
      const key = [home, type, name].join('/');
      if (lists[key]) return false;
      lists[key] = { sections: [{ items: [] }] };
      return true;
    },
    getList: (type, name, home) => type === 'watchlists' && name === 'family' ? structuredClone(sample) : structuredClone(lists[[home, type, name].join('/')] ?? null),
    saveList: (type, name, home, value) => { lists[[home, type, name].join('/')] = structuredClone(value); },
  }, readalongAdapter: {
    availableScriptureVersions: () => ({ nt: ['nirv'] }),
    scriptureVolume: () => 'nt',
    resolveVersionContext: () => ({ selectedVersion: 'nirv', contentIdOverride: 'scriptures:23146',
      editions: [{ version: 'nirv', storageKey: 'readalong:scripture/nt/nirv/23146', readable: true }] }),
  }, logger: {} });
  const progress = {};
  const updateContentProgress = new UpdateContentProgress({
    contentCatalog: { resolveSource: (source, localId) => source === 'plex' ? { localId } : null,
      progressNamespace: () => 'fixture' },
    mediaProgressMemory: { findProgress: id => progress[id] ?? null,
      saveProgress: state => { progress[state.contentId] = state.toJSON(); } },
    nowTimestamp: () => '2026-11-16T20:00:00Z',
  });
  const composePresentationUseCase = new ComposePresentationUseCase({
    contentSourceRegistry: { getAdapter: source => source === 'plex' ? {
      getItem: async id => ({ id: 'plex:' + id, title: 'Fixture film', mediaType: 'video', mediaUrl: '/fixture.mp4', duration: 60 }),
    } : null }, logger: {},
  });
  const target = { kind: 'app', appId: 'sample', participantConsumer: { id: 'sample', version: 1 } };
  const ready = snapshot => ({
    schema: 'participant-launch-result/v1', kind: 'ready', launch_id: snapshot.launch_id,
    consumer: snapshot.consumer, snapshot_hash: snapshot.snapshot_hash, participant_context: snapshot.participant_context,
    output: { schema: 'sample/v1', data: ['fixture', 1] }, runtime_ref: { provider: 'sample', id: 'runtime-1' },
  });
  const consumer = {
    id: 'sample', version: 1, targets: [{ action: 'open', kind: 'app', appId: 'sample' }, { action: 'play', kind: 'content', source: 'plex', capability: 'playable' }],
    describe: () => ({ participantRequirement: 'optional', minParticipants: 0, maxParticipants: 5, selectorSupport: ['all'] }),
    prepareSetup: async () => ({ schema: 'participant-prepared-setup/v1', consumer: target.participantConsumer,
      setup: { schema: 'sample/v1', data: [] }, preview: { schema: 'sample-preview/v1', data: 'fixture' }, artifacts: [], confirmation: 'none' }),
    begin: async ({ snapshot }) => ready(snapshot), resume: async ({ snapshot }) => ready(snapshot),
    findResumable: async ({ receipts }) => receipts.map(r => ({ launch_id: r.launch_id, runtime_ref: r.runtime_ref, label: 'Sample launch' })),
  };
  const registry = new ParticipantConsumerRegistry();
  registry.register({ consumer });
  const launchRepository = new MemoryLaunchRepository();
  let launchTime = clock().getTime();
  const resolveContent = createContentTargetResolver({
    contentIdResolver: { resolve: id => id === 'plex:123' ? { source: 'plex', localId: '123' } : null },
    contentCatalog: { getItem: async () => ({ id: 'plex:123' }), capabilities: () => ['playable'],
      participantActionDescriptor: async () => ({ participantConsumer: target.participantConsumer }) },
    authorize: async () => true,
  });
  const launchService = new ParticipantLaunchService({ registry, repository: launchRepository, clock: () => new Date(launchTime++), logger: {},
    resolveDirectTarget: createParticipantTargetResolver({ apps: { sample: () => target }, resolveContent }),
    providers: [{ id: 'agenda', authorizeAccess: async () => ({ scope_key: 'fixture' }),
      resolve: async () => ({ scope: { provider: 'agenda', id: 'fixture', revision: 1 },
        roster: [{ key: 'a', participant_id: 'anon:p:a', identity: { kind: 'anonymous', scope_id: 'p', slot_id: 'a' }, display: { name: 'Fixture guest', avatar: null } }],
        selector: { schema: 'participant-selector/v1', mode: 'all' }, target, action: 'open',
        consumer: target.participantConsumer, settings: {} }) }],
  });
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }), assemble() {
      const app = express().set('trust proxy', 'loopback');
      app.use(express.json(), (req, _res, next) => {
        req.householdId = 'home';
        if (req.get('Authorization') === 'Bearer verified') {
          req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: 'a' },
            membership: member, session: { id: 's' }, evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
          req.user = { sub: member.personId, hid: 'home', roles: member.roles };
          req.roles = member.roles.includes('admin') ? ['sysadmin'] : [];
        }
        next();
      });
      learning = installLearning({
        householdId: 'home', dataService: { content: { resolveDir: () => path.join(dir, 'learning') } },
        peopleDirectory: { list: () => ['p', 'other'].map(id => ({ active: true, person: { id, kind: 'user' }, display: { name: id } })) },
        contentRegistry: { get: () => null },
        encyclopedia: { getArticle: async title => ({ title, text: 'Germination', canStore: true }) },
      });
      rooms = installRooms({ learning, householdId: 'home', actorFor: req => req.get('x-phone') !== undefined ? { token: req.get('x-phone') }
          : { id: req.user?.sub, host: req.user?.roles.includes('admin') } });
      const layouts = new Map();
      const mounts = {
        'admin/content': createAdminContentRouter({ householdContext: { resolve: () => 'home' }, listManagementService }),
        'content/study': createStudyRouter({ lists: listManagementService, householdId: 'home',
          contentCatalog: {}, timeZone: 'UTC', dataService: { user: {
            readStrictEntry: path => ({ found: layouts.has(path), value: layouts.get(path) }),
            writeAtomic: (path, value) => Boolean(layouts.set(path, value)),
          } }, memory: {
          updateStudyProgress(id, namespace, update) {
            const key = namespace + '/' + id;
            const next = update(progress[key] ?? null);
            if (next === undefined) return false;
            progress[key] = next;
            return true;
          },
        } }),
        'admin/content/agendas': createAdminAgendasRouter({ householdId: 'home', planning, program, seriesCommands, logger: {} }),
        'admin/content/lessons': learning.router,
        'learning/preparation': learning.preparation,
        'learning/images': learning.images,
        'participant-launches/rooms': rooms.router,
        'admin/content/segments': createAdminContentSegmentsRouter({ writer: {} }),
        catalog: createCatalogRouter({ generateCatalog() {}, contentExpression: { fromQuery() {} } }),
        content: createContentRouter({ contentDiscovery: { getPageManifest: pageManifestFixture }, updateContentProgress, composePresentationUseCase }),
        display: createDisplayRouter({}),
        info: createInfoRouter({}),
        library: createLibraryRouter({ libraryService: {} }),
        list: createListRouter({}),
        'local-content': createLocalContentRouter({ localContentService: {} }),
        siblings: createSiblingsRouter({}),
        stream: createNeutralStreamRouter({ mintPlaybackStream: { execute() {} }, releaseStreamSession: {} }),
        text: createTextRouter({ textService: { item() {}, anchor() {} } }),
        'participant-launches': createParticipantLaunchesRouter({ householdId: 'home', service: launchService, logger: {} }),
      };
      const stationAccess = roomAccess({ sharedScreen: sharedScreenPolicy,
        registry: { verifyStation: credential => credential === 'station-fixture' ? {
          kind: 'device', id: 'den', householdId: 'home', credentialId: 'station', version: 1,
          grants: [{ action: 'room.view', scope: 'resource', resource: { type: 'app', id: 'media' } }],
        } : null },
        stationOrigin: 'https://station.example', scopedAuth: runtime, installationHousehold: 'home',
      });
      app.use('/api/v1', (req, res, next) => stationAccess(req, res, next));
      // Model the playback policy port used by the real shared queue handler.
      // The independent inherited dispatcher still checks the authenticated account grant.
      app.use('/api/v1/media', (req, _res, next) => {
        req.authorizePlayback = async (id, operation) => ({
          ok: !!req.authIdentity && !playbackDenied.has(id) && !playbackDenied.has(operation), ownerId: 'home',
        });
        next();
      });
      media = mountMediaFixture(app, { dir, listManagementService });
      for (const [mount, router] of Object.entries(mounts)) app.use('/api/v1/' + mount, router);
      app.use('/api/v1/admin/content', errorHandlerMiddleware({ shape: 'string' }));
      return app;
    } });
  const observations = inventory({ mounted: capture.mounted, registrations: catalog.inventory() });
  expect(observations.issues).toEqual([]);
  const rows = observations.rows.filter(row => row.observed && [contentOwner, agendaOwner, learningOwner, mediaOwner].includes(row.sourceOwner));
  expect(rows.filter(row => row.sourceOwner === contentOwner)).toHaveLength(136);
  expect(rows.filter(row => row.sourceOwner === agendaOwner)).toHaveLength(19);
  expect(rows.filter(row => row.sourceOwner === learningOwner)).toHaveLength(41);
  expect(rows.filter(row => row.sourceOwner === mediaOwner)).toHaveLength(152);
  expect(rows.every(row => row.mountedBinding)).toBe(true);
  const compiled = compileContracts({ catalog, manifests: loadContractManifests([contentOwner, agendaOwner, learningOwner, mediaOwner]), rows });
  expect(compiled.issues).toEqual([]);
  const selector = ({ surfaceId, channel, operation, variant }) => JSON.stringify([surfaceId, channel, operation, variant]);
  expect(compiled.operations.map(selector).sort()).toEqual(rows.map(selector).sort());
  if (!reviewBaseline) expect(validateApiDocument(compiled.openApi)).toEqual([]);
  expect(checkSurfaceCoverage({ catalog, mounted: capture.mounted }).ok).toBe(true);
  if (reviewBaseline) {
    const snapshot = inventory({ mounted: capture.mounted, registrations: catalog.inventory() });
    const old = structuredClone(compiled.permissions);
    delete old.find(p => p.id === 'admin.content.read').sharedWith;
    const review = checkApiContracts({ inventory: { ...snapshot, bindings: catalog.inventory().contracts,
      registeredSurfaces: catalog.inventory().surfaces }, compiled, mode: 'ci', baseline: { permissions: old } });
    expect(review.permissionDeltas).toContainEqual(expect.objectContaining({ id: 'admin.content.read', reviewRequired: true }));
    expect(review.reviewRequired).toBe(true);
    expect(review.issues.filter(issue => !['missing-declaration', 'uncaptured-declaration'].includes(issue.code))).toEqual([
      expect.objectContaining({ code: 'unreviewed-permission-change', action: 'admin.content.read' }),
    ]);
  }
  const validate = (method, route, body, response) => {
    const op = compiled.openApi.paths['/api/v1/' + route][method];
    if (body) expect.soft(validateApiPayload(op.requestBody.content['application/json'].schema, body, compiled.openApi)).toEqual([]);
    expect.soft(validateApiPayload(op.responses[response.status].content['application/json'].schema, response.body, compiled.openApi)).toEqual([]);
  };
  return { media, grants, playbackDenied, catalog, rows, learning, rooms, app: capture.result, lists, planning, progress, member, session, compiled, validate };
}
