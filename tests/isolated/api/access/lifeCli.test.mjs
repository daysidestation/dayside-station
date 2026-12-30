import { once } from 'node:events';
import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { readContractManifests } from '#composition/access/accessModelSources.mjs';
import { createAccessModel } from '../../../../__capabilities/iam/server/public.mjs';
import { createScopedSessionRouter } from '#api/v1/routers/scopedSessions.mjs';
import { date, lifeFixture } from '../../../_lib/api-contract/lifeFixture.mjs';
import life from '../../../../tools/cli/commands/life.mjs';

// The fixture supplies the bearer identity, independent IAM grants, and isolated
// YAML stores. Mount the real /auth/me response alongside the compiled Life API.
async function cliFixture(onTestFinished) {
  const f = await lifeFixture(onTestFinished);
  // Seeding the two other plans reads their owners before any CLI calls.
  f.reads.length = 0;
  f.result.use('/api/v1/auth', createScopedSessionRouter({
    scopedAuth: {
      appsFor: () => ({ apps: ['life'], stepUpApps: [], policyRevision: 1 }),
      sessionPolicy: () => ({ offlineGraceMs: null }), now: () => 1,
    },
    sessionStore: { resolve: () => f.state.live && { id: 's', expiresAt: 100 } },
  }));
  const server = f.result.listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(() => new Promise(resolve => server.close(resolve)));
  const env = { DSCLI_SESSION_TOKEN: 'fixture', DSCLI_BACKEND_URL: 'http://127.0.0.1:' + server.address().port };
  const audit = [];
  async function run(command, input, { user = f.member.personId, householdId = 'home', failure } = {}) {
    let output = '';
    let errors = '';
    const { exitCode } = await life.run({ positional: command.split(' '), flags: { user } }, {
      env, fetch, householdId, allowWrite: true,
      stdin: Readable.from(input === undefined ? [] : [JSON.stringify(input)]),
      stdout: { write: text => { output += text; } }, stderr: { write: text => { errors += text; } },
      getWriteAuditor: async () => ({ log: item => audit.push(item) }),
    });
    if (failure) {
      expect(exitCode, command).not.toBe(0);
      expect(output).toBe('');
      expect(JSON.parse(errors)).toEqual(typeof failure === 'number' ? { error: 'request_refused', status: failure } : { error: failure });
      return;
    }
    expect(errors, command).toBe('');
    expect(exitCode).toBe(0);
    return JSON.parse(output);
  }
  return { ...f, run, audit };
}

const period = { start: '2025-12-01', end: '2026-01-01', zone: 'UTC' };
const options = { timeout: 60_000 };

it('shows all Life interview actions under Personal → Life in the Admin access model', options, () => {
  const manifests = readContractManifests(['__app_modules/personal/life', '__capabilities/lifelog', 'tools']);
  const model = createAccessModel({ manifests });
  const rows = model.permissionTree().permissions.filter(row => row.serviceId === 'life');
  expect(rows.every(row => row.group === 'personal' && row.path.startsWith('life.'))).toBe(true);
  expect(rows.map(row => row.id).sort()).toEqual([
    'life.history', 'life.write', 'life.reviews.read', 'life.reviews.write',
    ...life.actions.map(action => 'cli.life.' + action),
  ].sort());
  for (const action of life.actions) {
    expect(model.permission('cli.life.' + action).operations).toMatchObject([
      { channel: 'cli', operation: 'dscli life ' + action },
    ]);
  }
});

it('round-trips the signed-in person’s plan, manual check-ins and dated records', options, async ({ onTestFinished }) => {
  const { run, plans, reads, audit } = await cliFixture(onTestFinished);
  expect(await run('context plan')).toEqual({});
  await run('plan create');
  const purpose = { statement: 'Make time for the garden' };
  await run('plan purpose', purpose);
  const tracking = { source: 'manual', days: [1, 4], focus: 'pending' };
  const goal = await run('plan goal', { name: 'Water the pear tree', tracking });
  expect(goal.tracking).toEqual({ ...tracking, checkIns: [] });
  const check = done => run('plan patch goalTracking', { goalId: goal.id, date, done });
  await check(true);
  await check(true);
  const saved = { ...tracking, checkIns: [date] };
  expect((await run('context goal ' + goal.id)).tracking).toEqual(saved);
  expect(await run('context plan')).toMatchObject({ purpose, goals: [{ id: goal.id, tracking: saved }] });
  expect(plans.load('reader').goals[0].tracking).toEqual(saved);
  await check(false);
  expect((await run('context goals')).goals[0].tracking.checkIns).toEqual([]);
  expect((await run('log day ' + date)).sources.calendar[0].summary).toBe('reader calendar');
  expect((await run('log location ' + date)).waypoints[0].placeName).toBe('reader location');
  expect([...new Set(reads.map(([, owner]) => owner))]).toEqual(['reader']);
  expect(JSON.stringify(audit)).not.toMatch(/pear tree|garden/);
});

it('saves a private review turn, rejects stale edits and respects separate read and write grants', options, async ({ onTestFinished }) => {
  const { run, grants, reads, snapshot, audit } = await cliFixture(onTestFinished);
  const { review: { id, revision } } = await run('reflect create', { question: 'What changed in December?', period });
  const memory = ['We planted a pear tree.'];
  const { review } = await run('reflect save', { id, revision, memory });
  expect(review.responses).toMatchObject([{ basis: 'memory', text: memory[0] }]);
  const before = snapshot();
  await run('reflect save', { id, revision, memory: ['Overwritten'] }, { failure: 409 });
  expect(snapshot()).toEqual(before);
  const moments = await run('reflect moments', { id, revision: review.revision });
  expect(moments.ranking).toBe('fallback');
  expect(reads.filter(([kind]) => kind === 'review')).toEqual([['review', 'reader']]);
  const stored = snapshot();
  const read = grants.find(row => row.action === 'life.reviews.read');
  grants.splice(0, grants.length, read);
  await run('context plan', undefined, { failure: 403 });
  expect((await run('reviews load', { id })).review).toEqual(moments.review);
  expect((await run('reviews list')).reviews[0].id).toBe(id);
  await run('reflect save', { id, revision: moments.review.revision, memory: ['Denied'] }, { failure: 403 });
  grants.length = 0;
  await run('reviews load', { id }, { failure: 403 });
  expect(snapshot()).toEqual(stored);
  expect(JSON.stringify(audit)).not.toMatch(/December|pear tree|Overwritten/);
});

it('refuses cross-person and cross-household use even for a guardian, and fails closed on lost access', options, async ({ onTestFinished }) => {
  const { run, member, child, grants, reads, state, snapshot, allowGuardianHistory } = await cliFixture(onTestFinished);
  allowGuardianHistory();
  const before = snapshot();
  const readCount = reads.length;
  const purpose = { statement: 'Should never be saved' };
  for (const user of [child.personId, member.storageKey]) {
    await run('context plan', undefined, { user, failure: 'session_subject_mismatch' });
    await run('plan purpose', purpose, { user, failure: 'session_subject_mismatch' });
  }
  await run('plan purpose', purpose, { householdId: 'foreign', failure: 'session_subject_mismatch' });
  await run('plan purpose', { ...purpose, personId: child.personId }, { failure: 'subject_override_refused' });
  grants.splice(grants.findIndex(row => row.action === 'life.write'), 1);
  await run('plan purpose', purpose, { failure: 403 });
  state.live = false;
  await run('reflect create', { question: 'Should never be asked', period }, { failure: 401 });
  expect(reads).toHaveLength(readCount);
  expect(snapshot()).toEqual(before);
});
