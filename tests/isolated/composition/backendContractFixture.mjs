// Shared checks for the backend contract tests: every declared operation is
// called in its allowed form, and every permission is refused to everyone else.
import express from 'express';
import request from 'supertest';
import { expect } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { routerFixture } from '../../_lib/api-contract/routerFixture.mjs';
import { verifyRegisteredOwnerContract } from '../../_lib/api-contract/verifyOwnerContract.mjs';

export const logger = { debug() {}, info() {}, warn() {}, error() {} };

/**
 * The shared fixture signs in accounts. This one has service callers instead:
 * `policy.grants` is the household policy, and `mount` supplies the credential.
 */
export const serviceFixture = policy => async ({ owner, partial, owned, count, mount }) => {
  const catalog = new ActionCatalog([]);
  const runtime = { catalog, routes: { enabledFor: () => true }, accessService: new AccessService({ catalog, clock: Date.now, memberships: {}, audit: () => true,
    policies: { read: () => ({ revision: 1, grants: policy.grants }) } }) };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    async assemble() {
      const app = express();
      app.use(express.json(), (req, _res, next) => { req.householdId = 'home'; next(); });
      await mount(app);
      return app;
    } });
  const compiled = verifyRegisteredOwnerContract({ catalog, capture, owner, owned, count, partial });
  const http = request(capture.result);
  return { compiled, as: () => ({ get: path => http.get(path), post: path => http.post(path) }), valid(method, route, response) {
    const { schema } = compiled.openApi.paths[route][method].responses[response.status].content['application/json'];
    expect(validateApiPayload(schema, response.body, compiled.openApi)).toEqual([]);
    expect(validateApiPayload(schema, false, compiled.openApi)).not.toEqual([]);
  } };
};

/** `paths` are the mounted prefixes under test; `except` skips rows this file does not declare. */
export async function backendArea({ paths, except = () => false, count, mount, json, fixture = routerFixture }) {
  const owned = ({ operation }) => {
    const path = operation.slice(operation.indexOf(' ') + 1);
    return paths.some(prefix => path === prefix || path.startsWith(prefix + '/') || path.startsWith(prefix + '{')) && !except(operation);
  };
  const area = await fixture({ owner: '__backend', partial: true, owned, count, mount, json });
  const { openApi } = area.compiled;
  const called = new Set();
  const held = new Set();

  /**
   * Call one allowed operation and check the answer against its declaration.
   * `at` is the concrete path, `build` adds the query or body. A declared HEAD
   * is called the same way unless `head` is false.
   */
  async function allowed(account, method, route, { at = route, status = 200, build = request => request, head = method === 'get' } = {}) {
    const response = await build(area.as(account)[method](at));
    expect(response.status, `${method} ${at} ${response.text}`).toBe(status);
    const declared = openApi.paths[route][method].responses[status];
    expect(declared, `${method} ${route} declares ${status}`).toBeTruthy();
    if (status < 300) called.add(method + ' ' + route);
    const type = response.type;
    if (declared.content?.['application/json'] && type === 'application/json') area.valid(method, route, response);
    else if (declared.content) {
      expect(Object.keys(declared.content).some(name => name === type || name === '*/*' || name.endsWith('/*') && type.startsWith(name.slice(0, -1))), `${route} answers ${type}`).toBe(true);
    } else expect(response.text ?? '').toBe('');
    if (head && openApi.paths[route].head) {
      const headers = await build(area.as(account).head(at));
      expect(headers.status, 'head ' + at).toBe(status);
      expect(openApi.paths[route].head.responses[status].content).toBeUndefined();
      expect(headers.text ?? '').toBe('');
      if (status < 300) called.add('head ' + route);
    }
    return response;
  }

  /**
   * Refuse one permission to every wrong caller, then grant it to `account`.
   * `send` makes the request with an account's client. `spies` are the ports
   * that must stay untouched. `without` are grants that must not be enough.
   * `signedOut` is the answer without a session, when a router gives its own.
   */
  async function guard(action, send, { account = 'member', spies, without = [], signedOut = 'Unauthorized' }) {
    const refused = async (who, status) => {
      const response = await send(area.as(who));
      expect([action, who, response.status, response.text]).toEqual([action, who, status, status === 401 ? signedOut : 'Forbidden']);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    };
    expect(spies.length).toBeGreaterThan(0);
    const { scope, authority } = area.compiled.permissions.find(row => row.id === action);
    area.revoke(action, account);
    for (const spy of spies) spy.mockClear();
    await refused(null, 401);
    await refused(account, 403);
    const extra = without.filter(other => !held.has(other + account));
    for (const other of extra) area.grant(other, account);
    if (without.length) await refused(account, 403);
    for (const other of extra) area.revoke(other, account);
    if (scope === 'system') {
      expect(account).toBe('owner');
      for (const who of ['member', 'admin']) { area.grant(action, who); await refused(who, 403); area.revoke(action, who); }
    } else if (authority === 'admin') {
      expect(account).toBe('admin');
      area.grant(action, 'member'); await refused('member', 403); area.revoke(action, 'member');
    }
    area.grant(action, account);
    held.add(action + account);
    if (scope === 'system') { area.state.installationOwner = false; await refused(account, 403); area.state.installationOwner = true; }
    area.state.current = false;
    await refused(account, 403);
    area.state.current = true;
  }

  /** Every documented operation of this area was called successfully, except the named ones. */
  function complete(skipped = []) {
    const all = Object.entries(openApi.paths).flatMap(([route, item]) => ['get', 'head', 'post', 'put', 'patch', 'delete']
      .filter(method => item[method] && !skipped.includes(method + ' ' + route)).map(method => method + ' ' + route));
    expect(all.filter(name => !called.has(name))).toEqual([]);
  }
  return { ...area, allowed, guard, complete };
}
