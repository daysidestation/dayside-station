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
import { AgendaPlanningService } from '../../../__app_modules/household/agenda/server/application/AgendaPlanningService.mjs';
import { YamlSeriesRepository } from '../../../__app_modules/household/agenda/server/adapters/yaml/YamlSeriesRepository.mjs';
import { createAdminContentRouter } from '../../../__capabilities/content-catalog/server/api/admin/content.mjs';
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
import { UpdateContentProgress } from '../../../__capabilities/playback/server/application/usecases/UpdateContentProgress.mjs';
import { inventory } from '../../../scripts/access/api-inventory.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { validateApiDocument } from '#composition/access/openApiValidation.mjs';
import { checkSurfaceCoverage } from '#composition/access/surfaceCatalog.mjs';
import { checkApiContracts } from '../../../scripts/access/check-api-contracts.mjs';

export const contentOwner = '__capabilities/content-catalog';
export const agendaOwner = '__app_modules/household/agenda';

export async function contentAgendaFixture({ reviewBaseline = false } = {}) {
  const catalog = new ActionCatalog();
  const member = { householdId: 'home', personId: 'p', accountId: 'a', roles: ['admin'], ageClass: 'adult', active: true };
  const grants = ['admin.content.read', 'admin.content.write', 'content.read', 'content.write'].map(action => ({
    id: action, action, scope: 'household', effect: 'allow', grantee: { kind: 'account', id: 'a' },
  }));
  const session = { live: true };
  const runtime = { catalog, routes: { enabledFor: () => true, isCurrent: () => true },
    sessionStore: { resolve: () => session.live },
    accessService: new AccessService({ audit: () => true, catalog, memberships: { forAccount: () => member }, clock: () => 1,
      policies: { read: () => ({ householdId: 'home', revision: 1, grants }) } }) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agenda-contract-'));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  const series = new YamlSeriesRepository({ agendasDir: id => path.join(dir, id, 'agendas') });
  const planning = new AgendaPlanningService({ series, clock: () => new Date('2026-11-16T20:00:00Z'), householdTimezone: 'UTC', logger: {} });
  const lists = {};
  const listManagementService = new ListManagementService({ listStore: {
    createList(type, name, home) {
      const key = [home, type, name].join('/');
      if (lists[key]) return false;
      lists[key] = { sections: [{ items: [] }] };
      return true;
    },
    getList: (type, name, home) => structuredClone(lists[[home, type, name].join('/')] ?? null),
    saveList: (type, name, home, value) => { lists[[home, type, name].join('/')] = structuredClone(value); },
  }, logger: {} });
  const progress = {};
  const updateContentProgress = new UpdateContentProgress({
    contentCatalog: { resolveSource: (source, localId) => source === 'plex' ? { localId } : null,
      progressNamespace: () => 'fixture' },
    mediaProgressMemory: { findProgress: id => progress[id] ?? null,
      saveProgress: state => { progress[state.contentId] = state.toJSON(); } },
    nowTimestamp: () => '2026-11-16T20:00:00Z',
  });
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }), assemble() {
      const app = express();
      app.use(express.json(), (req, _res, next) => {
        req.householdId = 'home';
        if (req.get('Authorization') === 'Bearer verified') {
          req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: 'a' },
            session: { id: 's' }, evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
          req.user = { sub: 'a', hid: 'home', roles: ['sysadmin'] };
        }
        next();
      });
      const mounts = {
        'admin/content': createAdminContentRouter({ householdContext: { resolve: () => 'home' }, listManagementService }),
        'admin/content/agendas': createAdminAgendasRouter({ householdId: 'home', planning, logger: {} }),
        'admin/content/segments': createAdminContentSegmentsRouter({ writer: {} }),
        catalog: createCatalogRouter({ generateCatalog() {}, contentExpression: { fromQuery() {} } }),
        content: createContentRouter({ contentDiscovery: {}, updateContentProgress }),
        display: createDisplayRouter({}),
        info: createInfoRouter({}),
        library: createLibraryRouter({ libraryService: {} }),
        list: createListRouter({}),
        'local-content': createLocalContentRouter({ localContentService: {} }),
        siblings: createSiblingsRouter({}),
        stream: createNeutralStreamRouter({ mintPlaybackStream: { execute() {} }, releaseStreamSession: {} }),
        text: createTextRouter({ textService: { item() {}, anchor() {} } }),
        'participant-launches': createParticipantLaunchesRouter({ householdId: 'home' }),
      };
      for (const [mount, router] of Object.entries(mounts)) app.use('/api/v1/' + mount, router);
      return app;
    } });
  const observations = inventory({ mounted: capture.mounted, registrations: catalog.inventory() });
  expect(observations.issues).toEqual([]);
  const rows = observations.rows.filter(row => row.observed && [contentOwner, agendaOwner].includes(row.sourceOwner));
  expect(rows.filter(row => row.sourceOwner === contentOwner)).toHaveLength(118);
  expect(rows.filter(row => row.sourceOwner === agendaOwner)).toHaveLength(19);
  expect(rows.every(row => row.mountedBinding)).toBe(true);
  const compiled = compileContracts({ catalog, manifests: loadContractManifests([contentOwner, agendaOwner]), rows });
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
    expect(review.issues.filter(issue => issue.code !== 'missing-declaration')).toEqual([
      expect.objectContaining({ code: 'unreviewed-permission-change', action: 'admin.content.read' }),
    ]);
  }
  const validate = (method, route, body, response) => {
    const op = compiled.openApi.paths['/api/v1/' + route][method];
    if (body) expect(validateApiPayload(op.requestBody.content['application/json'].schema, body, compiled.openApi)).toEqual([]);
    expect(validateApiPayload(op.responses[response.status].content['application/json'].schema, response.body, compiled.openApi)).toEqual([]);
  };
  return { app: capture.result, lists, planning, progress, member, session, compiled, validate };
}
