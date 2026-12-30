/**
 * Follow the same operation through Admin, Explorer and live dispatch.
 * Include a policy read failure, a failed audit, recovery and a cold restart.
 * Reference: __docs/runbooks/iam-observability.md
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import yaml from 'js-yaml';
import { readContractManifests } from '#composition/access/accessModelSources.mjs';
import { checkDocuments, checkHistoryExamples, listedDocuments, registeredDocuments } from './explorerProof.mjs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { reviewEmptyFleet } from '../../../_lib/emptyFleetReview.mjs';
import { accessCallerKinds } from '../../../../shared/contracts/access.mjs';
import { harnessHousehold } from '../../../../scripts/harness/household.mjs';
import { createInstallation, enforceAccess, mintRunToken, removeInstallation, withInstallation } from '../../../../scripts/harness/installations.mjs';

const vehicles = '/api/v1/automotive/service-types', access = '/api/v1/admin/access', explorer = '/api/v1/admin/api-explorer';
const CANARY = 'canary-7f3a';
let house;
const seen = {};

async function record(run, name, response) {
  const events = (await run.call('GET', 'logs', { event: 'iam' })).body.entries
    .filter(entry => entry.data?.requestId === response.headers['x-request-id']);
  seen[name] = { response, events };
}

function health(events) {
  const { status, stdout } = spawnSync(process.execPath, ['scripts/access/iam-health.mjs'],
    { input: events.map(event => JSON.stringify(event)).join('\n'), encoding: 'utf8' });
  return { exit: status, ...JSON.parse(stdout) };
}

async function ownerCatalog(house, client, token) {
  const catalog = await client.app(explorer + '/catalog', { token });
  expect(catalog.status).toBe(200);
  const paths = catalog.body.openApi.paths;
  checkHistoryExamples(paths);
  const accessReview = await client.app(access, { token });
  expect(accessReview.status).toBe(200);
  const { revision, effectiveSubjects } = accessReview.body;
  const { status, stdout } = spawnSync(process.execPath, ['tools/cli/identity-access.cli.mjs', 'surface-inventory'],
    { env: house.env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (status !== 0) throw new Error('Could not read the trace installation inventory');
  const { contracts, actions } = JSON.parse(stdout).registrations;
  const policy = yaml.load(readFileSync(join(house.dataDir, 'household/auth/access.yml'), 'utf8'));
  const { members } = yaml.load(readFileSync(join(house.dataDir, 'household/auth/memberships.yml'), 'utf8'));
  const manifests = readContractManifests();
  const expected = registeredDocuments({ contracts, actions, manifests, policy, members, effectiveSubjects });
  const listed = listedDocuments(paths);
  const device = manifests.find(row => row.owner === '__capabilities/device-dispatch');
  const registered = contracts.filter(row => row.owner === device.owner && row.channel === 'http');
  const deviceIds = new Set(device.operations.map(row => row.operationId));
  const eligible = expected.filter(row => deviceIds.has(row[3]));
  return { paths, revision, effectiveSubjects, expected, listed, device, registered, eligible };
}

beforeAll(async () => {
  house = await createInstallation({ name: 'trace', configure: harnessHousehold });
  await enforceAccess(house);
  await withInstallation(house, async client => {
    const run = client.run(mintRunToken(house, { roles: ['opusDei'], principal: 'suite' }).token);
    const admin = (await run.persona('admin', { strong: true })).body.token, parent = (await run.persona('parent')).body.token;
    const send = (path, body) => client.app(path, { method: 'POST', token: admin, body });
    const read = () => client.app(vehicles + '?note=' + CANARY, { token: parent, headers: { 'X-Request-Id': CANARY } });
    const prepare = async candidate => {
      const { revision } = (await client.app(access, { token: admin })).body;
      const { body } = await send(access + '/preview', { revision, candidate: { householdId: 'default', ...candidate } });
      return { revision, digest: body.digest };
    };
    const change = async candidate => send(access + '/activate', await prepare(candidate));
    await change({ kind: 'saveRole', role: { id: 'mechanic', name: 'Mechanic', direct: ['automotive.read'], parents: [] } });
    const { paths, revision, effectiveSubjects, ...coverage } = await ownerCatalog(house, client, admin);
    seen.starter = coverage;
    const operation = paths[vehicles].get;
    seen.operationId = operation['x-dayside-iam'].registeredOperationId ?? operation.operationId;
    const step = (name, response) => record(run, name, response);
    // Use the very same signed-in owner for all three observations. A different
    // person's proof, or an assumed role, would describe a different request.
    const target = { subject: { kind: 'person', id: 'admin' }, action: 'automotive.read', revision,
      resource: { type: 'router', id: 'automotive', householdId: 'default' } };
    seen.choices = effectiveSubjects.find(row => row.kind === target.subject.kind && row.id === target.subject.id)
      ?.actions.find(row => row.id === target.action)?.resources;
    seen.revision = revision;
    seen.matrix = await send(access + '/effective', target);
    await step('explained', await send(explorer + '/explain', { operationId: seen.operationId, variant: '', params: {} }));
    // Two simultaneous visits to the same operation must keep their own decisions.
    const [dispatched, denied] = await Promise.all([client.app(vehicles, { token: admin }), read()]);
    await step('dispatched', dispatched);
    await step('denied', denied);
    seen.foreign = await send(access + '/effective', { ...target, resource: { ...target.resource, householdId: 'elsewhere' } });
    await step('simulated', await send(explorer + '/explain', { operationId: seen.operationId, variant: '', params: {}, roleId: 'mechanic' }));
    const [, one] = Object.entries(paths).find(([path, item]) => path.startsWith('/api/v1/automotive/') && path.includes('{') && item.delete);
    seen.named = await send(explorer + '/explain', { operationId: one.delete['x-dayside-iam'].registeredOperationId ?? one.delete.operationId, variant: '', params: {} });
    // A mandatory limit stands above the owner's role and above a personal exception. Only this
    // installation's disposable copy names it, and it is taken out again.
    const rules = join(house.dataDir, 'household/auth/access.yml'), granted = readFileSync(rules, 'utf8');
    const denial = yaml.load(granted);
    denial.grants = [...denial.grants ?? [], { id: 'limit.automotive', action: 'automotive.read', scope: 'household',
      effect: 'deny', mandatory: true, grantee: { kind: 'person', id: 'admin' } }, { id: 'exception.automotive', action: 'automotive.read',
      scope: 'household', effect: 'allow', mandatory: false, grantee: { kind: 'person', id: 'admin' } }];
    try {
      writeFileSync(rules, yaml.dump(denial));
      seen.deniedMatrix = await send(access + '/effective', target);
      seen.deniedCatalog = await client.app(explorer + '/catalog', { token: admin });
      seen.deniedExplain = await send(explorer + '/explain', { operationId: seen.operationId, variant: '', params: {} });
      await step('mandatory', await client.app(vehicles, { token: admin }));
    } finally { writeFileSync(rules, granted); }
    await step('mandatoryLifted', await client.app(vehicles, { token: admin }));
    await change({ kind: 'assign', assignment: { id: 'm1', roleId: 'mechanic', subject: { kind: 'person', id: 'parent' }, resource: null } });
    await step('allowed', await read());
    // An earlier allow cannot substitute for reading the policy on the next
    // request. Corrupt only this installation's disposable copy.
    const policy = join(house.dataDir, 'household/auth/access.yml');
    const saved = readFileSync(policy);
    let failed;
    try {
      writeFileSync(policy, 'schema: [\n');
      failed = await read();
    } finally { writeFileSync(policy, saved); }
    await step('unavailable', failed);
    await step('evaluatedAgain', await read());
    await change({ kind: 'revoke', assignmentId: 'm1' });
    await step('revoked', await read());

    // The audit store goes away: a file sits where its folder was.
    const store = join(house.dataDir, 'system/auth/audit');
    const candidate = { kind: 'saveRole', role: { id: 'late', name: 'Late', direct: ['automotive.read'], parents: [] } };
    const prepared = await prepare(candidate), before = readFileSync(policy, 'utf8');
    renameSync(store, store + '.away');
    writeFileSync(store, '');
    let refused;
    try { refused = await send(access + '/activate', prepared); }
    finally { renameSync(store, store + '.blocked'); renameSync(store + '.away', store); }
    seen.unchanged = readFileSync(policy, 'utf8') === before;
    await step('outage', refused);
    await step('recovered', await change(candidate));
  });
  // Reuse the same stored policy after a cold start and a fresh sign-in.
  await withInstallation(house, async client => {
    const run = client.run(mintRunToken(house, { roles: ['opusDei'], principal: 'suite' }).token);
    const parent = (await run.persona('parent')).body.token;
    if (!parent) throw new Error('The returning member could not sign in');
    await record(run, 'afterRestart', await client.app(vehicles, { token: parent }));
  });
}, 420_000);
afterAll(() => { if (house) removeInstallation(house); });

const outcome = name => seen[name].events.find(entry => entry.event === 'iam.outcome' && entry.data.operationId === seen.operationId)?.data;

it('reports the same decision for the same owner in Admin, Explorer and dispatch', () => {
  expect(seen.choices).toEqual([{ type: 'router', id: 'automotive', label: 'automotive' }]);
  expect(seen.matrix.status).toBe(200);
  expect(seen.explained.response.status).toBe(200);
  expect(seen.dispatched.response.status).toBe(200);
  const decision = outcome('dispatched');
  expect(decision).toMatchObject({ operationId: seen.operationId, effect: 'allow', mode: 'live', policyRevision: seen.revision });
  const expected = { effect: decision.effect, reason: decision.reason, policyRevision: seen.revision };
  expect(seen.matrix.body).toMatchObject({ ...expected, conditional: false });
  expect(seen.explained.response.body).toMatchObject({ ...expected, conditional: false, mode: 'simulation' });
  expect(outcome('explained')).toMatchObject({ ...expected, mode: 'simulation', catalogVersion: decision.catalogVersion });
  expect(seen.foreign.status).toBe(403);
});

it('refuses the same denied owner in Admin, Explorer and dispatch', () => {
  const decision = outcome('mandatory');
  expect(seen.mandatory.response.status).toBe(403);
  expect(decision).toMatchObject({ operationId: seen.operationId, effect: 'deny', mode: 'live', policyRevision: seen.revision });
  expect(seen.deniedMatrix.status).toBe(200);
  expect(seen.deniedMatrix.body).toMatchObject({ effect: 'deny', reason: decision.reason, policyRevision: seen.revision, conditional: false,
    mandatoryLimits: [{ id: 'limit.automotive', effect: 'deny' }] });
  // Explorer does not describe an operation its caller is denied.
  expect(seen.deniedCatalog.status).toBe(200);
  expect(seen.deniedCatalog.body.openApi.paths[vehicles]).toBeUndefined();
  expect(seen.deniedExplain.status).toBe(404);
  expect(seen.mandatoryLifted.response.status).toBe(200);
});

function checkOwnerCatalog(state, { expected, listed, eligible }) {
  checkDocuments(expected, listed);
  const health = [['/healthz', 'platform.health.root'], ['/api/v1/health/live', 'platform.health.live']];
  for (const [path, id] of health) {
    expect(listed).toContainEqual(['*', path, '', id, null, 'public', null]);
  }
  if (process.env.DAYSIDE_EXPLORER_COUNTS === '1') {
    const counts = rows => new Set(rows.map(row => JSON.stringify(row.slice(0, 2)))).size + '/' + rows.length;
    const publicHealth = listed.filter(row => health.some(([path, id]) => row[1] === path && row[3] === id));
    console.info(`Explorer ${state} documents/variants eligible ${counts(expected)} listed ${counts(listed)} health ${counts(publicHealth)} device ${counts(eligible)}`);
  }
}

it('lists for the owner every running HTTP operation their household role covers, and nothing else', () => {
  checkOwnerCatalog('starter', seen.starter);
  expect(seen.starter.eligible).toEqual([]);
});

async function checkPermissionCallers(client, token) {
  const catalog = await client.app(access + '/catalog', { token });
  const tree = await client.app(access + '/permission-tree', { token });
  const invalid = new Set();
  function index(response, callers) {
    expect(response.status).toBe(200);
    const rows = response.body?.permissions;
    expect(Array.isArray(rows) && rows.length > 0).toBe(true);
    const byId = new Map();
    for (const row of rows) {
      const id = row?.id;
      if (typeof id !== 'string' || !id.trim()) throw new Error('Permission without an ID');
      const kinds = callers(row);
      if (byId.has(id) || !Array.isArray(kinds) || !kinds.length
          || new Set(kinds).size !== kinds.length || !kinds.every(kind => accessCallerKinds.includes(kind))) {
        invalid.add(id);
        continue;
      }
      byId.set(id, [...kinds].sort().join(','));
    }
    return byId;
  }
  const listed = index(catalog, row => row.callerKinds);
  const conditions = index(tree, row => row.conditions?.callerKinds);
  for (const [id, kinds] of listed) {
    if (conditions.get(id) !== kinds) invalid.add(id);
  }
  expect([...invalid].sort(), 'Permission IDs with missing, duplicate or inconsistent caller kinds').toEqual([]);
}

async function checkPhoneTemplates(client, token, { device, eligible }) {
  const visible = new Set(eligible.map(row => row[5] === 'protected' ? row[6] : null));
  const permissions = device.permissions.filter(permission => permission.resourceType === 'device');
  const phone = permissions.filter(permission => permission.relationship === 'device-owner'
    && permission.scope === 'household' && permission.defaultRoles.includes('owner')
    && permission.callerKinds.includes('account') && permission.surfaces.includes('browser'));
  expect(phone.map(row => row.id).sort()).toEqual(['nfc.tags.map', 'nfc.tags.read', 'nfc.tags.remove', 'nfc.taps.submit']);
  const meeting = permissions.filter(row => row.resolver === 'meeting.device');
  expect(meeting.map(row => row.id).sort()).toEqual(['device.meetings.join', 'device.meetings.read']);
  for (const row of meeting) {
    expect(row.defaultRoles).not.toContain('owner');
    expect(visible.has(row.id)).toBe(false);
  }
  for (const id of ['tablet.escape.request', 'otp.cards.enroll']) {
    expect(permissions.find(row => row.id === id)?.callerKinds).toEqual(['device']);
    expect(visible.has(id)).toBe(false);
  }

  const templates = device.operations.filter(row => phone.some(permission => permission.id === row.action));
  expect(templates).toHaveLength(4);
  for (const { action, operationId, variant } of templates) {
    expect(visible.has(action)).toBe(true);
    const explain = params => client.app(explorer + '/explain', {
      method: 'POST', token, body: { operationId, variant, params },
    });
    const missing = await explain({});
    expect(missing.status).toBe(200);
    expect(missing.body).toMatchObject({ mode: 'simulation', conditional: true, effect: 'deny',
      unmetConditions: expect.arrayContaining(['device', 'verified_resource']) });
    expect(missing.body).not.toHaveProperty('resource');
    const named = await explain({ deviceId: 'absent-phone' });
    expect(named.status).toBe(404);
    expect(named.body).toEqual({ status: 404 });
  }
}

it('lists exactly the eligible owner documents and variants after empty-fleet device review', async () => {
  const reviewed = await createInstallation({ name: 'trace-reviewed', configure: async fixture => {
    await harnessHousehold(fixture);
    reviewEmptyFleet(fixture);
  } });
  try {
    await enforceAccess(reviewed);
    const coverage = await withInstallation(reviewed, async client => {
      const run = client.run(mintRunToken(reviewed, { roles: ['opusDei'], principal: 'suite' }).token);
      const { token } = (await run.persona('admin', { strong: true })).body;
      const result = await ownerCatalog(reviewed, client, token);
      checkOwnerCatalog('reviewed', result);
      await checkPhoneTemplates(client, token, result);
      await checkPermissionCallers(client, token);
      return result;
    });
    const { device, registered, eligible } = coverage;
    const keys = rows => rows.map(row => JSON.stringify([row.operation, row.variant, row.operationId, row.access, row.action])).sort();
    expect(keys(registered)).toEqual(keys(device.operations.filter(row => row.channel === 'http')));
    expect(registered.length).toBeGreaterThan(seen.starter.registered.length);
    expect(eligible.some(row => row[5] === 'public')).toBe(true);
    expect(eligible.some(row => row[5] === 'protected' && row[2])).toBe(true);
    expect(eligible.length).toBeLessThan(registered.length);
  } finally { removeInstallation(reviewed); }
}, 420_000);

it('keeps opposite decisions separate when the same operation is requested concurrently', () => {
  expect(seen.denied.response.headers['x-request-id']).not.toBe(seen.dispatched.response.headers['x-request-id']);
  for (const [name, effect] of [['denied', 'deny'], ['dispatched', 'allow']]) {
    const matching = seen[name].events.filter(entry => entry.data.operationId === seen.operationId);
    expect(new Set(matching.map(entry => entry.event))).toEqual(new Set(['iam.decision', 'iam.outcome']));
    for (const row of matching) expect(row.data).toMatchObject({ mode: 'live', policyRevision: seen.revision, effect });
  }
});

it('answers the simulated, denied, allowed and revoked request as the policy says', () => {
  expect(['simulated', 'denied', 'allowed', 'revoked'].map(name => seen[name].response.status)).toEqual([200, 403, 200, 403]);
  expect(seen.afterRestart.response.status).toBe(403);
  expect(outcome('afterRestart')).toMatchObject({ effect: 'deny', mode: 'live', reason: outcome('revoked').reason });
  expect(outcome('afterRestart').policyRevision).toBeGreaterThanOrEqual(outcome('revoked').policyRevision);
  expect(seen.simulated.response.body).toMatchObject({ mode: 'simulation', effect: 'allow', conditional: false, unmetConditions: [] });
});
it('says what it cannot know yet when an operation names a target', () => {
  expect(seen.named.body).toMatchObject({ mode: 'simulation', effect: 'allow', conditional: true, unmetConditions: ['verified_resource'] });
});
it('finds each one in the log by the request ID the server chose', () => {
  for (const [name, mode, effect] of [['simulated', 'simulation', 'allow'], ['denied', 'live', 'deny'], ['allowed', 'live', 'allow'], ['revoked', 'live', 'deny']]) {
    expect(seen[name].response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    const rows = seen[name].events.filter(entry => entry.data.operationId === seen.operationId);
    expect(new Set(rows.map(entry => entry.event)), name).toEqual(new Set(['iam.decision', 'iam.outcome']));
    for (const { data } of rows) {
      expect(data, name).toMatchObject({ mode, effect, reason: expect.any(String), policyRevision: expect.any(Number), catalogVersion: expect.stringMatching(/^[0-9a-f]{64}$/) });
      expect(data.durationMs).toBeGreaterThanOrEqual(0);
    }
  }
  expect(outcome('revoked').policyRevision).toBeGreaterThan(outcome('allowed').policyRevision);
});
it('keeps what the caller sent out of the log', () => {
  expect(JSON.stringify(Object.values(seen).flatMap(part => part?.events ?? []))).not.toContain(CANARY);
});
it('fails closed when the evaluator loses its policy, alerts, and checks the restored policy again', () => {
  const { response, events } = seen.unavailable;
  expect(response.status).toBe(503);
  expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  expect(outcome('unavailable')).toMatchObject({ effect: 'unavailable', mode: 'live', reason: 'store_unreadable' });
  expect(health(events)).toMatchObject({ exit: 1, alerts: expect.arrayContaining(['unavailable']) });
  const retry = seen.evaluatedAgain;
  expect(retry.response.status).toBe(200);
  expect(retry.response.headers['x-request-id']).not.toBe(response.headers['x-request-id']);
  expect(outcome('evaluatedAgain')).toMatchObject({ mode: 'live', effect: 'allow', policyRevision: outcome('allowed').policyRevision });
  expect(health(retry.events)).toMatchObject({ exit: 0, alerts: [] });
});
it('refuses a policy change while the audit store is out, and raises the alert', () => {
  expect(seen.outage.response.status).toBeGreaterThanOrEqual(400);
  expect(seen.unchanged).toBe(true);
  expect(health(seen.outage.events)).toMatchObject({ exit: 1, alerts: expect.arrayContaining(['audit_failed']) });
});
it('accepts the change once the store is back, with no alert', () => {
  expect(seen.recovered.response.status).toBe(200);
  expect(health([...seen.recovered.events, ...seen.allowed.events, ...seen.denied.events])).toMatchObject({ exit: 0, alerts: [] });
});
