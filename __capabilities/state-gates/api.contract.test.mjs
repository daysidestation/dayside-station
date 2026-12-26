import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { routerFixture } from '../../tests/_lib/api-contract/routerFixture.mjs';
import { createAdminStateGatesRouter } from './server/api/admin/state-gates.mjs';
import { createEntitlementsRouter, createStateGatesRouter } from './server/api/state-gates.mjs';
import { ApproverUnlocks } from './server/application/usecases/ApproverUnlocks.mjs';
import { createStateGatesModule } from './server/composition.mjs';

const gates = '/api/v1/state-gates', entitlements = '/api/v1/entitlements', admin = '/api/v1/admin/state-gates', unlock = gates + '/parent-unlock';
// The change journal drops entries by the real clock, so the fixture uses today.
const dayOf = at => new Date(at).toISOString().slice(0, 10), today = dayOf(Date.now()), tomorrow = dayOf(Date.parse(today) + 86_400_000);
const now = Date.parse(today + 'T12:00:00Z'), logger = { debug() {}, info() {}, warn() {}, error() {} };
const fact = { assertionId: 'chores-learner-1', claimTypeId: 'chores.finished', subject: { kind: 'learner', id: 'learner-1' },
  period: { kind: 'local_day', id: today, startsAt: today + 'T00:00:00Z', endsAt: tomorrow + 'T00:00:00Z' }, value: true, sourceRevision: 1, observedAt: today + 'T12:00:00Z', validUntil: tomorrow + 'T00:00:00Z' };
const policy = revision => ({ schema: 'dayside.state-gates-policy/v1', policy_revision: revision, publishers: { 'manual-attestation': { description: 'Parents' } }, subject_sets: {},
  claim_types: { 'chores.finished': { schema_version: 1, value: { type: 'boolean' }, subject_kinds: ['learner'], period_kinds: ['local_day'], accepted_publishers: ['manual-attestation'], visibility: 'subscriber', validity: { must_fit_period: true } } },
  gates: { 'chores.done': { schema_version: 1, subject_kinds: ['learner'], period_kinds: ['local_day'], expression: { claim: { type: 'chores.finished', publisher: 'manual-attestation' } } } },
  entitlements: { 'games.play': { gate: 'chores.done', failure_posture: 'fail_closed' } } });
let root, module;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'state-gates-contract-')); });
afterEach(() => { module?.dispose(); module = null; rmSync(root, { recursive: true, force: true }); });

/**
 * The real State Gates module over a temp folder. The parent-unlock service is real too;
 * its code check, its phone and the claim it publishes are spies, so nothing is unlocked or sent.
 */
const mounted = async ({ installed = policy(1), people } = {}) => {
  const source = { policy: installed }, clock = { t: now }, publish = vi.fn(async () => {}), observe = vi.fn(async () => {});
  const phone = { raise: vi.fn(async () => ({ ok: true, requestId: 'apr-1', expiresAt: clock.t + 120_000 })), withdraw: vi.fn(async () => {}), devicesOwnedBy: () => ['phone-1'],
    keysOf: async deviceId => [{ deviceId, keyId: 'bio-1', purpose: 'biometric', status: 'active', confirmedBy: 'owner', userAuth: 'biometric-per-use', securityLevel: 'StrongBox' }] };
  const verify = vi.fn(async (_home, code, steps) => code === '000000' ? { credentialId: 'app', kind: 'app', step: steps[0], owner: { type: 'role', id: 'parent' } } : null);
  let operations;
  const fixture = await routerFixture({ owner: '__capabilities/state-gates', count: 25, people, owned: row => ['http.state-gates', 'http.entitlements'].includes(row.surfaceId),
    mount: async app => {
      module = await createStateGatesModule({ householdId: 'home', eventBus: { publish }, clock: { now: () => clock.t }, logger,
        configService: { getHouseholdPath: () => join(root, 'current'), reloadHouseholdAppConfig: () => source.policy, getHouseholdAppConfig: () => source.policy, getHouseholdUsers: () => ['learner-1'], getHouseholdDevices: () => ({ devices: {} }), getHouseholdTimezone: () => 'UTC', getAllHouseholdIds: () => ['home'] } });
      const real = module.administrationOperations;
      operations = Object.fromEntries(Object.entries(real).filter(([, value]) => typeof value === 'function').map(([name, value]) => [name, vi.fn(value)]));
      const approverUnlocks = new ApproverUnlocks({ verifier: { isConfigured: async () => true, verify }, observe, phone, now: () => clock.t, logger,
        resolveCodePolicy: async () => ({ requiredRole: 'parent', legacyRole: 'parent', members: new Set(['parent-1']) }),
        directory: { parentIds: async () => ['parent-1'], memberIds: async () => ['parent-1', 'learner-1'], displayName: async () => 'Learner One' } });
      // Sign-in resolves these roles from the membership.
      app.use((req, _res, next) => { if (req.authIdentity) req.roles = req.authIdentity.membership.roles; next(); });
      const { actorFromRequest } = module;
      app.use(gates, createStateGatesRouter({ operations, actorFromRequest, approverUnlocks }));
      app.use(entitlements, createEntitlementsRouter({ operations }));
      app.use(admin, createAdminStateGatesRouter({ operations, actorFromRequest }));
    } });
  return { ...fixture, source, clock, publish, observe, phone, verify, operations };
};
const untouched = operations => { for (const operation of Object.values(operations)) expect(operation).not.toHaveBeenCalled(); };

it('reads gates and entitlements only with each one\'s own grant', async () => {
  const { as, grant, valid, state, operations, source } = await mounted();
  const member = as('member'), day = { subjectKind: 'learner', subjectId: 'learner-1', periodKind: 'local_day', periodId: today };
  const gateReads = [gates, gates + '/chores.done', gates + '/transitions'], entitlementReads = [entitlements, entitlements + '/games.play'];
  for (const path of [...gateReads, ...entitlementReads]) {
    await as(null).get(path).expect(401);
    await member.get(path).expect(403);
  }
  grant('state-gates.write');
  for (const path of gateReads) await member.get(path).expect(403);
  untouched(operations);
  grant('state-gates.read');
  for (const path of entitlementReads) await member.get(path).expect(403);
  grant('entitlements.read');
  expect(valid('get', gates, await member.get(gates).query(day).expect(200)).items).toHaveLength(1);
  expect(valid('get', gates + '/{gateId}', await member.get(gates + '/chores.done').expect(200)).item.evaluation.gateId).toBe('chores.done');
  expect(valid('get', gates + '/{gateId}', await member.get(gates + '/chores.done').query({ subjectId: 'nobody' }).expect(200)).item.evaluation).toBe(null);
  expect(valid('get', gates + '/transitions', await member.get(gates + '/transitions').expect(200)).events.length).toBeGreaterThan(0);
  expect(valid('get', entitlements, await member.get(entitlements).query(day).expect(200)).items).toHaveLength(1);
  expect(valid('get', entitlements + '/{capabilityId}', await member.get(entitlements + '/games.play').expect(200)).item.decision.capabilityId).toBe('games.play');
  for (const path of [...gateReads, ...entitlementReads]) await member.head(path).expect(200);
  valid('get', gates, await member.get(gates).query({ subjectKind: 'person' }).expect(400));
  valid('get', gates + '/{gateId}', await member.get(gates + '/unnamed').expect(400));
  valid('get', gates + '/{gateId}', await member.get(gates + '/chores.missing').expect(404));
  valid('get', gates + '/transitions', await member.get(gates + '/transitions').query({ afterRevision: '99' }).expect(400));
  valid('get', entitlements, await member.get(entitlements).query({ capabilityId: 'games' }).expect(400));
  valid('get', entitlements + '/{capabilityId}', await member.get(entitlements + '/games').expect(400));
  valid('get', entitlements + '/{capabilityId}', await member.get(entitlements + '/games.missing').expect(404));
  operations.replayTransitions.mockRejectedValueOnce(Object.assign(new Error('Replay cursor has expired'), { code: 'CURSOR_EXPIRED', status: 410, details: { oldestAvailableRevision: 5, currentRevision: 9 } }));
  valid('get', gates + '/transitions', await member.get(gates + '/transitions').expect(410));
  expect(source.policy.policy_revision).toBe(1);
  state.current = false;
  for (const path of [...gateReads, ...entitlementReads]) await member.get(path).expect(403);
});

it('reports a household with no usable policy', async () => {
  const { as, grant, valid } = await mounted({ installed: null });
  for (const action of ['state-gates.read', 'entitlements.read']) grant(action);
  grant('state-gates.write', 'admin');
  valid('get', gates, await as('member').get(gates).expect(503));
  valid('get', gates + '/{gateId}', await as('member').get(gates + '/chores.done').expect(503));
  valid('get', entitlements, await as('member').get(entitlements).expect(503));
  valid('get', entitlements + '/{capabilityId}', await as('member').get(entitlements + '/games.play').expect(503));
  valid('post', gates + '/attestations', await as('admin').post(gates + '/attestations').send(fact).expect(503));
});

it('records and retracts statements only with the write grant, for a parent or administrator', async () => {
  const { as, grant, valid, state, operations } = await mounted();
  const path = gates + '/attestations', one = path + '/chores-learner-1', route = path + '/{assertionId}', person = as('admin');
  await as(null).post(path).send(fact).expect(401);
  await as(null).delete(one).send({ sourceRevision: 2 }).expect(401);
  grant('state-gates.read', 'admin');
  await person.post(path).send(fact).expect(403);
  await person.delete(one).send({ sourceRevision: 2 }).expect(403);
  untouched(operations);
  // The write grant alone is not enough: the handler also wants a parent or administrator.
  grant('state-gates.write', 'member');
  expect((await as('member').post(path).send(fact).expect(403)).body.code).toBe('FORBIDDEN');
  grant('state-gates.write', 'admin');
  const decided = async () => (await person.get(gates + '/chores.done').query({ subjectId: 'learner-1' }).expect(200)).body.item.evaluation.state;
  expect(await decided()).not.toBe('satisfied');
  expect(valid('post', path, await person.post(path).send(fact).expect(200)).result).toBe('observed');
  expect(await decided()).toBe('satisfied');
  expect(valid('post', path, await person.post(path).send(fact).expect(200)).result).toBe('idempotent');
  expect(valid('post', path, await person.post(path).send({ ...fact, value: false, sourceRevision: 2 }).expect(200)).result).toBe('corrected');
  valid('post', path, await person.post(path).send(fact).expect(409));
  valid('post', path, await person.post(path).send({ ...fact, assertionId: 'x', claimTypeId: 'chores.missing' }).expect(404));
  valid('post', path, await person.post(path).send({ ...fact, assertionId: 'x', value: 'yes' }).expect(400));
  valid('delete', route, await person.delete(one).send({}).expect(400));
  valid('delete', route, await person.delete(path + '/missing').send({ sourceRevision: 3 }).expect(404));
  valid('delete', route, await person.delete(one).send({ sourceRevision: 1 }).expect(409));
  expect(valid('delete', route, await person.delete(one).send({ sourceRevision: 3 }).expect(200)).result).toBe('retracted');
  state.current = false;
  operations.observeManualAttestation.mockClear();
  await person.post(path).send(fact).expect(403);
  expect(operations.observeManualAttestation).not.toHaveBeenCalled();
});

it('unlocks parent areas, or asks a parent\'s phone, only with the write grant', async () => {
  const { as, grant, valid, state, clock, observe, phone, verify } = await mounted();
  const member = as('member'), target = { subjectId: 'parent-1', deviceId: 'kiosk-1', areas: ['games'] }, ask = { ...target, approverId: 'parent-1' };
  const writes = [[unlock, { ...target, code: '000000' }], [unlock + '/renew', target], [unlock + '/lock', target], [unlock + '/phone', ask]];
  for (const [path, sent] of writes) await as(null).post(path).send(sent).expect(401);
  await as(null).get(unlock).expect(401);
  await as(null).get(unlock + '/phone/apr-1').expect(401);
  await member.get(unlock).expect(403);
  grant('state-gates.read');
  for (const [path, sent] of writes) await member.post(path).send(sent).expect(403);
  expect(verify).not.toHaveBeenCalled();
  expect(observe).not.toHaveBeenCalled();
  expect(phone.raise).not.toHaveBeenCalled();
  grant('state-gates.write');

  expect(valid('get', unlock, await member.get(unlock).expect(200))).not.toHaveProperty('unlock');
  expect(valid('post', unlock, await member.post(unlock).send({ ...target, code: '111111' }).expect(200)).reason).toBe('wrong');
  expect(observe).not.toHaveBeenCalled();
  expect(valid('post', unlock, await member.post(unlock).send({ ...target, code: '000000' }).expect(200)).areas).toEqual(['games']);
  expect(observe).toHaveBeenCalledTimes(1);
  expect(valid('post', unlock, await member.post(unlock).send({ ...target, code: '000000' }).expect(200)).reason).toBe('used');
  valid('post', unlock, await member.post(unlock).send({ ...target, deviceId: '' }).expect(400));
  await member.post(unlock).send({ ...target, subjectId: 'learner-1', code: '000000' }).expect(403);
  expect(valid('get', unlock, await member.get(unlock).query({ deviceId: 'kiosk-1' }).expect(200)).unlock.subjectId).toBe('parent-1');
  await member.head(unlock).expect(200);
  expect(valid('post', unlock + '/renew', await member.post(unlock + '/renew').send(target).expect(200)).ok).toBe(true);
  valid('post', unlock + '/renew', await member.post(unlock + '/renew').send({}).expect(400));
  valid('post', unlock + '/lock', await member.post(unlock + '/lock').send(target).expect(200));
  valid('post', unlock + '/lock', await member.post(unlock + '/lock').send({}).expect(400));
  expect(valid('post', unlock + '/renew', await member.post(unlock + '/renew').send(target).expect(200)).reason).toBe('expired');

  const status = unlock + '/phone/{requestId}', polled = unlock + '/phone/apr-1';
  expect(valid('post', unlock + '/phone', await member.post(unlock + '/phone').send(ask).expect(200)).requestId).toBe('apr-1');
  expect(valid('post', unlock + '/phone', await member.post(unlock + '/phone').send(ask).expect(200)).again).toBe(true);
  expect(phone.raise).toHaveBeenCalledTimes(1);
  expect(valid('post', unlock + '/phone', await member.post(unlock + '/phone').send({ ...ask, areas: ['curfew'] }).expect(200)).reason).toBe('just-asked');
  valid('post', unlock + '/phone', await member.post(unlock + '/phone').send({}).expect(400));
  await member.post(unlock + '/phone').send({ ...ask, approverId: 'learner-1' }).expect(403);
  expect(valid('get', unlock, await member.get(unlock).query({ deviceId: 'kiosk-1' }).expect(200)).asks).toHaveLength(1);
  expect(valid('get', status, await member.get(polled).query({ deviceId: 'kiosk-1' }).expect(200)).state).toBe('pending');
  await member.head(polled).query({ deviceId: 'kiosk-1' }).expect(200);
  // Only the kiosk that asked is told.
  valid('get', status, await member.get(polled).query({ deviceId: 'kiosk-2' }).expect(404));
  clock.t += 121_000;
  expect(valid('get', status, await member.get(polled).query({ deviceId: 'kiosk-1' }).expect(200)).state).toBe('expired');
  phone.raise.mockRejectedValueOnce(new Error('unreachable'));
  valid('post', unlock + '/phone', await member.post(unlock + '/phone').send(ask).expect(503));
  state.current = false;
  observe.mockClear();
  phone.raise.mockClear();
  for (const [path, sent] of writes) await member.post(path).send(sent).expect(403);
  await member.get(unlock).expect(403);
  await member.get(polled).expect(403);
  expect(observe).not.toHaveBeenCalled();
  expect(phone.raise).not.toHaveBeenCalled();
});

it('lets an owner with no second role administer the policy after the route grant', async () => {
  const { as, grant, state } = await mounted({ people: { owner: ['owner'] } });
  state.installationOwner = false;
  const person = as('owner');
  await person.post(admin + '/policy/activate').expect(403);
  grant('admin.state-gates.write', 'owner');
  await person.post(admin + '/policy/activate').expect(200);
  grant('admin.state-gates.read', 'owner');
  await person.get(admin + '/policy').expect(200);
  await person.get(admin + '/assertions').expect(200);
});

it('lets the same owner attest and retract only after the write grant', async () => {
  const { as, grant, state } = await mounted({ people: { owner: ['owner'] } });
  state.installationOwner = false;
  const person = as('owner'), path = gates + '/attestations';
  await person.post(path).send(fact).expect(403);
  grant('state-gates.write', 'owner');
  await person.post(path).send(fact).expect(200);
  await person.delete(path + '/' + fact.assertionId).send({ sourceRevision: 2 }).expect(200);
});

it('administers the policy only for an administrator holding each grant', async () => {
  const { as, grant, valid, state, operations, source } = await mounted();
  const person = as('admin'), activate = admin + '/policy/activate', reads = [admin + '/assertions', admin + '/policy'];
  for (const path of reads) await as(null).get(path).expect(401);
  await as(null).post(activate).expect(401);
  grant('admin.state-gates.read', 'member');
  grant('admin.state-gates.write', 'member');
  for (const path of reads) {
    await as('member').get(path).expect(403);
    await person.get(path).expect(403);
  }
  await as('member').post(activate).expect(403);
  grant('admin.state-gates.read', 'admin');
  await person.post(activate).expect(403);
  untouched(operations);
  grant('state-gates.write', 'admin');
  await person.post(gates + '/attestations').send(fact).expect(200);
  await person.delete(gates + '/attestations/chores-learner-1').send({ sourceRevision: 2 }).expect(200);
  expect(valid('get', reads[0], await person.get(reads[0]).expect(200)).assertions[0]).toMatchObject({ status: 'retracted', actor: { id: 'admin' } });
  expect(valid('get', reads[1], await person.get(reads[1]).expect(200)).active.policyRevision).toBe(1);
  for (const path of reads) await person.head(path).expect(200);
  grant('admin.state-gates.write', 'admin');
  expect(valid('post', activate, await person.post(activate).expect(200)).result).toBe('unchanged');
  source.policy = policy(2);
  expect(valid('post', activate, await person.post(activate).expect(200)).result).toBe('activated');
  source.policy = { ...policy(2), gates: {}, entitlements: {} };
  valid('post', activate, await person.post(activate).expect(409));
  source.policy = { schema: 'other' };
  valid('post', activate, await person.post(activate).expect(400));
  expect(valid('get', reads[1], await person.get(reads[1]).expect(200)).candidateValidation.valid).toBe(false);
  state.current = false;
  operations.activatePolicyGraph.mockClear();
  await person.post(activate).expect(403);
  for (const path of reads) await person.get(path).expect(403);
  expect(operations.activatePolicyGraph).not.toHaveBeenCalled();
});
