/**
 * The test-harness roles on installed servers: real processes, real files, invented people.
 * Reference: __docs/reference/iam/test-harness.md
 */
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harnessHousehold, JOB } from '../../../../scripts/harness/household.mjs';
import { createInstallation, createRunner, enforceAccess, mintRunToken, removeInstallation, withInstallation } from '../../../../scripts/harness/installations.mjs';
import { call } from '../../../../scripts/harness/client.mjs';
import { withServer } from '../../../../scripts/access/preflight/install.mjs';

const EVENING = '2027-03-01T22:00:00Z';
const REQUEST = 'apr-harness01';
const pendingAt = time => ({ typeId: 'piano.extra-game-time', subjectId: 'kid', deviceId: 'piano', status: 'pending',
  raisedAt: Date.parse(time), expiresAt: Date.parse(time) + 20 * 60_000 });
const calendar = '/api/v1/calendar/events', vehicles = '/api/v1/automotive/service-types', sessions = '/api/v1/auth/sessions';

let one;
const seen = {};

// One long visit. Each part below checks what it left behind, so the servers start once.
beforeAll(async () => {
  one = await createInstallation({ name: 'scenario', configure: harnessHousehold });
  await enforceAccess(one);
  await withInstallation(one, async client => {
    const { token, runId } = mintRunToken(one, { roles: ['opusDei'], principal: 'suite' });
    const run = client.run(token);
    seen.runId = runId;
    await run.clock({ op: 'freeze', to: EVENING });
    const admin = (await run.persona('admin', { strong: true })).body.token, parent = (await run.persona('parent')).body.token;
    seen.child = await run.persona('kid');
    seen.catalog = { admin: await client.app('/api/v1/admin/access/catalog', { token: admin }), parent: await client.app('/api/v1/admin/access/catalog', { token: parent }) };

    // A role made, given and taken away again through the admin screens' own operations,
    // seen by the person it was given to.
    const status = async (path, who) => (await client.app(path, { token: who })).status;
    const access = (path, body) => client.app('/api/v1/admin/access' + path, { method: 'POST', token: admin, body });
    const change = async candidate => {
      const { revision } = (await client.app('/api/v1/admin/access', { token: admin })).body;
      const prepared = await access('/preview', { revision, candidate: { householdId: 'default', ...candidate } });
      return prepared.status === 200 ? { ...prepared, ...await access('/activate', { revision, digest: prepared.body.digest }), affected: prepared.body.changes } : prepared;
    };
    const assignment = { id: 'm1', roleId: 'mechanic', subject: { kind: 'person', id: 'parent' }, resource: null };
    seen.role = { saved: await change({ kind: 'saveRole', role: { id: 'mechanic', name: 'Mechanic', direct: ['automotive.read'], parents: [] } }), before: await status(vehicles, parent) };
    seen.role.toSelf = await change({ kind: 'assign', assignment: { ...assignment, subject: { kind: 'person', id: 'admin' } } });
    seen.role.assigned = await change({ kind: 'assign', assignment });
    seen.role.during = await status(vehicles, parent);
    seen.role.sibling = await status(calendar, parent);
    seen.role.revoked = await change({ kind: 'revoke', assignmentId: 'm1' });
    seen.role.after = await status(vehicles, parent);
    const { body: before } = await run.call('GET', 'state', { machine: 'policy', id: 'default' });
    seen.unknownPermission = await run.call('PUT', 'state', { machine: 'policy', id: 'default', value: { ...before,
      roles: [{ id: 'broken', name: 'Broken', direct: ['no.such.permission'], parents: [] }] } });

    // A request left open late in the evening, then the night goes by.
    const put = (value, raw) => run.call('PUT', 'state', { machine: 'approval', id: REQUEST, value, ...(raw && { raw }) });
    seen.invalid = await put({ ...pendingAt(EVENING), status: 'granted' });
    seen.valid = await put(pendingAt(EVENING));
    seen.elapsed = [(await run.call('GET', 'metrics')).body.elapsedMs];
    seen.night = (await run.clock({ op: 'advance', by: '3 hours' })).body;
    seen.elapsed.push((await run.call('GET', 'metrics')).body.elapsedMs);
    seen.expired = (await run.call('GET', 'state', { machine: 'approval', id: REQUEST })).body;
    seen.nightJob = (await run.call('GET', 'jobs')).body.jobs.find(job => job.id === JOB);
    seen.raw = await put({ ...pendingAt(EVENING), status: 'granted' }, true);

    seen.job = await run.call('POST', 'jobs', { id: JOB });
    seen.notification = await run.call('POST', 'inject', { kind: 'notification', title: 'Hello', body: 'Test', category: 'system', urgency: 'normal' });
    const message = { update_id: 1, message: { message_id: 1, date: 1, chat: { id: 5, type: 'private' }, from: { id: 5, is_bot: false, first_name: 'A' }, text: 'an apple' } };
    seen.webhook = await run.webhook({ bot: 'nutribot', body: message });
    seen.effects = (await run.call('GET', 'effects')).body.entries;
    seen.logs = (await run.call('GET', 'logs', { event: 'scheduler' })).body.entries;

    // Another run in the same house, with one capability.
    const reader = client.run(mintRunToken(one, { roles: ['oculusDei'] }).token);
    seen.reader = [(await reader.call('GET', 'jobs')).status, (await reader.clock({ op: 'freeze' })).status, (await reader.persona('parent')).status];

    // A sign-in that lapses while nobody touches it.
    const late = (await run.persona('parent')).body.token;
    seen.lapse = [(await client.app(sessions, { token: late })).status];
    await run.clock({ op: 'freeze', to: '2038-03-01T00:00:00Z' });
    seen.lapse.push((await client.app(sessions, { token: late })).status);

    // The parent installation permits a second one. Both run now, at different times.
    const { permit } = (await run.call('POST', 'installations', { name: 'second' })).body;
    const runner = createRunner({ parent: one });
    const two = await runner.provision(permit, { configure: harnessHousehold });
    seen.reusedPermit = await runner.provision(permit).catch(error => error.message);
    seen.productionParent = await createRunner({ parent: { ...one, env: { ...one.env, DAYSIDE_ENV: 'production' } } })
      .provision((await run.call('POST', 'installations', { name: 'third' })).body.permit).catch(error => error.message);
    try {
      await withInstallation(two, async other => {
        seen.foreignToken = (await other.run(token).call('GET', 'run')).status;
        const second = other.run(mintRunToken(two, { roles: ['opusDei'] }).token);
        await second.clock({ op: 'freeze', to: '2031-07-09T00:00:00Z' });
        await run.clock({ op: 'freeze', to: EVENING });
        seen.times = [(await run.clock()).body.now, (await second.clock()).body.now];
        seen.secondApproval = await second.call('GET', 'state', { machine: 'approval', id: REQUEST });
      });
    } finally { removeInstallation(two); }
    seen.secondRoot = two.root;

    seen.audit = (await run.call('GET', 'audit')).body.entries;
    const ended = (await run.persona('parent')).body.token;
    seen.ended = [(await client.app(sessions, { token: ended })).status];
    await run.call('DELETE', 'run');
    seen.ended.push((await client.app(sessions, { token: ended })).status, (await run.call('GET', 'run')).status);
    const left = client.run(mintRunToken(one, { roles: ['opusDei'] }).token);
    await left.clock({ op: 'resume' });
    await left.clock({ op: 'set', to: new Date().toISOString() });
    seen.leftToken = (await left.persona('parent')).body.token;
    seen.leftWorks = (await client.app(sessions, { token: seen.leftToken })).status;
    seen.token = token;
  });
}, 420_000);
afterAll(() => { if (one) removeInstallation(one); });

describe('personas', () => {
  it('gives each its own access, by the ordinary rules', () => {
    expect(seen.catalog.admin.status).toBe(200);
    expect(seen.catalog.parent).toMatchObject({ status: 403, body: { code: 'forbidden' } });
    expect(seen.child.status).toBe(403);
  });
  it('sees a role arrive and leave, with nothing else opened', () => {
    const { saved, before, toSelf, assigned, during, sibling, revoked, after } = seen.role;
    expect([saved.status, before, assigned.status, during, revoked.status, after]).toEqual([200, 403, 200, 200, 200, 403]);
    expect(assigned.affected).toContainEqual(expect.objectContaining({ subject: { kind: 'person', id: 'parent' }, action: 'automotive.read' }));
    expect(sibling).toBe(403);
    expect(toSelf.status).toBe(403);
    expect(seen.unknownPermission).toMatchObject({ status: 422, body: { code: 'invalid_state' } });
  });
  it('loses a sign-in that lapsed while the clock moved', () => {
    expect(seen.lapse).toEqual([200, 401]);
  });
});

describe('state and time', () => {
  it('refuses a state the rules cannot reach, unless it is planted raw', () => {
    expect(seen.invalid).toMatchObject({ status: 422, body: { code: 'invalid_state' } });
    expect(seen.valid).toMatchObject({ status: 200, body: { raw: false } });
    expect(seen.raw).toMatchObject({ status: 200, body: { raw: true } });
  });
  it('lets the request expire before midnight and runs the daily job after it, in that order', () => {
    expect(seen.expired.status).toBe('expired');
    expect(seen.night).toMatchObject({ now: '2027-03-02T01:00:00.000Z', report: { errors: [] } });
    const times = seen.night.report.fired.map(row => row.at);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(seen.expired.closedAt).toBeGreaterThanOrEqual(Date.parse('2027-03-01T22:20:00Z'));
    expect(seen.expired.closedAt).toBeLessThan(Date.parse('2027-03-01T22:22:00Z'));
    expect(times).toContain(Date.parse('2027-03-02T00:05:00Z'));
    expect(seen.nightJob.lastRun).toMatch(/^2027-03-0[12]/);
  });
  it('does not move elapsed time', () => {
    expect(seen.elapsed[1] - seen.elapsed[0]).toBeLessThan(60_000);
  });
});

describe('what a run can do', () => {
  it('runs a job, sends a message and reads the logs with only its token', () => {
    expect(seen.job).toMatchObject({ status: 200, body: { id: JOB, status: 'success' } });
    expect(seen.notification.status).toBe(200);
    expect(seen.webhook).toMatchObject({ status: 200, body: { result: { status: 200 } } });
    expect(seen.logs.length).toBeGreaterThan(0);
    expect(seen.logs[0]).toHaveProperty('simulatedTs');
  });
  it('writes down what would have left the machine and delivers none of it', () => {
    expect(seen.effects.length).toBeGreaterThan(0);
    expect(seen.effects.some(row => row.kind === 'notification')).toBe(true);
  });
  it('stops at the roles of the run', () => {
    expect(seen.reader).toEqual([200, 403, 403]);
  });
  it('names the run, both people and the capability in the audit', () => {
    expect(seen.audit.length).toBeGreaterThan(0);
    expect(seen.audit.every(row => row.runId === seen.runId)).toBe(true);
    const text = seen.audit.map(row => JSON.stringify(row));
    expect(text.some(row => row.includes('"suite"') && row.includes('"tempusDei"'))).toBe(true);
    expect(text.some(row => row.includes('"suite"') && row.includes('"parent"'))).toBe(true);
    expect(text.some(row => row.includes('opusDei'))).toBe(false);
  });
  it('ends with the run', () => {
    expect(seen.ended).toEqual([200, 401, 401]);
  });
});

describe('two installations', () => {
  it('builds a second from a single-use permit and removes it', () => {
    expect(seen.reusedPermit).toContain('not valid');
    expect(existsSync(seen.secondRoot)).toBe(false);
  });
  it('shares neither tokens, time nor state between them', () => {
    expect(seen.foreignToken).toBe(401);
    expect(seen.times).toEqual(['2027-03-01T22:00:00.000Z', '2031-07-09T00:00:00.000Z']);
    expect(seen.secondApproval.status).toBe(404);
  });
  it('is never built by a production installation', () => {
    expect(seen.productionParent).toContain('not valid');
  });
});

describe('a production installation', () => {
  it('does not start with harness settings', async () => {
    const exit = await withServer({ ...one.env, DAYSIDE_ENV: 'production' }, async server => {
      if (server.exitCode === null) await once(server, 'exit', { signal: AbortSignal.timeout(60_000) });
      return server.exitCode;
    }, './scripts/harness/outbound.cjs');
    expect(exit).not.toBe(0);
  }, 90_000);

  it('has no harness endpoints and accepts neither a run token nor a persona', async () => {
    const { DAYSIDE_HARNESS_URL, DAYSIDE_HARNESS_KEY_FILE, ...env } = { ...one.env, DAYSIDE_ENV: 'production' };
    const app = (path, token) => call(one.url, { path, host: one.host, token });
    expect(seen.leftWorks).toBe(200);
    await withServer(env, async () => {
      for (const until = Date.now() + 120_000; ;) {
        const live = await app('/api/v1/health/live').catch(() => null);
        if (live?.status === 200) break;
        if (Date.now() > until) throw new Error('The installation did not answer');
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      await expect(call(DAYSIDE_HARNESS_URL, { path: '/v1/run', token: seen.token })).rejects.toThrow('ECONNREFUSED');
      expect((await app('/v1/run', seen.token)).body).not.toHaveProperty('capabilities');
      expect((await app(sessions, seen.token)).status).toBe(401);
      expect((await app(sessions, seen.leftToken)).status).toBe(401);
    }, './scripts/harness/outbound.cjs');
  }, 180_000);
});
