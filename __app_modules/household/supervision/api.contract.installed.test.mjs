// A configured supervision workflow. A parent's signed-in actions need a
// permission. Every other route checks its own screen cookie, token or password.
import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createSupervisionRouter } from './server/api/supervision.mjs';

const base = '/api/v1/supervision';
const refuse = status => () => { throw Object.assign(new Error('refused'), { status, code: 'REFUSED' }); };

async function installed(options = {}) {
  const service = { stop: vi.fn(async () => ({ epoch: 2 })), release: vi.fn(async () => ({ epoch: 3 })), status: vi.fn(async () => ({ epoch: 1 })) };
  const workflow = Object.fromEntries(['requestPermission', 'getRequest', 'cancelRequest', 'endSession', 'decideAuthenticated', 'consumeGrant',
    'decideCallback'].map(name => [name, vi.fn(async () => ({}))]));
  const getDiagnostics = vi.fn(async () => ({})), getHealth = vi.fn(async () => ({}));
  const adult = { id: 'member', authenticatedBy: 'session', roles: ['guardian'] };
  const fixture = await routerFixture({ owner: '__app_modules/household/supervision', partial: true, count: 29, owned: () => true,
    mount: app => app.use(base, createSupervisionRouter({ service, workflow, getDiagnostics, getHealth, scopeId: 'child-public', makeId: () => 'id',
      authenticateParent: async () => adult, authenticateKiosk: refuse(401), verifyParentCredentials: refuse(401),
      renewNativeLease: refuse(401), callbackAuthority: { authenticate: refuse(401) }, ...options })) });
  const routes = fixture.compiled.operations.map(({ operation, action, access }) => {
    const [method, path] = operation.split(' ');
    return { method: method.toLowerCase(), path: path.replace(/:\w+/g, 'sample'), operation, action, access };
  });
  const touched = () => [...Object.values(service), ...Object.values(workflow), getDiagnostics, getHealth].filter(spy => spy.mock.calls.length);
  return { ...fixture, service, workflow, getDiagnostics, touched, routes };
}
const parent = ({ action }) => action?.startsWith('supervision.parent.');
const call = (as, { method, path }) => as[method](path).send(['get', 'head'].includes(method) ? undefined : { action: 'stop' });

it('asks a signed-in parent for the permission before stop, release, a decision or diagnostics', async () => {
  const { as, routes, grant, state, touched, service, workflow, getDiagnostics } = await installed();
  const mine = routes.filter(parent);
  expect(mine.map(({ operation }) => operation).sort()).toEqual([`GET ${base}/diagnostics`, `HEAD ${base}/diagnostics`, `GET ${base}/health`,
    `HEAD ${base}/health`, `POST ${base}/release`, `POST ${base}/requests/:id/decision`, `POST ${base}/stop`].sort());
  for (const route of mine) {
    expect((await call(as(null), route)).status, route.operation).toBe(401);
    expect((await call(as('member'), route)).status, route.operation).toBe(403);
  }
  expect(touched()).toEqual([]);
  grant('supervision.parent.read');
  expect((await as('member').get(`${base}/diagnostics`)).status).toBe(200);
  expect((await as('member').post(`${base}/stop`)).status).toBe(403);
  grant('supervision.parent.write');
  for (const route of mine) expect((await call(as('member'), route)).status, route.operation).toBe(200);
  expect([service.stop, service.release, workflow.decideAuthenticated].map(spy => spy.mock.calls.length)).toEqual([1, 1, 1]);
  state.current = false;
  const before = getDiagnostics.mock.calls.length;
  for (const route of mine) expect((await call(as('member'), route)).status, route.operation).toBe(403);
  expect(getDiagnostics.mock.calls.length).toBe(before);
}, 60_000);

it('leaves the screen, app and password routes to their own proof, which a session does not replace', async () => {
  const { as, routes, grant, touched } = await installed();
  grant('supervision.parent.read'); grant('supervision.parent.write');
  const own = routes.filter(route => !parent(route));
  expect(own.length).toBeGreaterThan(15);
  for (const route of own) for (const caller of [null, 'member']) {
    expect((await call(as(caller), route)).status, route.operation).toBe(401);
  }
  expect(touched()).toEqual([]);
}, 60_000);
