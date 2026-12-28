import { expect, it } from 'vitest';
import { HarnessRuns, isHarnessSession } from './HarnessRuns.mjs';
import { HarnessControl } from './HarnessControl.mjs';
import { expandHarnessRoles, harnessGrants } from '../domain/harnessRoles.mjs';

const START = Date.parse('2026-05-01T12:00:00Z');
function build({ claims = {}, revoked = new Set(), installationId = 'one' } = {}) {
  const time = { real: START, policy: START };
  let ids = 0;
  const token = { kind: 'run', ins: 'one', run: 'run-1', sub: 'runner', roles: ['opusDei'], iat: START / 1000, exp: START / 1000 + 3600, ...claims };
  const runs = new HarnessRuns({
    installationId, householdId: 'home', realNow: () => time.real, clock: () => time.policy, createId: () => 'id-' + ++ids,
    sign: value => value, verify: () => token, revocations: { has: id => revoked.has(id), add: id => revoked.add(id) },
    sessions: { create: row => ({ ...row, expiresAt: time.policy + 3600_000 }) }, credentialRevision: () => 1,
    memberships: { member: (_home, id) => ({ sam: { personId: 'sam', accountId: 'sam-account', active: true, ageClass: 'adult', revision: 1 },
      kid: { personId: 'kid', accountId: null, active: true, ageClass: 'child', revision: 1 } })[id] ?? null },
  });
  return { runs, time, revoked };
}

it('expands the bundle to its seven capabilities, so the audit names the one used', () => {
  expect(expandHarnessRoles(['opusDei'])).toEqual(['oculusDei', 'spiritusDei', 'manusDei', 'incarnatioDei', 'angelusDei', 'tempusDei', 'verbumDei']);
  expect(expandHarnessRoles(['tempusDei'])).toEqual(['tempusDei']);
  expect(expandHarnessRoles(['tempusDei', 'owner'])).toBeNull();
  expect(expandHarnessRoles([])).toBeNull();
});

it('needs every effect of an action covered, and never grants an installation-wide one', () => {
  const permissions = [{ id: 'notes.sync', effects: ['read', 'write'] }];
  const grants = (held, action = { id: 'notes.sync', scope: 'household' }) =>
    harnessGrants({ held, action, permissions, actor: { kind: 'service', id: 'runner' } }).map(row => row.roleId);
  expect(grants(['oculusDei'])).toEqual([]);
  expect(grants(['oculusDei', 'spiritusDei'])).toEqual(['oculusDei', 'spiritusDei']);
  expect(grants(['oculusDei', 'spiritusDei'], { id: 'notes.sync', scope: 'system' })).toEqual([]);
});

it('goes by what an action does, not by the HTTP method in front of it', () => {
  const at = (id, serviceId, effects, operation) => ({ id, serviceId, effects, operations: [{ channel: 'http', operation }] });
  const permissions = [at('notes.search', 'notes', ['read'], 'POST /notes/search'), at('notes.reset', 'notes', ['write'], 'GET /notes/reset')];
  const held = (roles, id) => harnessGrants({ held: roles, action: { id, scope: 'household' }, permissions,
    actor: { kind: 'service', id: 'runner' } }).map(row => row.roleId);
  expect(held(['oculusDei'], 'notes.search')).toEqual(['oculusDei']);
  expect(held(['oculusDei'], 'notes.reset')).toEqual([]);
  expect(held(['spiritusDei'], 'notes.reset')).toEqual(['spiritusDei']);
  // A service that arrives later brings its reads with it, and nothing else.
  expect(held(['oculusDei'], 'laundry.status')).toEqual([]);
  permissions.push(at('laundry.status', 'laundry', ['read'], 'GET /laundry'), at('laundry.start', 'laundry', ['execute'], 'POST /laundry'));
  expect(held(['oculusDei'], 'laundry.status')).toEqual(['oculusDei']);
  expect(held(['oculusDei'], 'laundry.start')).toEqual([]);
});

it.each([
  ['another installation', { ins: 'two' }], ['a run longer than four hours', { exp: START / 1000 + 4 * 3600 + 1 }],
  ['no end', { exp: undefined }], ['an ordinary role', { roles: ['owner'] }], ['a different kind of token', { kind: 'installation' }],
])('refuses a token for %s', (_name, claims) => {
  expect(build({ claims }).runs.authenticate('t')).toBeNull();
});

it('measures a run on the real clock, whichever way the test clock moves', () => {
  const { runs, time } = build();
  const scope = runs.authenticate('t');
  const { session } = runs.assume(scope, { personId: 'sam' });
  time.policy += 30 * 86_400_000;
  expect(runs.admits(session.id)).toBe(true);
  time.policy = START - 86_400_000;
  time.real += 3600_000;
  expect(runs.admits(session.id)).toBe(false);
  expect(runs.authenticate('t')).toBeNull();
});

it('ends the run and its personas when it is revoked', () => {
  const { runs } = build();
  const scope = runs.authenticate('t');
  const { session } = runs.assume(scope, { personId: 'sam' });
  runs.revoke(scope);
  expect(runs.admits(session.id)).toBe(false);
  expect(runs.runFor({ harness: scope })).toBeNull();
  expect(runs.authenticate('t')).toBeNull();
});

it('does not accept a scope it did not make', () => {
  const { runs } = build();
  const scope = runs.authenticate('t');
  expect(runs.runFor({ harness: scope })).toMatchObject({ runId: 'run-1', persona: false });
  expect(runs.runFor({ harness: { ...scope } })).toBeNull();
  expect(runs.runFor({ session: { id: 'harness-made-up' } })).toBeNull();
  expect(isHarnessSession('ordinary-session')).toBe(false);
});

it('signs in adults with an account only, and adds only roles the run holds', () => {
  const { runs } = build({ claims: { roles: ['incarnatioDei', 'oculusDei'] } });
  const scope = runs.authenticate('t');
  expect(runs.assume(scope, { personId: 'kid' })).toBeNull();
  expect(runs.assume(scope, { personId: 'nobody' })).toBeNull();
  expect(runs.assume(scope, { personId: 'sam', elevate: ['spiritusDei'] })).toBeNull();
  const { session } = runs.assume(scope, { personId: 'sam', elevate: ['oculusDei'], strong: true });
  expect(session.authMethod).toBe('passkey');
  expect(runs.runFor({ session })).toMatchObject({ principalId: 'runner', persona: true, held: ['oculusDei'], strong: true });
});

const control = ({ runs, decide = () => {} }) => {
  const written = [];
  const machine = { read: () => null, check: (_id, value) => { if (value.status === 'impossible') throw new Error('no such status'); },
    write: (id, value) => written.push([id, value]) };
  const target = new HarnessControl({ runs, installationId: 'one', householdId: 'home', reader: {}, jobs: {}, functions: {}, inject: {},
    states: { lesson: machine, switch: { ...machine, raw: false }, file: { read: machine.read, write: machine.write } },
    accessService: { async runAuthorized(request, invoke) { decide(request); return invoke(); } } });
  return { written, put: input => target.handle({ token: 't', operation: 'PUT /state', input }), handle: input => target.handle(input) };
};

it('checks a planted state against the rules unless the raw flag is set', async () => {
  const { put, written } = control(build());
  const broken = { machine: 'lesson', id: 'a', value: { status: 'impossible' } };
  expect(await put(broken)).toEqual({ status: 422, body: { code: 'invalid_state', reason: 'no such status' } });
  expect(written).toEqual([]);
  expect(await put({ ...broken, raw: 'yes' })).toMatchObject({ status: 400 });
  expect(await put({ ...broken, raw: true })).toMatchObject({ status: 200, body: { raw: true } });
  expect(written).toEqual([['a', { status: 'impossible' }]]);
  expect(await put({ machine: 'switch', id: 'a', value: {}, raw: true })).toMatchObject({ status: 422, body: { code: 'no_raw_form' } });
  expect(await put({ machine: 'file', id: 'a', value: 'x' })).toMatchObject({ status: 422, body: { code: 'raw_only' } });
});

it('asks the access service for each operation by its own capability', async () => {
  const asked = [];
  const { put, handle } = control({ ...build(), decide: request => {
    asked.push([request.action, request.ctx.actor.id, request.resource.id]);
    throw Object.assign(new Error('no'), { accessDecision: { effect: 'deny' } });
  } });
  expect(await put({ machine: 'lesson', id: 'a', value: {} })).toEqual({ status: 403, body: { code: 'forbidden' } });
  expect(asked).toEqual([['harness.write', 'runner', 'one']]);
  expect(await handle({ token: 't', operation: 'GET /toString', input: {} })).toMatchObject({ status: 404 });
});
