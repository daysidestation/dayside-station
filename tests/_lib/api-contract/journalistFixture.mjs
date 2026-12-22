// The shared router fixture starts from an empty action list and has no personal access layer.
// This owner's actions are tied to the signed-in member before the router is reached, so both are needed here.
// It also admits one enrolled device assigned to the reader, which the shared fixture cannot.
import express from 'express';
import request from 'supertest';
import { expect } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { ActionCatalog, createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { personalAccess } from '#api/middleware/personalAccess.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { errorHandlerMiddleware } from '#system/http/middleware/index.mjs';
import { verifyRegisteredOwnerContract } from './verifyOwnerContract.mjs';

const DEVICE = 'dlsc1~fixture';

// Person ids and storage names differ on purpose: neither may stand in for the other.
const person = (name, roles = ['member'], ageClass = 'adult') => ({ householdId: 'home', personId: 'person-' + name, storageKey: name, accountId: 'account-' + name, roles, ageClass, active: true });
const people = { reader: person('reader', ['member', 'guardian.person-child']), other: person('other'), admin: person('admin', ['admin']), child: person('child', ['member'], 'child') };

export async function personalFixture({ owner, count, actions, deviceActions, owned, mount }) {
  const foundation = createFoundationActionCatalog();
  const catalog = new ActionCatalog(actions.map(id => foundation.action(id)));
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members: Object.values(people) }) } });
  const state = { current: true, sid: 'session', deviceLive: true, deviceGranted: true };
  let grants = [];
  const deviceGrants = (deviceActions ?? []).map(action => ({ id: 'device.' + action, action, effect: 'allow', scope: 'resource', resource: { type: 'person', id: 'person-reader' }, grantee: { kind: 'device', id: 'kitchen' } }));
  const runtime = { catalog, directory, routes: { enabledFor: () => true, isCurrent: () => state.current, now: () => 1 },
    inheritedAdmission: true, sessionStore: { resolve: () => state.current }, resolveScope: ({ origin, actorId }) => ({ homeId: origin, actorId }),
    personData: { personalStore: scope => directory.member(scope.homeId, scope.actorId) },
    accessService: new AccessService({ catalog, memberships: directory, clock: () => 1, audit: () => true, policies: { read: () => ({ householdId: 'home', revision: 1, grants: state.deviceGranted ? [...grants, ...deviceGrants] : grants }) } }) };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: true }), assemble() {
    const app = express();
    app.use((req, _res, next) => {
      req.householdId = 'home';
      req.verifyWorkload = async () => state.deviceLive && req.get('Authorization') === 'Bearer ' + DEVICE
        ? { kind: 'device', householdId: 'home', id: 'kitchen', credentialId: 'credential', version: 1, bindingRevision: 1, owner: people.reader, grants: deviceGrants } : null;
      const member = people[req.get('X-Fixture-Account')];
      if (member) {
        req.user = { sub: member.personId, hid: 'home', sid: state.sid };
        req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: member.accountId }, membership: member, session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }] };
      }
      next();
    });
    app.use('/api/v1', personalAccess({ scopedAuth: runtime, sessionCurrent: () => state.current, appRoutes: {} }));
    mount(app);
    app.use(errorHandlerMiddleware());
    return app;
  } });
  const compiled = verifyRegisteredOwnerContract({ catalog, capture, owner, owned, count });
  const http = request(capture.result);
  const as = name => Object.fromEntries(['get', 'head', 'post', 'options'].map(method => [method, path => name ? http[method](path).set('X-Fixture-Account', name) : http[method](path)]));
  return { state, compiled, as,
    device: (path, { credential = DEVICE, name = 'fleet:kitchen', user = 'reader' } = {}) => {
      const sent = http.post(path).query({ user }).set('X-Dayside-Device', name);
      return credential ? sent.set('Authorization', 'Bearer ' + credential) : sent;
    },
    grant(action, name = 'reader') { grants = [...grants, { id: action + '.' + name, action, effect: 'allow', scope: 'self', grantee: { kind: 'account', id: 'account-' + name } }]; },
    /** Lets a guardian see one child's rows, as the household policy can. */
    grantFor(action, name, child) { grants = [...grants, { id: action + '.' + child, action, effect: 'allow', scope: 'household', resource: { type: 'person', id: 'person-' + child }, grantee: { kind: 'person', id: 'person-' + name } }]; },
    valid(method, route, response) {
      const { schema } = compiled.openApi.paths[route][method].responses[response.status].content['application/json'];
      expect(validateApiPayload(schema, response.body, compiled.openApi), method + ' ' + route).toEqual([]);
      expect(validateApiPayload(schema, false, compiled.openApi), method + ' ' + route + ' accepts anything').not.toEqual([]);
      return response.body;
    } };
}
