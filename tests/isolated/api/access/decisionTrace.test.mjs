/**
 * One operation followed from the API Explorer to its log lines, on an installed server:
 * simulated, denied, allowed, revoked, then changed while the audit store is out.
 * Reference: __docs/runbooks/iam-observability.md
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { harnessHousehold } from '../../../../scripts/harness/household.mjs';
import { createInstallation, enforceAccess, mintRunToken, removeInstallation, withInstallation } from '../../../../scripts/harness/installations.mjs';

const vehicles = '/api/v1/automotive/service-types', access = '/api/v1/admin/access', explorer = '/api/v1/admin/api-explorer';
const CANARY = 'canary-7f3a';
let house;
const seen = {};

function health(events) {
  const { status, stdout } = spawnSync(process.execPath, ['scripts/access/iam-health.mjs'],
    { input: events.map(event => JSON.stringify(event)).join('\n'), encoding: 'utf8' });
  return { exit: status, ...JSON.parse(stdout) };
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
    const events = async response => (await run.call('GET', 'logs', { event: 'iam' })).body.entries
      .filter(entry => entry.data?.requestId === response.headers['x-request-id']);

    await change({ kind: 'saveRole', role: { id: 'mechanic', name: 'Mechanic', direct: ['automotive.read'], parents: [] } });
    const catalog = await client.app(explorer + '/catalog', { token: admin });
    const operation = catalog.body.openApi.paths[vehicles].get;
    seen.operationId = operation['x-dayside-iam'].registeredOperationId ?? operation.operationId;
    const step = async (name, response) => { seen[name] = { response, events: await events(response) }; };
    await step('simulated', await send(explorer + '/explain', { operationId: seen.operationId, variant: '', params: {}, roleId: 'mechanic' }));
    const [, one] = Object.entries(catalog.body.openApi.paths).find(([path, item]) => path.startsWith('/api/v1/automotive/') && path.includes('{') && item.delete);
    seen.named = await send(explorer + '/explain', { operationId: one.delete['x-dayside-iam'].registeredOperationId ?? one.delete.operationId, variant: '', params: {} });
    await step('denied', await read());
    await change({ kind: 'assign', assignment: { id: 'm1', roleId: 'mechanic', subject: { kind: 'person', id: 'parent' }, resource: null } });
    await step('allowed', await read());
    await change({ kind: 'revoke', assignmentId: 'm1' });
    await step('revoked', await read());

    // The audit store goes away: a file sits where its folder was.
    const store = join(house.dataDir, 'system/auth/audit'), policy = join(house.dataDir, 'household/auth/access.yml');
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
}, 420_000);
afterAll(() => { if (house) removeInstallation(house); });

const outcome = name => seen[name].events.find(entry => entry.event === 'iam.outcome' && entry.data.operationId)?.data;

it('answers the simulated, denied, allowed and revoked request as the policy says', () => {
  expect(['simulated', 'denied', 'allowed', 'revoked'].map(name => seen[name].response.status)).toEqual([200, 403, 200, 403]);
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
it('refuses a policy change while the audit store is out, and raises the alert', () => {
  expect(seen.outage.response.status).toBeGreaterThanOrEqual(400);
  expect(seen.unchanged).toBe(true);
  expect(health(seen.outage.events)).toMatchObject({ exit: 1, alerts: expect.arrayContaining(['audit_failed']) });
});
it('accepts the change once the store is back, with no alert', () => {
  expect(seen.recovered.response.status).toBe(200);
  expect(health([...seen.recovered.events, ...seen.allowed.events, ...seen.denied.events])).toMatchObject({ exit: 0, alerts: [] });
});
