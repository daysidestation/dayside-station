import fs from 'node:fs';
import express from 'express';
import request from 'supertest';
import yaml from 'js-yaml';
import { beforeAll, describe, it, expect } from 'vitest';
import { networkTrustResolver } from '#api/middleware/networkTrustResolver.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { outsideDoor, OUTSIDE_DOOR_APPS } from '#api/middleware/outsideDoor.mjs';
import { expandContractManifest } from '#composition/access/contractManifest.mjs';
import { createHealthRouter } from '../../../../../__app_modules/wellness/health/server/api/routers/health.mjs';
import { createHealthDashboardRouter } from '../../../../../__app_modules/wellness/health/server/api/routers/health-dashboard.mjs';
import { createHealthMentionsRouter } from '../../../../../__app_modules/wellness/health/server/api/routers/health-mentions.mjs';

const text = path => fs.readFileSync(new URL('../../../../../' + path, import.meta.url), 'utf8');
const roles = { sysadmin: { apps: ['*'] }, admin: { apps: ['admin'] }, member: { apps: ['fitness'] }, kiosk: { apps: ['tv'] } };
const people = { alice: { sub: 'alice', roles: ['member'] }, boss: { sub: 'boss', roles: ['admin'] } };

// Every operation the module declares, and every route its routers really hold. A new one lands in one of the two.
const declared = expandContractManifest(yaml.load(text('__app_modules/wellness/health/api.contract.yml'))).declaration.operations
  .map(({ operation }) => operation).filter(operation => /^\S+ \/api\/v1\/health/.test(operation));
const present = new Proxy({}, { get: (_target, key) => (key === 'then' ? undefined : () => {}) });
const deps = new Proxy({ logger: undefined }, { get: (target, key) => (key in target ? target[key] : present), has: () => true });
const routesOf = (prefix, router) => router.stack.filter(layer => layer.route)
  .flatMap(({ route }) => [route.path].flat().flatMap(path => Object.keys(route.methods).map(method => `${method.toUpperCase()} /api/v1${prefix}${path === '/' ? '' : path}`)));
const mounted = [
  ...routesOf('/health', createHealthRouter(deps)),
  ...routesOf('/health-dashboard', createHealthDashboardRouter(deps)),
  ...routesOf('/health/mentions', createHealthMentionsRouter(deps)),
];
const shape = operation => operation.replace(/\{[^}]+\}|:[A-Za-z]+/g, '*');
const all = [...new Set([...declared, ...mounted].map(shape))].sort();

const ARRIVALS = {
  home: { peer: '192.168.1.40', headers: {} },
  homeByName: { peer: '172.18.0.51', headers: { 'x-forwarded-for': '192.168.1.40', 'x-real-ip': '192.168.1.40', 'x-forwarded-proto': 'https' } },
  outside: { peer: '172.18.0.51', headers: { 'x-forwarded-for': '192.168.1.40, 203.0.113.9, 162.158.10.20', 'x-real-ip': '162.158.10.20', 'x-forwarded-proto': 'https' } },
};

let handled;
let server;
beforeAll(() => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const { peer } = ARRIVALS[req.get('x-test-arrival')];
    Object.defineProperty(req, 'socket', { value: Object.create(req.socket, { remoteAddress: { value: peer } }) });
    next();
  });
  const chain = [
    networkTrustResolver({ householdRoles: { home: ['kiosk'] } }),
    (req, _res, next) => { req.user = people[req.get('x-test-user')]; next(); },
    outsideDoor({ apps: OUTSIDE_DOOR_APPS, roles }),
    permissionGate({ roles, appRoutes: { admin: ['admin/*'] } }),
  ];
  app.use('/api/v1', ...chain, (req, res) => { handled += 1; res.sendStatus(204); });
  server = app;
});

async function send(operation, { arrival = 'outside', user, person = 'alice', body } = {}) {
  handled = 0;
  const [method, path] = operation.split(' ');
  const url = path.replace(/\/health-dashboard\/\*/i, prefix => prefix.replace('*', person)).replaceAll('*', '2026-01-01');
  let call = request(server)[method.toLowerCase()](url).set({ ...ARRIVALS[arrival].headers, 'x-test-arrival': arrival });
  if (user) call = call.set('x-test-user', user);
  const { status } = await (body ? call.send(body) : call);
  return { status, handled };
}

describe('the door before health', () => {
  it('knows every health operation', () => {
    expect(declared.length).toBeGreaterThan(140);
    expect(mounted.length).toBeGreaterThan(90);
    const undeclared = mounted.map(shape).filter(operation => !declared.map(shape).includes(operation));
    expect(undeclared).toEqual([]);
  });

  it('has every mounted health router behind it', () => {
    const map = text('__backend/src/4_api/v1/routers/api.mjs');
    const prefixes = [...map.matchAll(/^\s+'(\/health[^']*)':/gm)].map(match => match[1]);
    expect(prefixes.length).toBeGreaterThanOrEqual(3);
    for (const prefix of prefixes) {
      expect(OUTSIDE_DOOR_APPS.some(({ path }) => prefix === path || prefix.startsWith(path + '/')), prefix).toBe(true);
    }
  });

  it('is installed after the sign-in is read and before the gate and the routers', () => {
    const app = text('__backend/src/app.mjs');
    const order = ['markHttpMiddleware(resolveToken)', 'markHttpMiddleware(outsideDoor(', 'markHttpMiddleware(permissionGate(', "app.use('/api/v1', apiRouter)"]
      .map(part => app.indexOf(part));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it.each(all)('%s', async operation => {
    expect(await send(operation)).toEqual({ status: 401, handled: 0 });
    expect(await send(operation, { user: 'alice' })).toEqual({ status: 204, handled: 1 });
    expect(await send(operation, { arrival: 'home' })).toEqual({ status: 204, handled: 1 });
    expect(await send(operation, { arrival: 'homeByName' })).toEqual({ status: 204, handled: 1 });
  });

  it.each(['GET /API/v1/HEALTH/day', 'GET /api/v1/health/day/', 'GET /api/v1/health', 'POST /api/v1/Health/new-route',
    'GET /api/v1//health//day', 'GET /api/v1/%68ealth/day', 'OPTIONS /api/v1/health/day'])('is closed in another spelling: %s', async operation => {
    expect(await send(operation)).toEqual({ status: 401, handled: 0 });
  });

  it.each(['outside', 'home'])('keeps a signed-in person to their own data (%s)', async arrival => {
    const refused = { status: 403, handled: 0 };
    const options = { arrival, user: 'alice' };
    for (const query of ['user=bob', 'username=bob', 'userId=bob', 'personId=bob', 'user=alice&user=bob', 'user=']) {
      expect(await send('GET /api/v1/health/mentions/all?' + query, options), query).toEqual(refused);
    }
    expect(await send('POST /api/v1/health/coaching/*', { ...options, body: { username: 'bob' } })).toEqual(refused);
    for (const person of ['bob', 'alice%2F..%2Fbob', 'ALICE', '%zz']) {
      for (const method of ['GET', 'HEAD', 'DELETE']) {
        expect(await send(method + ' /api/v1/health-dashboard/*/*', { ...options, person }), person).toEqual(refused);
      }
    }
    expect(await send('GET /API/v1/HEALTH-DASHBOARD/*', { ...options, person: 'bob' })).toEqual(refused);
    expect(await send('GET /api/v1/health/mentions/all?user=alice', options)).toEqual({ status: 204, handled: 1 });
  });

  it('lets an administrator name another person', async () => {
    expect(await send('GET /api/v1/health-dashboard/*', { user: 'boss', person: 'bob' })).toEqual({ status: 204, handled: 1 });
    expect(await send('GET /api/v1/health/mentions/all?user=bob', { user: 'boss' })).toEqual({ status: 204, handled: 1 });
  });

  it('leaves every other app as it was', async () => {
    for (const path of ['/healthy', '/nutribot/webhook', '/fitness/sessions']) {
      expect(await send('POST /api/v1' + path)).toEqual({ status: 204, handled: 1 });
    }
  });
});

describe('coaching without a name', () => {
  it('is the signed-in person\'s, not the head of household\'s', async () => {
    const asked = [];
    const healthOperations = { coachingUsername: name => name || 'head', coachingSchemaAvailable: true, dailyCoachingAvailable: true,
      readCoachingDimensions: async name => { asked.push(name); return []; }, saveDailyCoaching: async name => { asked.push(name); } };
    const app = express();
    app.use((req, _res, next) => { req.user = people[req.get('x-test-user')]; next(); }, createHealthRouter({ healthOperations, logger: {} }));
    await request(app).get('/coaching/schema').set('x-test-user', 'alice').expect(200);
    await request(app).post('/coaching/2026-01-01').set('x-test-user', 'alice').send({}).expect(200);
    await request(app).get('/coaching/schema').expect(200);
    expect(asked).toEqual(['alice', 'alice', 'head']);
  });
});
