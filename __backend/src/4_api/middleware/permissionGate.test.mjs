import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { permissionGate, resolveRouteApp, isDeviceRoute } from './permissionGate.mjs';

const roles = { parent: { apps: ['fitness'] }, sysadmin: { apps: ['*'] } };
const appRoutes = { admin: ['admin/*'], fitness: ['fitness/*'] };

function build(userRoles) {
  const app = express();
  app.use((req, res, next) => { req.roles = userRoles; req.user = { id: 'u' }; next(); });
  app.use('/api/v1', permissionGate({ roles, appRoutes }));
  const admin = express.Router();
  admin.get('/secret', (req, res) => res.json({ ok: true }));
  app.use('/api/v1/admin', admin);
  app.get('/api/v1/fitness/x', (req, res) => res.json({ ok: true }));
  return app;
}

describe('permissionGate: the route a path reaches is the route it is checked as', () => {
  it('resolves the app in any spelling Express routes the same way', () => {
    for (const path of ['/admin/x', '/ADMIN/x', '/Admin/', '//admin/x', '/%61dmin/x', '/admin./x']) {
      expect(resolveRouteApp(path, appRoutes), path).toBe('admin');
    }
    expect(resolveRouteApp('/administrator', appRoutes)).toBeNull();
  });

  it('matches a pattern written in any case', () => {
    expect(resolveRouteApp('/fitness/x', { fitness: ['Fitness/*'] })).toBe('fitness');
  });

  it('refuses a parent who changes the case to reach the admin router', async () => {
    for (const path of ['/api/v1/admin/secret', '/api/v1/ADMIN/secret', '/API/V1/Admin/secret']) {
      const res = await request(build(['parent'])).get(path);
      expect(res.status, path).toBe(403);
    }
    expect((await request(build(['parent'])).get('/api/v1/fitness/x')).status).toBe(200);
    expect((await request(build(['sysadmin'])).get('/api/v1/ADMIN/secret')).status).toBe(200);
  });
});

describe('permissionGate: device-credential routes reach the router that checks them', () => {
  const deviceRoutes = ['POST location/points', 'GET location/places', 'GET location/*/timeline'];
  const gateRoles = { kiosk: { apps: ['location'] }, sysadmin: { apps: ['*'] } };
  const gateRoutes = { location: ['location/*'] };

  /** A phone off the house network: no household role, no sign-in. */
  function offNetwork({ withRoutes = true } = {}) {
    const app = express();
    app.use((req, res, next) => { req.roles = []; next(); });
    app.use('/api/v1', permissionGate({ roles: gateRoles, appRoutes: gateRoutes, deviceRoutes: withRoutes ? deviceRoutes : [] }));
    // Stands in for the location router's own device check.
    app.use('/api/v1/location', (req, res) => res.status(req.get('authorization') === 'Bearer right' ? 200 : 401)
      .json({ reachedRouter: true }));
    return app;
  }

  it('matches method and path canonically, a * standing for one segment', () => {
    expect(isDeviceRoute('POST', '/location/points', deviceRoutes)).toBe(true);
    expect(isDeviceRoute('post', '/LOCATION/points/', deviceRoutes)).toBe(true);
    expect(isDeviceRoute('GET', '/location/points', deviceRoutes)).toBe(false);
    expect(isDeviceRoute('GET', '/location/kim/timeline', deviceRoutes)).toBe(true);
    expect(isDeviceRoute('GET', '/location/timeline', deviceRoutes)).toBe(false);
    expect(isDeviceRoute('POST', '/location/places', deviceRoutes)).toBe(false);
    expect(isDeviceRoute('POST', '/location/points/x', deviceRoutes)).toBe(false);
  });

  it('passes a phone that names itself and sends a bearer token to the router, whose check decides', async () => {
    const ok = await request(offNetwork()).post('/api/v1/location/points?user=kim')
      .set('X-Dayside-Device', 'fleet:phone').set('Authorization', 'Bearer right').send({});
    expect(ok.status).toBe(200);
    expect(ok.body.reachedRouter).toBe(true);
    const wrong = await request(offNetwork()).post('/api/v1/location/points?user=kim')
      .set('X-Dayside-Device', 'fleet:phone').set('Authorization', 'Bearer wrong').send({});
    expect(wrong.status).toBe(401);
    expect(wrong.body.reachedRouter).toBe(true);
    const places = await request(offNetwork()).get('/api/v1/location/places?user=kim')
      .set('X-Dayside-Device', 'fleet:phone').set('Authorization', 'Bearer right');
    expect(places.status).toBe(200);
  });

  it('applies the gate as before without both headers, on any other route, and with no device routes', async () => {
    const noToken = await request(offNetwork()).post('/api/v1/location/points').set('X-Dayside-Device', 'fleet:phone').send({});
    expect(noToken.status).toBe(401);
    expect(noToken.body.reachedRouter).toBeUndefined();
    const noDevice = await request(offNetwork()).post('/api/v1/location/points').set('Authorization', 'Bearer right').send({});
    expect(noDevice.status).toBe(401);
    const browserDevice = await request(offNetwork()).post('/api/v1/location/points')
      .set('X-Dayside-Device', 'browser:abc').set('Authorization', 'Bearer right').send({});
    expect(browserDevice.status).toBe(401);
    const edit = await request(offNetwork()).post('/api/v1/location/places')
      .set('X-Dayside-Device', 'fleet:phone').set('Authorization', 'Bearer right').send({});
    expect(edit.status).toBe(401);
    expect(edit.body.reachedRouter).toBeUndefined();
    const unlisted = await request(offNetwork({ withRoutes: false })).post('/api/v1/location/points')
      .set('X-Dayside-Device', 'fleet:phone').set('Authorization', 'Bearer right').send({});
    expect(unlisted.status).toBe(401);
  });
});

describe('permissionGate: the Home Assistant bridge mount', () => {
  async function bridgeApp(userRoles, user = null) {
    const { createDefaultAuthenticationConfiguration, withHomeAssistantBridgeAuthenticationConfiguration } = await import('#apps/auth/defaultAuthenticationConfiguration.mjs');
    const config = withHomeAssistantBridgeAuthenticationConfiguration(createDefaultAuthenticationConfiguration('s'));
    const app = express();
    app.use((req, res, next) => { req.roles = userRoles; req.user = user; next(); });
    app.use('/api/v1', permissionGate({ roles: config.roles, appRoutes: config.app_routes, deviceRoutes: config.device_routes ?? [] }));
    app.use('/api/v1/home-assistant', (req, res) => res.json({ reached: req.path }));
    return app;
  }

  it('refuses the admin sub-tree, in any spelling, to a caller without the admin role', async () => {
    const app = await bridgeApp(['kiosk']);
    for (const path of ['/api/v1/home-assistant/admin/exposure', '/api/v1/home-assistant/ADMIN/exposure', '/api/v1/home-assistant/admin', '/api/v1/Home-Assistant/Admin/pairings']) {
      expect((await request(app).get(path)).status, path).toBe(401);
    }
    const member = await bridgeApp(['member'], { id: 'user_4' });
    expect((await request(member).get('/api/v1/home-assistant/admin/exposure')).status).toBe(403);
  });

  it('lets an admin reach the admin sub-tree', async () => {
    const app = await bridgeApp(['admin'], { id: 'user_4' });
    const res = await request(app).get('/api/v1/home-assistant/admin/exposure');
    expect(res.status).toBe(200);
  });

  it('passes the token routes, unmapped, to the router that checks the bearer', async () => {
    const app = await bridgeApp([]);
    for (const path of ['/api/v1/home-assistant/manifest', '/api/v1/home-assistant/state', '/api/v1/home-assistant/stream']) {
      const res = await request(app).get(path).set('Authorization', 'Bearer ha-token');
      expect(res.status, path).toBe(200);
    }
    expect((await request(app).post('/api/v1/home-assistant/pair')).status).toBe(200);
    expect((await request(app).post('/api/v1/home-assistant/triggers/trigger__livingroom__nfc__04a1')).status).toBe(200);
  });
});
