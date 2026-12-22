import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createHomebotRouter } from './server/api/homebot.mjs';

const path = '/api/v1/homebot/health';
const mount = app => app.use('/api/v1/homebot', createHomebotRouter({ logger: { warn() {} } }));
const monitor = { kind: 'service', id: 'monitor' };
const allowed = { id: 'monitor.health', action: 'homebot.read', scope: 'resource', effect: 'allow', resource: { type: 'bot', id: 'homebot' }, grantee: monitor };

/** The same router for a paired service. The household policy and the credential must both name the bot. */
async function paired() {
  const held = { policy: [], credential: [], principal: {}, person: false };
  const catalog = new ActionCatalog([]);
  const runtime = { catalog, routes: { enabledFor: () => true }, accessService: new AccessService({ catalog, memberships: {}, clock: () => 1, audit: () => true,
    policies: { read: householdId => ({ householdId, revision: 1, grants: held.policy }) } }) };
  const { result } = await captureExpressAssembly({ Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }), assemble() {
    const app = express();
    app.use((req, _res, next) => {
      req.householdId = 'home';
      if (held.person) req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: 'member' }, session: { id: 'session' }, evidence: [] };
      req.verifyWorkload = async () => held.principal && { ...monitor, householdId: 'home', credentialId: 'monitor-1', version: 1, grants: held.credential, ...held.principal };
      next();
    });
    mount(app);
    return app;
  } });
  return { held, http: request(result) };
}

it('reports health only to a paired service granted the bot', async () => {
  const { as, grant, valid } = await routerFixture({ owner: '__app_modules/household/homebot', count: 2, owned: () => true, mount });
  // A person is refused even with the grant.
  grant('homebot.read');
  for (const method of ['get', 'head']) {
    await as(null)[method](path).expect(401);
    await as('member')[method](path).expect(401);
  }
  const { held, http } = await paired();
  const refused = async change => {
    Object.assign(held, { policy: [allowed], credential: [allowed], principal: {}, person: false }, change);
    expect((await http.get(path).expect(403)).body.bot).toBeUndefined();
    await http.head(path).expect(403);
  };
  await refused({ policy: [] });
  await refused({ credential: [] });
  await refused({ credential: [{ ...allowed, resource: { type: 'bot', id: 'another' } }] });
  await refused({ principal: null });
  await refused({ principal: { kind: 'device' } });
  await refused({ principal: { householdId: 'away' } });
  await refused({ person: true });
  held.person = false;
  expect(valid('get', path, await http.get(path).expect(200))).toEqual({ status: 'ok', bot: 'homebot' });
  await http.head(path).expect(200);
  held.policy = [];
  await http.get(path).expect(403);
});
