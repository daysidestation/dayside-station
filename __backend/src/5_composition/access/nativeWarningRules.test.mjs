import { describe, expect, it, vi } from 'vitest';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';
import { expandContractManifest } from './contractManifest.mjs';
import { createJudge, installedWarningBindings } from './accessWarningMode.mjs';
import { uncheckedRoutes } from './accessModelSources.mjs';
import { nfcContracts, meetingContracts } from './deviceDispatch.mjs';
import { nativeWarningRules } from './nativeWarningRules.mjs';

const owner = '__capabilities/device-dispatch';
const installedNativeWarnings = (manifests, source) => installedWarningBindings(manifests, source).nativeWarningFor;
const declarations = loadContractManifests([owner]).map(manifest => expandContractManifest(manifest).declaration);
const adapters = { ...nfcContracts.httpAdapters, ...meetingContracts.httpAdapters };
const nfc = 'POST /api/v1/admin/household/nfc';
const phone = 'POST /api/v1/device/:deviceId/nfc/admin';
const zoom = method => method + ' /api/v1/device/:deviceId/meetings/zoom';
const member = { active: true, personId: 'person', accountId: 'account', roles: ['admin'] };
const admin = { actor: { kind: 'account', id: 'account' }, householdId: 'home', membership: member, session: { id: 'current' } };
const allow = { effect: 'allow' };
const grant = action => ({ action, effect: 'allow', scope: 'resource', resource: { type: 'device', id: 'panel' },
  grantee: { kind: 'person', id: 'person' } });

it('respects the selected rollout, including an active pilot with the global flag off', () => {
  const configService = { getDefaultHouseholdId: () => 'home', getHouseholdDevices: () => ({ devices: {} }) };
  let active = { found: false }, now = 0;
  const readStrictEntry = path => path.endsWith('-active') ? active : { found: false };
  const source = { configService, dataService: { system: { readStrictEntry } }, clock: () => now };
  const lookup = installedNativeWarnings(declarations, { ...source, enabled: false });
  const key = { channel: 'http', operation: nfc, surfaceId: 'http.household' };
  const rule = { nativeContract: true, keys: [key] };
  const meeting = { nativeContract: true, keys: [{ ...key, operation: zoom('GET'), surfaceId: 'http.device' }] };
  expect(lookup(rule, nfc)).toBeFalsy();
  expect(lookup(meeting, zoom('GET'))).toBeFalsy();
  const pending = installedNativeWarnings(declarations, { ...source, enabled: true });
  expect(pending(rule, nfc)).toBeFalsy();
  expect(pending(meeting, zoom('GET'))?.allCallers).toBe(false);
  const review = { schema: 'nfc-contract-rollout/v1', householdId: 'home', reviewId: 'filed', approved: true, phones: [] };
  const reviewed = installedNativeWarnings(declarations, { ...source, enabled: true, dataService: { system: {
    readStrictEntry: path => path.endsWith('-review') ? { found: true, value: review } : { found: false },
  } } });
  // An unactivated review still has a final credential/grant check during installation.
  expect(reviewed(rule, nfc)).toBeFalsy();
  expect(reviewed(meeting, zoom('GET'))?.allCallers).toBe(false);
  active = { found: true, value: { schema: 'nfc-contract-rollout/v1', householdId: 'home', reviewId: 'filed' } };
  now += 10_000;
  expect(lookup(rule, nfc)?.allCallers).toBe(true);
  expect(lookup(meeting, zoom('GET'))?.allCallers).toBe(false);
  active = { found: true, value: { householdId: 'other' } };
  now += 10_000;
  expect(lookup(rule, nfc)).toBeFalsy();
});

function subject(operation, { manifests = declarations, registry = adapters, grants = [], identity = admin, headers = {},
  op = 'read', decisions = {}, adminDoor = allow, without = false, current = member, overrides = {} } = {}) {
  const [method, path] = operation.split(' ');
  const key = { channel: 'http', operation, surfaceId: operation === nfc ? 'http.household' : 'http.device' };
  const rule = { nativeContract: true, keys: [key], policy: { callerKinds: ['account'] } };
  const rules = { ruleFor: () => rule, authorize: vi.fn(() => { throw new Error('legacy fallback'); }) };
  const req = { method, path: path.replace('/api/v1', ''), originalUrl: path, headers, get: key => headers[key.toLowerCase()],
    query: {}, body: { op }, householdId: 'home', ...overrides };
  const accessService = {
    authorize: vi.fn(async () => adminDoor),
    explain: vi.fn(async ({ action }) => decisions[action] ?? allow),
    runAuthorized: vi.fn(() => { throw new Error('must not invoke a live effect'); }),
  };
  const nativeWarningFor = nativeWarningRules(manifests, registry);
  const runtime = { primary: 'home', identityFor: () => identity, accessService, withoutContract: () => without, nativeWarningFor,
    directory: { forAccount: () => current }, policies: { readForDecision: () => ({ grants }) } };
  const layer = {};
  const judge = createJudge({ runtime, rules, appRoutes: {} });
  const survey = { routes: new Map([[layer, [key]]]), rules };
  const ask = () => judge({ layer, row: key, req, params: { deviceId: 'panel' } });
  return { ask, accessService, rules, coverage: uncheckedRoutes(survey, nativeWarningFor) };
}

describe('declared household NFC warning permissions', () => {
  it.each(['read', 'map', 'remove'])('checks the %s selector and all secondary permissions without dispatch', async op => {
    const { ask, accessService, rules, coverage } = subject(nfc, { op });
    expect(await ask()).toMatchObject({ effect: 'allow', permission: 'nfc.household.' + op });
    expect(accessService.authorize).toHaveBeenCalledWith(expect.anything(), 'admin.enter', expect.anything());
    expect(accessService.explain.mock.calls.map(([input]) => input.action)).toEqual([
      'nfc.household.' + op, ...(op === 'read' ? [] : ['nfc.household.read']),
    ]);
    expect(accessService.explain).toHaveBeenCalledWith(expect.objectContaining({
      resource: { type: 'household', id: 'home', householdId: 'home' }, operationId: 'nfc.household',
    }));
    expect(accessService.runAuthorized).not.toHaveBeenCalled();
    expect(rules.authorize).not.toHaveBeenCalled();
    expect(coverage).toMatchObject({ routes: 0, operations: [], withoutRule: 0, withoutRuleRoutes: [] });
  });

  it.each(['map', 'remove'])('rejects %s when the extra read grant is missing', async op => {
    const result = await subject(nfc, { op, decisions: { 'nfc.household.read': { effect: 'deny' } } }).ask();
    expect(result).toMatchObject({ effect: 'refuse', permission: 'nfc.household.read' });
  });
  it.each([
    { identity: null }, { identity: { ...admin, membership: { ...member, roles: ['member'] } } },
    { identity: { ...admin, membership: { ...member, active: false } } },
    { overrides: { householdId: 'other' } }, { overrides: { query: { hid: 'other' } } },
    { overrides: { body: { op: 'read', userId: 'other' } } }, { adminDoor: { effect: 'deny' } },
    { decisions: { 'nfc.household.read': { effect: 'allow', conditional: true } } },
  ])('checks the browser, household, session and active administrator independently (%#)', async options => {
    expect(await subject(nfc, options).ask()).toMatchObject({ effect: 'refuse' });
  });
  it('identifies the pending device review ahead of a selected permission', async () => {
    const { ask, accessService } = subject(nfc, { without: true });
    expect(await ask()).toMatchObject({ effect: 'refuse', reason: 'device_review_pending' });
    expect(accessService.explain).not.toHaveBeenCalled();
  });
  it('does not infer a command or cross a missing or invalid binding', async () => {
    expect(await subject(nfc, { op: 'unknown' }).ask()).toMatchObject({ effect: 'unchecked' });
    const incomplete = structuredClone(declarations[0]);
    incomplete.operations = incomplete.operations.filter(row => row.action !== 'nfc.household.remove');
    for (const options of [{ registry: {} }, { manifests: [] }, { manifests: [incomplete] }, { manifests: [{ invalid: true }] }]) {
      const { coverage, ask } = subject(nfc, options);
      expect(coverage.operations).toEqual([nfc]);
      expect(await ask()).toMatchObject({ effect: 'unchecked' });
    }
  });
});

describe('a meeting needs the declared permission and the exact destination', () => {
  it.each([['GET', 'read'], ['HEAD', 'read'], ['POST', 'join']])('previews %s without starting a meeting', async (method, verb) => {
    const action = 'device.meetings.' + verb;
    const { ask, accessService, coverage } = subject(zoom(method), { grants: [grant(action)] });
    expect(await ask()).toMatchObject({ effect: 'allow', permission: action });
    expect(accessService.explain).toHaveBeenCalledWith(expect.objectContaining({ action,
      resource: { type: 'device', id: 'panel', householdId: 'home', ownerId: 'person' } }));
    expect(accessService.runAuthorized).not.toHaveBeenCalled();
    expect(coverage.operations).toEqual([zoom(method)]); // The phone branch still requires its own proof.
    expect(await subject(zoom(method)).ask()).toMatchObject({ effect: 'refuse', permission: action, reason: 'meeting_device_grant_required' });
    expect(await subject(zoom(method), { grants: [grant(action)], decisions: { [action]: { effect: 'deny' } } }).ask())
      .toMatchObject({ effect: 'refuse', permission: action, reason: 'not_permitted' });
  });
  it('refuses a stale membership and mixed credentials, leaving bearer-only and phone proofs unchecked', async () => {
    expect(await subject(zoom('GET'), { current: null, grants: [grant('device.meetings.read')] }).ask())
      .toMatchObject({ effect: 'refuse' });
    const headers = { authorization: 'Bearer example' };
    expect(await subject(zoom('GET'), { headers }).ask()).toMatchObject({ effect: 'refuse' });
    expect(await subject(zoom('GET'), { headers, identity: null }).ask()).toMatchObject({ effect: 'unchecked', reason: 'route_check' });
    expect(await subject(phone).ask()).toMatchObject({ effect: 'unchecked', reason: 'route_check' });
  });
  it('never substitutes a read permission for join, or another resource for the target device', async () => {
    for (const change of ['method', 'resourceType']) {
      const manifests = structuredClone(declarations);
      if (change === 'method') manifests[0].operations.find(e => e.operation === zoom('POST')).action = 'device.meetings.read';
      else manifests[0].permissions.find(p => p.id === 'device.meetings.join').resourceType = 'household';
      const { ask, accessService } = subject(zoom('POST'), { manifests, grants: [grant('device.meetings.read'), grant('device.meetings.join')] });
      expect(await ask()).toMatchObject({ effect: 'unchecked' });
      expect(accessService.explain).not.toHaveBeenCalled();
    }
  });
});

describe('operations authorized inside the scoped session handler', () => {
  function sample(operation, { scope, identity = admin, answer = allow } = {}) {
    const [method, originalUrl] = operation.split(' ');
    const row = { operation, surfaceId: 'http.platform' };
    const req = { method, originalUrl, path: originalUrl.slice(7), headers: {}, get: () => undefined, query: { scope } };
    const explain = vi.fn(async () => answer);
    const runtime = { primary: 'home', identityFor: () => identity, accessService: { explain } };
    const judge = createJudge({ runtime, rules: { ruleFor: () => null }, appRoutes: {} });
    return { ask: () => judge({ layer: {}, row, req, params: {} }), explain };
  }
  it.each(['GET /api/v1/auth/sessions', 'HEAD /api/v1/auth/sessions', 'DELETE /api/v1/auth/sessions/:id'])(
    'asks for the same resource and scope as %s', async operation => {
      for (const scope of [undefined, 'household']) {
        const { ask, explain } = sample(operation, { scope });
        const action = scope ? 'access.sessions.manage' : 'access.sessions.self';
        expect(await ask()).toMatchObject({ effect: 'allow', permission: action });
        expect(explain).toHaveBeenCalledWith({ action, ctx: { ...admin, surface: 'browser' },
          resource: { type: 'sessions', id: 'home', householdId: 'home', ownerId: scope ? null : 'person' } });
      }
    });
  it('checks invitation authority without issuing an invitation', async () => {
    const { ask, explain } = sample('POST /api/v1/auth/invite', { answer: { effect: 'deny' } });
    expect(await ask()).toMatchObject({ effect: 'refuse', permission: 'access.invite.manage' });
    expect(explain).toHaveBeenCalledWith({ action: 'access.invite.manage', ctx: { ...admin, surface: 'browser' },
      resource: { type: 'enrollment', id: 'home', householdId: 'home' } });
  });
  it('keeps missing identity, invalid scope and unrelated bootstrap paths distinct', async () => {
    for (const [operation, options, effect] of [
      ['GET /api/v1/auth/sessions', { identity: null }, 'refuse'],
      ['GET /api/v1/auth/sessions', { scope: 'all' }, 'unchecked'],
      ['HEAD /api/v1/auth/sessions', { scope: ['household'] }, 'unchecked'],
      ['GET /api/v1/auth/invite/:token', {}, 'allow'],
      ['POST /api/v1/auth/session', {}, 'allow'],
    ]) {
      const { ask, explain } = sample(operation, options);
      expect((await ask()).effect).toBe(effect);
      expect(explain).not.toHaveBeenCalled();
    }
  });
});

describe('role assignment eligibility in the selected installation', () => {
  const target = 'GET /api/v1/admin/access/targets';
  const configService = { getDefaultHouseholdId: () => 'home' };
  const policy = { grants: [], roles: [], assignments: [], groups: [] };
  const manifests = [...declarations, ...loadContractManifests(['__capabilities/iam']).map(m => expandContractManifest(m).declaration)];
  const rows = manifests.flatMap(m => m.operations).map(row => ({ ...row, observed: true }));
  const mounts = rows => ({ mounted: rows.filter(row => row.observed), opaque: [], registrations: { surfaces: [] } });
  const source = { configService, readMounts: () => mounts(rows), clock: () => 0, enabled: true, dataService: { system: { readStrictEntry: () => ({ found: false }) } } };
  const catalog = { action: id => manifests.flatMap(m => m.permissions).find(p => p.id === id) };
  const activated = { ...source, dataService: { system: {
    readStrictEntry: () => ({ found: true, value: { schema: 'nfc-contract-rollout/v1', householdId: 'home', reviewId: 'verified' } }),
  } } };
  it('ignores the sole permission of a custom role when its operations are unmounted', () => {
    const id = 'nfc.taps.submit';
    const custom = { ...policy, roles: [{ id: 'visitor', name: 'Visitor', direct: [id], parents: [] }] };
    const exists = rows => installedWarningBindings(manifests, { ...activated, readMounts: () => rows && mounts(rows) })
      .targetRoleExists(catalog, custom, 'visitor');
    expect(exists(rows)).toBe(true);
    expect(exists(rows.map(row => ({ ...row, observed: row.action !== id })))).toBe(false);
    expect(exists(null)).toBeNull();
  });
  it('avoids false refusals on an incomplete survey and retries after the cache expires', () => {
    let now = 0;
    const incomplete = { ...mounts(rows.filter(row => row.action !== 'nfc.taps.submit')),
      opaque: [{ channel: 'http', reason: 'runtime_inventory_unavailable' }] };
    const readMounts = vi.fn().mockReturnValueOnce(incomplete).mockReturnValue(mounts(rows));
    const lookup = installedWarningBindings(manifests, { ...activated, clock: () => now, readMounts });
    expect(lookup.targetRoleExists(catalog, policy, 'member')).toBeNull();
    expect(lookup.targetRoleExists(catalog, policy, 'member')).toBeNull();
    expect(lookup.targetRoleExists(catalog, policy, 'admin')).toBe(true);
    expect(lookup.targetRoleExists(catalog, policy, 'unknown')).toBe(false);
    expect(installedWarningBindings(manifests, { ...source, readMounts: () => incomplete })
      .targetRoleExists(catalog, policy, 'member')).toBe(false);
    expect(readMounts).toHaveBeenCalledTimes(1);
    now += 5000;
    expect(lookup.targetRoleExists(catalog, policy, 'member')).toBe(true);
    expect(readMounts).toHaveBeenCalledTimes(2);
  });
  it('keeps a reviewed permission out of the target picker until it is actually in the selected registry', () => {
    const pending = installedWarningBindings(manifests, source);
    expect(pending.targetRoleExists(catalog, policy, 'member')).toBe(false);
    const active = installedWarningBindings(manifests, activated);
    expect(active.targetRoleExists(catalog, policy, 'member')).toBe(true);
    expect(active.targetRoleExists(catalog, policy, 'missing')).toBe(false);
  });
  it.each([['member', false], ['admin', true], ['owner', true], [undefined, false]])(
    'checks the selected role after the admin door for %s', async (roleId, valid) => {
      const targetRoleExists = vi.fn(() => valid);
      const runtime = { primary: 'home', identityFor: () => admin, accessService: { authorize: async () => allow }, targetRoleExists };
      const rule = { action: 'admin.enter', policy: { callerKinds: ['account'] } };
      const rules = { ruleFor: () => rule, authorize: (_rule, _req, _res, next) => next() };
      const judge = createJudge({ runtime, rules, appRoutes: {} });
      const req = { method: 'GET', originalUrl: '/api/v1/admin/access/targets', path: '/admin/access/targets',
        headers: {}, get: () => undefined, query: { roleId } };
      const answer = await judge({ layer: {}, row: { operation: target }, req, params: {} });
      expect(targetRoleExists).toHaveBeenCalledWith(roleId);
      expect(answer).toMatchObject({ effect: valid ? 'allow' : 'refuse', permission: 'admin.enter' });
      if (!valid) expect(answer.reason).toBe('assignment_role_unavailable');
    });
});
