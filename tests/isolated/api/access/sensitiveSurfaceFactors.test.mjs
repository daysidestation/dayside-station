import express from 'express';
import { createAuthorization } from '../../../../__capabilities/authorization/server/public.mjs';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { createFoundationActionCatalog, foundationGrants } from '#apps/auth/ActionCatalog.mjs';
import { createDefaultAuthenticationConfiguration } from '#apps/auth/defaultAuthenticationConfiguration.mjs';
import { permissionGate } from '#api/middleware/permissionGate.mjs';
import { sensitiveBrowserAccess } from '#api/middleware/sensitiveBrowserAccess.mjs';
import { createAccessGuard } from '#api/middleware/accessGuard.mjs';
import { createStrongSignInCheck } from '#composition/access/strongSignIn.mjs';

function mounted(action, { granted = true, required = true, ageClass = 'adult', enforcing = true, watchBrowserEntry } = {}) {
  const catalog = createFoundationActionCatalog();
  const member = { active: true, householdId: 'a', personId: 'owner', accountId: 'acct', ageClass, roles: ['owner'], revision: 1 };
  const grants = granted ? [...foundationGrants(), {
    id: 'finance', action: action.startsWith('finance.') ? action : 'finance.read', scope: 'household', grantee: { kind: 'role', id: 'owner' }, effect: 'allow',
  }] : [];
  const sessionStore = { resolve: vi.fn(() => ({})) };
  const accountFactors = { currentRevision: vi.fn(async () => 3) };
  const accessService = new AccessService({ audit: () => 'fixture-receipt',
    catalog, memberships: { forAccount: () => member }, clock: () => 1,
    policies: { read: () => ({ householdId: 'a', grants, revision: 1 }) },
    strongSignIn: createStrongSignInCheck({
      policyFor: () => ({ admin: required, finance: required }), sessionStore, accountFactors,
    }),
  });
  const selector = { surfaceId: 'private', channel: 'http', operation: 'GET /private' };
  catalog.registerProjection({ action, id: 'private', audience: 'actor' });
  catalog.registerSurface({ ...selector, action, owner: 'app', kind: 'data', projectionId: 'private' });
  const authorization = ports => createAuthorization({ catalog, accessService, ...ports });
  const guard = createAccessGuard({
    catalog, accessService, authorization, modeFor: () => 'enforce',
    resolveContext: () => ({
      actor: { kind: 'account', id: 'acct' }, householdId: 'a', surface: 'browser',
      evidence: [{ kind: 'session', ref: 'sid', expiresAt: 100 }],
    }),
  });
  const read = vi.fn();
  const app = express().get('/private', guard.forSurface(selector, () => ({ type: 'app', id: 'private', householdId: 'a' })),
    (_req, res) => { read(); res.sendStatus(200); });
  const installed = express();
  installed.use((req, _res, next) => {
    req.householdId = 'a';
    req.roles = ['owner'];
    req.user = { sub: 'owner' };
    if (!req.get('signed-out')) req.authIdentity = {
      session: { id: 'sid' }, householdId: 'a', actor: { kind: 'account', id: 'acct' },
      evidence: [{ kind: 'session', ref: 'sid', expiresAt: 100 }],
    };
    next();
  });
  const defaults = createDefaultAuthenticationConfiguration('fixture');
  defaults.app_routes.admin.push('management/*');
  defaults.app_routes.finance.push('ledger/*');
  installed.use(sensitiveBrowserAccess({
    watchBrowserEntry,
    appRoutes: defaults.app_routes,
    scopedAuth: { catalog, accessService, authorization, routes: { enabledFor: () => true, isCurrent: () => true } },
    browserCutover: { surface: () => ({ enabledFor: () => enforcing, captureAvailability: () => () => {} }) },
  }));
  installed.use(permissionGate({ roles: defaults.roles, appRoutes: defaults.app_routes }));
  installed.use((_req, res) => { read(); res.sendStatus(200); });
  return { installed, read, sessionStore, accountFactors, get: () => request(app).get('/private') };
}

describe('sensitive human operations', () => {
  it('observes scoped entry refusals including the grant check, and stops at handoff', async () => {
    const statuses = [];
    const { installed, sessionStore } = mounted('finance.overview.read', {
      watchBrowserEntry(res) {
        const record = () => statuses.push(res.statusCode);
        res.once('finish', record);
        return () => res.off('finish', record);
      },
    });
    await request(installed).get('/admin/access-policy').set('signed-out', '1').expect(401);
    await request(installed).get('/finance').expect(403);
    await request(installed).get('/ledger/unmapped').expect(503);
    sessionStore.resolve.mockReturnValue({ authMethod: 'passkey', factorRevision: 3, proofAt: 1 });
    await request(installed).get('/finance').expect(200);
    expect(statuses).toEqual([401, 403, 503]);
  });

  it.each(['admin.enter', 'access.invite.manage', 'finance.read'])('checks live proof after grants on %s', async action => {
    const { get, sessionStore, read } = mounted(action);
    await get().expect(403, { code: 'strong_sign_in_required' });
    sessionStore.resolve.mockReturnValue({ authMethod: 'passkey', factorRevision: 2 });
    await get().expect(403, { code: 'strong_sign_in_required' });
    expect(read).not.toHaveBeenCalled();
    expect(sessionStore.resolve).toHaveBeenCalledWith({ sid: 'sid', accountId: 'acct', householdId: 'a' });
    for (const authMethod of ['passkey', 'password-totp']) {
      sessionStore.resolve.mockReturnValue({ authMethod, factorRevision: 3, proofAt: 1 });
      await get().expect(200);
    }
    sessionStore.resolve.mockReturnValue(null);
    await get().expect(401);
    expect(read).toHaveBeenCalledTimes(2);
  });
  it('requires separate grants and adult eligibility before prompting', async () => {
    for (const options of [{ granted: false }, { ageClass: 'child' }]) {
      const { get, read, accountFactors } = mounted('finance.read', options);
      await get().expect(403, { code: 'forbidden' });
      expect(read).not.toHaveBeenCalled();
      expect(accountFactors.currentRevision).not.toHaveBeenCalled();
    }
  });
  it.each([
    ['admin.enter', 'get', '/admin/access-policy'],
    ['admin.enter', 'get', '/MANAGEMENT/members'],
    ['admin.enter', 'get', '/pressure-mats/devices'],
    ['admin.enter', 'get', '/home-assistant/admin/settings'],
    ['finance.overview.read', 'get', '/finance'],
    ['finance.full.read', 'get', '/cost/dashboard'],
    ['finance.transaction.write', 'post', '/finance/transactions/tx'],
  ])('guards the installed %s endpoint', async (action, method, path) => {
    const { installed, sessionStore, read } = mounted(action);
    const send = () => request(installed)[method](path);
    await send().set('signed-out', '1').expect(401);
    await send().expect(403, { code: 'strong_sign_in_required' });
    expect(read).not.toHaveBeenCalled();
    sessionStore.resolve.mockReturnValue({ authMethod: 'passkey', factorRevision: 3 });
    await send().expect(200);
    expect(read).toHaveBeenCalledOnce();
    await request(installed).get('/finance/unknown').expect(503);
    await request(installed).get('/ledger/unknown').expect(503);
    expect(read).toHaveBeenCalledOnce();
  });
  it('keeps legacy restrictions before cutover and on unrelated applications', async () => {
    const legacy = mounted('admin.enter', { enforcing: false });
    await request(legacy.installed).get('/admin/access-policy').expect(403);
    const active = mounted('admin.enter');
    active.sessionStore.resolve.mockReturnValue({ authMethod: 'passkey', factorRevision: 3 });
    await request(active.installed).get('/config/household').expect(403);
    expect(active.read).not.toHaveBeenCalled();
  });
  it('requires MFA even before adoption', async () => {
    await mounted('admin.enter', { required: false }).get().expect(403);
  });
});

it('allows only the operator to replace an adult factor and invalidates sessions across households', async () => {
  const { createInstalledOperator } = await import('#composition/access/installedOperator.mjs');
  const { createOperatorRouter } = await import('#api/v1/routers/operator.mjs');
  const { DataServiceAuthSessionStore } = await import('#adapters/auth/DataServiceAuthSessionStore.mjs');
  let value;
  const dataService = { system: {
    readStrictEntry: () => ({ found: !!value, value }),
    writeAtomic: (_, data) => { value = structuredClone(data); return true; },
  } };
  const open = () => new DataServiceAuthSessionStore({ dataService, logger: {} });
  const sessionStore = open();
  const rows = ['a', 'b'].map(householdId => sessionStore.create({ username: 'adult', householdId, accountId: 'acct' }));
  const issueClaim = vi.fn(async () => ({ claim: 'temporary', expiresAt: 100 }));
  const rotateOperator = vi.fn(), consumeRecovery = vi.fn(), notifyRecovery = vi.fn();
  const sendRecoveryAlert = vi.fn(() => new Promise(() => {}));
  const authority = createInstalledOperator({
    options: { verifyRecovery: key => key === 'offline', consumeRecovery, notifyRecovery, sendRecoveryAlert, primaryHousehold: () => 'a',
      verifyOperator: key => key === 'private' ? { keyVersion: 1 } : null, rotateOperator },
    dataService,
    scopedAuth: { accountFactors: { issueClaim }, sessionStore,
      delegation: { snapshot: () => ({ installationOwner: { personId: 'owner', accountId: 'acct' } }) },
      routes: { enabledFor: () => true }, eligibilityConflicts: () => false,
      directory: { snapshot: () => ({ members: [{ personId: 'owner' }, { personId: 'successor' }] }),
        member: (householdId, personId) => personId !== 'other' &&
        ({ active: true, ageClass: 'adult', householdId, accountId: 'acct', personId, storageKey: personId,
          roles: [personId === 'successor' ? 'owner' : personId] }) } },
  });
  const app = express().use(createOperatorRouter({ authority, extractProof: req => req.get('X-Dayside-Operator-Key') }));
  const target = { householdId: 'a', personId: 'owner' };
  const post = () => request(app).post('/recover-factor').set('X-Dayside-Operator-Key', 'private').set('X-Dayside-Recovery-Key', 'offline');
  await request(app).post('/recover-factor').send(target).expect(401);
  await post().send({ ...target, accountId: 'forged' }).expect(422);
  await post().send({ ...target, personId: 'other' }).expect(403);
  for (const personId of ['member', 'admin', 'successor']) await post().send({ ...target, personId }).expect(403);
  await post().send({ ...target, householdId: 'b' }).expect(403);
  expect(consumeRecovery).not.toHaveBeenCalled();
  expect(notifyRecovery).not.toHaveBeenCalled();
  expect(rotateOperator).not.toHaveBeenCalled();
  expect(issueClaim).not.toHaveBeenCalled();
  await post().send(target).expect(200, { claim: 'temporary', expiresAt: 100 });
  expect(issueClaim).toHaveBeenCalledWith({ householdId: 'a', accountId: 'acct', recover: true });
  expect(rotateOperator).toHaveBeenCalledOnce();
  expect(sendRecoveryAlert).toHaveBeenCalledWith('owner');
  expect(sendRecoveryAlert).not.toHaveBeenCalledWith('successor');
  await post().send({ ...target, personId: 'installation-admin' }).expect(200);
  for (const { id, householdId, accountId } of rows) expect(open().resolve({ sid: id, householdId, accountId })).toBeNull();
});
