import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminRouteAuthorities } from '#composition/access/accessModelSources.mjs';
import { createAdminRouter } from '#api/v1/routers/admin/index.mjs';
import { createStarterPackAdminRouter } from '../../../../__capabilities/starter-library/server/api/packAdmin.mjs';
import { createRecordingStation } from '../../../../__app_modules/wellness/recording/server/composition-station.mjs';
import { simulatedStudio } from '../../../_lib/recording/simulatedStudio.mjs';

const cleanups = [];
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close(); });
const logger = { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } };

function adminRouter(options) {
  return createAdminRouter({ ...options, logger, listManagementService: {}, yamlConfigFileService: {}, appsConfigService: {},
    schedulerAdminService: {}, integrationsQueryService: {}, householdAdminService: {}, adminImageService: {},
    adminArtService: { listWorks() {}, patchWork() {} } });
}

function access({ enabled = true } = {}) {
  const legacy = vi.fn(async req => ({ allowed: req.user?.sub === 'legacy-owner', status: req.user?.sub === 'legacy-owner' ? 200 : 403, code: 'forbidden' }));
  const scopedAuth = {
    routes: {
      enabledFor: () => enabled,
      isCurrent: () => true,
    },
    sessionStore: { resolve: () => ({ id: 'active' }) },
    accessService: { authorize: vi.fn(async identity => ({ effect: identity.actor.id === 'scoped-owner' ? 'allow' : 'deny' })) },
  };
  const authorities = adminRouteAuthorities({ scopedAuth, checkAuthority: legacy, householdId: 'home' });
  const app = express().use((req, _res, next) => {
    req.householdId = req.get('x-household') ?? 'home';
    req.user = { sub: req.get('x-user') ?? 'legacy-member', sid: 'session-a' };
    req.authIdentity = {
      actor: { kind: 'account', id: req.get('x-account') ?? 'scoped-owner' },
      session: { id: 'session-a' }, householdId: req.get('x-identity-household') ?? 'home',
    };
    next();
  });
  return { app, legacy, scopedAuth, authorities };
}

describe('Admin owner route authority composition', () => {
  it('allows the scoped owner through the real recording overview handler and refuses another scoped role', async () => {
    const studio = await simulatedStudio(cleanups);
    const { app, legacy, authorities } = access();
    const station = createRecordingStation({ config: studio.config, householdId: 'home', checkAuthority: authorities.signedInAdmin,
      reservedPorts: [3111, 3112], logger: { info() {}, warn() {}, error() {} } });
    cleanups.push(station.close);
    await station.start();
    app.use('/admin', adminRouter({ recordingRouter: station.operatorRouter }));
    const http = request(app);

    expect((await http.get('/admin/recording/overview')).status).toBe(200);
    expect((await http.get('/admin/recording/overview').set('x-account', 'scoped-member')).status).toBe(404);
    expect((await http.get('/admin/recording/overview').set('x-household', 'away')).status).toBe(404);
    expect(legacy).not.toHaveBeenCalled();
  });

  it('uses the legacy authority for starter-library Admin when scoped routes are disabled', async () => {
    const { app, legacy, authorities } = access({ enabled: false });
    const router = createStarterPackAdminRouter({
      checkAuthority: authorities.starterLibrary,
      packs: { packStatus: async id => ({ id, status: 'available' }) },
      packReview: null,
    });
    app.use('/admin', adminRouter({ starterLibraryRouter: router }));
    const http = request(app);

    expect((await http.get('/admin/starter-library/packs/fixture').set('x-user', 'legacy-owner')).status).toBe(200);
    expect((await http.get('/admin/starter-library/packs/fixture').set('x-user', 'legacy-member')).status).toBe(403);
    expect(legacy).toHaveBeenCalledTimes(2);
  });

  it('uses scoped admin.enter for starter-library Admin when scoped routes are enabled', async () => {
    const { app, legacy, scopedAuth, authorities } = access();
    const router = createStarterPackAdminRouter({
      checkAuthority: authorities.starterLibrary,
      packs: { packStatus: async id => ({ id, status: 'available' }) },
      packReview: null,
    });
    app.use('/admin', adminRouter({ starterLibraryRouter: router }));
    const http = request(app);

    expect((await http.get('/admin/starter-library/packs/fixture')).status).toBe(200);
    expect((await http.get('/admin/starter-library/packs/fixture').set('x-account', 'scoped-member')).status).toBe(403);
    expect(scopedAuth.accessService.authorize).toHaveBeenCalledWith(expect.objectContaining({ surface: 'browser' }), 'admin.enter',
      { type: 'app', id: 'admin', householdId: 'home' });
    expect(legacy).not.toHaveBeenCalled();
  });

  it('preserves the legacy fallback on recording overview when scoped routes are disabled', async () => {
    const studio = await simulatedStudio(cleanups);
    const { app, legacy, authorities } = access({ enabled: false });
    const station = createRecordingStation({ config: studio.config, householdId: 'home', checkAuthority: authorities.signedInAdmin,
      reservedPorts: [3111, 3112], logger: { info() {}, warn() {}, error() {} } });
    cleanups.push(station.close);
    await station.start();
    app.use('/admin', adminRouter({ recordingRouter: station.operatorRouter }));
    const http = request(app);

    expect((await http.get('/admin/recording/overview').set('x-user', 'legacy-owner')).status).toBe(200);
    expect((await http.get('/admin/recording/overview').set('x-user', 'legacy-member')).status).toBe(404);
    expect(legacy).toHaveBeenCalledTimes(2);
  });
});
