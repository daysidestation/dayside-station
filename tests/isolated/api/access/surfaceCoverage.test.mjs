import express from 'express';
import { createAuthorization } from '../../../../__capabilities/authorization/server/public.mjs';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createAccessGuard } from '#api/middleware/accessGuard.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { checkSurfaceCoverage } from '#composition/access/surfaceCatalog.mjs';

const mounted = [
  { channel: 'http', surfaceId: 'admin', operation: 'GET /api/v1/admin/config' },
  { channel: 'http', surfaceId: 'admin', operation: 'GET /admin/agenda-migration' },
  { channel: 'http', surfaceId: 'status', operation: 'GET /ping' },
];

function fixture(mode = 'enforce') {
  const catalog = new ActionCatalog([
    { id: 'admin.enter', scope: 'household', authority: 'admin', callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] },
    { id: 'status.ping', scope: 'system', callerKinds: ['anonymous'], surfaces: ['room'], proof: ['open'] },
  ]);
  catalog.registerProjection({ action: 'admin.enter', id: 'admin.canvas', audience: 'actor' });
  catalog.registerProjection({ action: 'status.ping', id: 'ping.public', audience: 'room' });
  for (const [index, operation] of mounted.entries()) {
    catalog.registerSurface({
      ...operation, action: index < 2 ? 'admin.enter' : 'status.ping',
      owner: index < 2 ? 'household.admin' : 'system.health', kind: 'data',
      projectionId: index < 2 ? 'admin.canvas' : 'ping.public',
    });
  }
  const members = {
    forAccount: (householdId, accountId) => ({
      accountId, personId: 'person-' + accountId, householdId, revision: 1, active: true,
      roles: accountId === 'adult' ? ['member'] : ['owner'], ageClass: accountId === 'teen' ? 'teen' : 'adult',
    }),
  };
  const accessService = new AccessService({ audit: () => 'fixture-receipt',
    catalog, memberships: members, clock: () => 10,
    policies: { read: householdId => ({ householdId, revision: 1, grants: [
      { action: 'admin.enter', scope: 'household', effect: 'allow', grantee: { kind: 'role', id: 'owner' } },
    ] }) },
  });
  const getContext = (req, descriptor) => {
    const id = req.fixtureAccount;
    return {
      householdId: 'a', surface: descriptor.id === 'status.ping' ? 'room' : 'browser',
      actor: id && descriptor.id !== 'status.ping' ? { id, kind: 'account' } : { id: 'open', kind: 'anonymous' },
      evidence: id ? [{ kind: 'session', expiresAt: 100 }] : [],
    };
  };
  const authorization = ports => createAuthorization({ catalog, accessService, ...ports });
  const guard = createAccessGuard({ catalog, accessService, authorization, resolveContext: getContext, modeFor: () => mode });
  const app = express();
  app.use((req, _res, next) => {
    req.fixtureAccount = req.get('X-Test-Account');
    req.roles = ['sysadmin']; // fixture for the old network-derived role, not an IAM identity
    next();
  });
  const admin = vi.fn((req, res) => res.json({ projection: req.accessData?.projectionId }));
  for (const [index, entry] of mounted.entries()) {
    const [verb, path] = entry.operation.split(' ', 2);
    const resource = req => index < 2
      ? { type: 'page', id: 'admin', householdId: req.query.tenant ?? 'a' }
      : { type: 'probe', id: 'ping', householdId: null };
    app[verb.toLowerCase()](path, guard.forSurface(entry, resource),
      index < 2 ? admin : (req, res) => res.json({ ok: true }));
  }
  return { catalog, app, admin };
}

describe('aliases agree and a newly mounted operation cannot become implicitly public', () => {
  it('reconciles exact registered operations and rejects an undeclared method', () => {
    const { catalog } = fixture();
    expect(checkSurfaceCoverage({ catalog, mounted })).toMatchObject({
      ok: true, unclassified: [], dataOperationsWithoutProjection: [], effectsWithoutTarget: [],
    });
    expect(checkSurfaceCoverage({
      catalog, mounted: [...mounted, { ...mounted[0], operation: 'POST /api/v1/admin/config' }],
    })).toMatchObject({ ok: false, unclassified: [{ channel: 'http', surfaceId: 'admin', operation: 'POST /api/v1/admin/config' }] });
  });

  it('refuses network-derived and ineligible Admin callers on both routes before a handler runs', async () => {
    const { app, admin } = fixture();
    const paths = ['/api/v1/admin/config', '/admin/agenda-migration'];
    for (const path of paths) {
      await request(app).get(path).expect(401);
      await request(app).get(path).set('X-Test-Account', 'adult').expect(403);
      await request(app).get(path).set('X-Test-Account', 'teen').expect(403);
      await request(app).get(path + '?tenant=b').set('X-Test-Account', 'owner').expect(404);
    }
    expect(admin).not.toHaveBeenCalled();
    await request(app).head(paths[1]).set('X-Test-Account', 'owner').expect(503);
    expect(admin).not.toHaveBeenCalled();
    await request(app).get(paths[1]).set('X-Test-Account', 'owner').expect(200, { projection: 'admin.canvas' });
    await request(app).get('/ping').expect(200, { ok: true });
  });

  it('preserves the existing handler in observation mode and closes unavailable surfaces', async () => {
    await request(fixture('observe').app).get('/admin/agenda-migration').expect(200);
    await request(fixture('closed').app).get('/admin/agenda-migration').set('X-Test-Account', 'owner').expect(503);
  });
});
