// Mount one owner's actual routers behind the installed router policy, compile
// its declarations against what was mounted, and exercise real decisions.
import express from 'express';
import request from 'supertest';
import { expect } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { verifyRegisteredOwnerContract } from './verifyOwnerContract.mjs';

const roles = { member: ['member'], other: ['member'], admin: ['admin'], owner: ['owner', 'admin'] };

/**
 * `mount(app)` attaches the owner's routers at their installed paths.
 * `owned(row)` selects the rows this owner declares and `count` pins how many.
 * Use `partial` when the owner's manifest also covers routers not mounted here.
 * No grants exist at first: call `grant(action)` to allow an account.
 * An administrator and the owner hold every household permission by membership,
 * so here each of theirs starts denied by name and `grant` lifts the denial: the
 * question these tests ask is whether a route checks its own permission.
 * `state.current = false` ends the session; `state.installationOwner = false`
 * removes installation authority from the `owner` account.
 * `people` names other accounts and the roles each one holds.
 */
export async function routerFixture({ owner, count, owned, mount, json = true, partial = false, people = roles }) {
  const members = Object.entries(people).map(([id, held]) => ({ householdId: 'home', personId: id, storageKey: id,
    accountId: id, ageClass: 'adult', active: true, roles: held }));
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members }) } });
  const catalog = new ActionCatalog([]);
  const state = { current: true, installationOwner: true };
  let grants = [];
  const runtime = { catalog, directory, routes: { enabledFor: () => true, isCurrent: () => state.current },
    sessionStore: { resolve: () => state.current },
    accessService: new AccessService({ catalog, memberships: directory, clock: () => 1, audit: () => true,
      installationAuthority: { rolesFor: id => id === 'owner' && state.installationOwner ? ['installation-owner', 'installation-admin'] : [] },
      policies: { read: scope => ({ householdId: scope, revision: 1, grants: [...grants, ...withheld()] }) } }) };
  const byMembership = members.filter(row => row.roles.includes('admin') || row.roles.includes('owner'));
  const withheld = () => byMembership.flatMap(row => catalog.inventory().actions.filter(action => action.scope === 'household'
    && !grants.some(grant => grant.action === action.id && grant.grantee.id === row.accountId))
    .map(action => ({ id: 'withheld.' + action.id + '.' + row.accountId, action: action.id, effect: 'deny', scope: 'household',
      grantee: { kind: 'account', id: row.accountId } })));
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }),
    async assemble() {
      const app = express();
      if (json) app.use(express.json());
      app.use((req, _res, next) => {
        req.householdId = 'home';
        const member = members.find(row => row.accountId === req.get('X-Fixture-Account'));
        if (member) {
          req.user = { sub: member.personId, hid: 'home' };
          req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: member.accountId }, membership: member,
            session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }] };
        }
        next();
      });
      await mount(app);
      return app;
    } });
  const compiled = verifyRegisteredOwnerContract({ catalog, capture, owner, owned, count, partial });
  const http = request(capture.result);
  const id = (action, account) => action + '.' + account;
  const as = account => Object.fromEntries(['get', 'head', 'post', 'put', 'patch', 'delete', 'options'].map(method => [method,
    path => account ? http[method](path).set('X-Fixture-Account', account) : http[method](path)]));
  return {
    state, compiled, as,
    grant(action, account = 'member') {
      const { scope } = catalog.action(action);
      grants = [...grants.filter(row => row.id !== id(action, account)), { id: id(action, account), action, effect: 'allow',
        scope: scope === 'person' ? 'self' : scope, grantee: { kind: 'account', id: account } }];
    },
    revoke(action, account = 'member') { grants = grants.filter(row => row.id !== id(action, account)); },
    /** The JSON response matches its declaration, and the declaration refuses something else. */
    valid(method, route, response) {
      const { schema } = compiled.openApi.paths[route][method].responses[response.status].content['application/json'];
      expect(validateApiPayload(schema, response.body, compiled.openApi), method + ' ' + route).toEqual([]);
      expect(validateApiPayload(schema, false, compiled.openApi), method + ' ' + route + ' accepts anything').not.toEqual([]);
      return response.body;
    },
  };
}
