// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog, foundationGrants } from '#apps/auth/ActionCatalog.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import * as backgroundService from '#apps/auth/backgroundService.mjs';
import { serviceAccess } from '#api/middleware/serviceAccess.mjs';
import { createFleetRouter } from '#api/v1/routers/fleet.mjs';
import { captureExpressAssembly } from '../access/httpSurfaceCapture.mjs';
import { createOperatorCheck } from './deviceCommands.mjs';

/**
 * The fleet routes behind the installed dispatcher, for a household whose members have scoped sign-in. `keeper` owns the
 * installation and has handed the household's administration to somebody else.
 */
async function house({ enforced }) {
  const members = Object.entries({ member: ['member'], admin: ['admin'], keeper: ['member'] }).map(([id, roles]) => (
    { householdId: 'home', personId: id, storageKey: id, accountId: id, ageClass: 'adult', active: true, roles }));
  const catalog = createFoundationActionCatalog();
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members }) } });
  const system = ['installation.fleet.read', 'installation.fleet.write'].map(action => ({ id: action, action, effect: 'allow', scope: 'system',
    grantee: { kind: 'account', id: 'keeper' } }));
  const ended = new Set();
  const runtime = { catalog, directory, routes: { enabledFor: () => true, isCurrent: () => true },
    sessionStore: { resolve: ({ accountId }) => !ended.has(accountId) },
    accessService: new AccessService({ catalog, memberships: directory, clock: () => 1, audit: () => true,
      installationAuthority: { rolesFor: id => (id === 'keeper' ? ['installation-owner', 'installation-admin'] : []) },
      policies: { read: scope => ({ householdId: scope, revision: 1, grants: [...foundationGrants(), ...(enforced ? system : [])] }) } }) };
  const registry = { verify: async ({ credential }) => (credential === 'dlsc1~op' ? { kind: 'service', id: 'device-operator' } : null) };
  const run = vi.fn(async () => ({ state: 'done', result: null }));
  const { result } = await captureExpressAssembly({ Router: express.Router, catalog, policyRuntime: () => ({ runtime, primary: 'home', enforce: enforced }),
    assemble() {
      const app = express();
      app.use(express.json(), (req, _res, next) => {
        req.householdId = 'home';
        const membership = members.find(row => row.accountId === req.get('test-account'));
        if (membership) {
          req.user = { sub: membership.personId, hid: 'home', roles: membership.roles };
          req.authIdentity = { householdId: 'home', actor: { kind: 'account', id: membership.accountId }, membership,
            session: { id: 'session' }, evidence: [{ kind: 'session', ref: 'session', expiresAt: 100 }] };
        }
        next();
      });
      app.use('/api/v1', serviceAccess({ backgroundService, registry, scopedAuth: runtime, installationHousehold: 'home', facts: () => ({}) }));
      app.use('/api/v1/fleet', createFleetRouter({ deviceRegistry: { devices: async () => ({ devices: [] }) }, hardwareChecks: {}, deviceCommands: { run },
        hardwareManifests: { list: () => ({ devices: [] }) },
        operatorOf: createOperatorCheck({ registry, householdId: 'home', enforced, scopedAuth: runtime }) }));
      return app;
    } });
  const status = async headers => {
    const read = await request(result).get('/api/v1/fleet/hardware').set(headers);
    const told = await request(result).post('/api/v1/fleet/den-tv/commands').set(headers).send({ action: 'reload' });
    return [read.status, told.status];
  };
  const devices = async headers => (await request(result).get('/api/v1/fleet/devices').set(headers)).status;
  const head = async headers => (await request(result).head('/api/v1/fleet/hardware').set(headers)).status;
  return { status, devices, head, ended, run };
}
const as = account => ({ 'test-account': account });

it('takes only an administrator or the operator key while the access rules are not enforced', async () => {
  const { status, devices, head, ended, run } = await house({ enforced: false });
  expect(await status({})).toEqual([401, 401]);
  for (const account of ['member', 'keeper']) expect(await status(as(account))).toEqual([401, 401]);
  expect(run).not.toHaveBeenCalled();
  expect(await status(as('admin'))).toEqual([200, 200]);
  expect(await status({ Authorization: 'Bearer dlsc1~op' })).toEqual([200, 200]);
  expect(run.mock.calls.map(([{ by }]) => by)).toEqual(['account:admin', 'service:device-operator']);
  expect([await head(as('admin')), await head({ Authorization: 'Bearer dlsc1~op' })]).toEqual([200, 403]);
  ended.add('admin');
  expect(await status(as('admin'))).toEqual([401, 401]);
  // The device list is open to the same people as before.
  expect(await devices(as('member'))).toBe(200);
});

it('leaves the decision to the declared permission where the rules are enforced', async () => {
  const { status, run } = await house({ enforced: true });
  expect(await status({})).toEqual([401, 401]);
  expect(await status(as('member'))).toEqual([403, 403]);
  expect(run).not.toHaveBeenCalled();
  expect(await status(as('keeper'))).toEqual([200, 200]);
  expect(await status({ Authorization: 'Bearer dlsc1~op' })).toEqual([200, 200]);
  expect(run.mock.calls.map(([{ by }]) => by)).toEqual(['account:keeper', 'service:device-operator']);
});

it('takes no sign-in at its word in a household without scoped sign-in', async () => {
  const req = { householdId: 'home', headers: {}, baseUrl: '/api/v1/fleet', path: '/hardware', method: 'GET', get: () => undefined,
    authIdentity: { householdId: 'home', actor: { kind: 'account', id: 'member' } } };
  expect(await createOperatorCheck({ registry: null, householdId: 'home' })(req)).toBeNull();
  expect(await createOperatorCheck({ registry: null, householdId: 'home', identify: () => ({ actor: { id: 'admin' } }) })(req)).toBe('account:admin');
});
