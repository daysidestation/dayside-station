/**
 * End to end in one process: a kiosk raises a request over HTTP, the card goes
 * to the approver's phone, the phone's signed press comes through the
 * notification action door and device trust, and the grant reaches a real State
 * Gates module, where piano.games turns on for the school day and off again.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync, sign } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApprovalsModule } from './public.mjs';
import { createStateGatesModule } from '../../state-gates/server/composition.mjs';
import { createDeviceTrustModule } from '../../device-trust/server/public.mjs';
import { DeviceKey } from '../../device-trust/server/domain/DeviceKey.mjs';
import { buildProofStatement, decisionDigest } from '../../device-trust/server/domain/ProofStatement.mjs';
import { MemoryKeyStore } from '../../device-trust/server/application/usecases/fixtures/testPorts.mjs';
import { RespondToNotificationAction } from '../../../__backend/src/3_applications/notification/usecases/RespondToNotificationAction.mjs';
import { InboxTokenPushDeviceAuth } from '../../../__backend/src/1_adapters/notification/InboxTokenPushDeviceAuth.mjs';
import { NotificationIntent } from '../../../__backend/src/2_domains/notification/entities/NotificationIntent.mjs';
import { MemoryStore } from './application/usecases/fixtures/fakes.mjs';
import { HOUSEHOLD, configDocument } from './domain/fixtures/approvalTypes.mjs';

const HOME = 'home';
const TZ = 'America/Los_Angeles';
const T0 = Date.parse('2026-12-07T15:00:00-08:00');
const SCHOOL_DAY = {
  kind: 'interval', id: 'school-day:2026-12-07',
  startsAt: Date.parse('2026-12-07T05:00:00-08:00'), endsAt: Date.parse('2026-12-08T03:00:00-08:00'),
};
const SCHOOL = Object.freeze({ service: 'school' });
const APPROVALS = Object.freeze({ service: 'approvals' });
const OWNERS = { phone: 'user_1', phone2: 'user_2' };
const noLog = { debug() {}, info() {}, warn() {}, error() {} };
const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });

const policy = () => ({
  schema: 'dayside.state-gates-policy/v1', policy_revision: 9,
  publishers: { school: { description: 'School' }, approvals: { description: 'Parent approvals' } },
  subject_sets: {},
  claim_types: {
    'school.day.complete': {
      schema_version: 1, value: { type: 'boolean' }, subject_kinds: ['learner'], period_kinds: ['interval'],
      accepted_publishers: ['school'], visibility: 'subscriber', validity: { must_fit_period: true },
    },
    'approvals.piano-games.granted': {
      schema_version: 1, value: { type: 'boolean' }, subject_kinds: ['learner'], period_kinds: ['interval'],
      accepted_publishers: ['approvals'], visibility: 'subscriber',
    },
  },
  gates: {
    'school.day-complete': { schema_version: 1, subject_kinds: ['learner'], period_kinds: ['interval'], expression: { claim: { type: 'school.day.complete', publisher: 'school' } } },
    'piano.games-allowed': {
      schema_version: 1, subject_kinds: ['learner'], period_kinds: ['interval'],
      expression: { any: [
        { reference: { gate: 'school.day-complete' } },
        { claim: { type: 'approvals.piano-games.granted', publisher: 'approvals', period: { kind: 'interval', id: 'approvals-current', startsAt: 0, endsAt: null } } },
      ] },
    },
  },
  entitlements: { 'piano.games': { gate: 'piano.games-allowed', failure_posture: 'fail_closed' } },
});

const phoneKey = () => new DeviceKey({
  deviceId: 'phone', keyId: 'device-1', purpose: 'device', status: 'active',
  publicKeySpki: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
  attestation: { securityLevel: 'StrongBox', verifiedBoot: 'Verified', packageName: 'p', signerDigest: 'd', userAuth: 'none' },
  enrolledAt: '2026-12-07T10:00:00.000Z', confirmedAt: '2026-12-07T10:01:00.000Z', confirmedBy: 'user_1',
});

/** What the phone does with the card: sign the decision against the card's nonce. */
function press(card, decision, { verb = 'APPROVE', deviceId = 'phone' } = {}) {
  const { requestId, nonceId, nonce } = card.approval;
  const signedAt = new Date(Date.now()).toISOString();
  const text = buildProofStatement({
    deviceId: 'phone', keyId: 'device-1', context: 'approval:decide', subject: requestId,
    digest: decisionDigest(decision), nonce, signedAt,
  });
  const signature = sign('sha256', Buffer.from(text, 'utf8'), { key: pair.privateKey, dsaEncoding: 'der' }).toString('base64url');
  return {
    notificationId: card.id ?? 'n-1', actionId: `APPROVAL_${requestId}_${verb}`, reply: decision.message ?? null, username: null,
    deviceId, decision, proof: { keyId: 'device-1', nonceId, signedAt, signature },
  };
}

let dir; let gates; let approvals; let door; let http; let cards; let dismissed; let announced;

beforeEach(async () => {
  vi.useFakeTimers({ now: T0 });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'approvals-e2e-'));
  gates = await createStateGatesModule({
    householdId: HOME, eventBus: { publish: async () => {} },
    configService: {
      getHouseholdPath: () => path.join(dir, 'state-gates/current'),
      reloadHouseholdAppConfig: () => policy(), getHouseholdAppConfig: () => policy(),
      getHouseholdUsers: () => ['user_3'], getHouseholdDevices: () => ({ devices: {} }),
      getHouseholdTimezone: () => TZ, getAllHouseholdIds: () => [],
    },
    clock: { now: () => Date.now() }, logger: noLog, producerPrincipals: { school: SCHOOL, approvals: APPROVALS },
  });
  await gates.ingress.observe(HOME, SCHOOL, {
    assertionId: 'school:day-complete:user_3:2026-12-07', claimTypeId: 'school.day.complete',
    subject: { kind: 'learner', id: 'user_3' }, period: SCHOOL_DAY, value: false,
    sourceRevision: T0, observedAt: T0, validFrom: T0, validUntil: SCHOOL_DAY.endsAt, evidenceRef: 'school-completion:open',
  });
  const trust = createDeviceTrustModule({
    ownerOf: (id) => OWNERS[id] ?? null, checkDeviceToken: () => true, now: () => Date.now(),
    adapters: { keys: new MemoryKeyStore([phoneKey()]) }, logger: noLog,
  });
  cards = []; dismissed = []; announced = [];
  approvals = createApprovalsModule({
    stateGates: {
      observe: (assertion) => gates.ingress.observe(HOME, APPROVALS, assertion),
      getGates: () => gates.administrationOperations.getCurrentGates(HOME),
      getEntitlements: () => gates.administrationOperations.getCurrentEntitlements(HOME),
    },
    notifications: {
      send: async (intent) => { cards.push(new NotificationIntent({ id: `n-${cards.length + 1}`, ...intent })); return [{ channel: 'push-android', delivered: true }]; },
      dismiss: (input) => { dismissed.push(input); return ['phone']; },
    },
    broadcast: (topic, payload) => announced.push({ topic, payload }),
    deviceTrust: { issueChallenge: trust.issueChallenge, hasActiveKey: trust.hasActiveKey },
    devicesOwnedBy: (userId) => Object.keys(OWNERS).filter((id) => OWNERS[id] === userId),
    displayName: (userId) => ({ user_1: 'Parent One', user_3: 'Kid Three' }[userId] ?? null),
    readConfig: () => configDocument(),
    users: () => HOUSEHOLD.users, devices: () => HOUSEHOLD.devices,
    timezone: () => TZ, now: () => Date.now(),
    adapters: { store: new MemoryStore(), audit: { rows: [], async append(row) { this.rows.push(row); } } },
    logger: noLog,
  });
  door = new RespondToNotificationAction({
    deviceAuth: new InboxTokenPushDeviceAuth({ checkToken: () => true, ownerOf: (id) => OWNERS[id] ?? null, deviceProofs: trust, logger: noLog }),
    logger: noLog,
  });
  door.register(approvals.actionHandler);
  http = express().use('/approvals', approvals.router);
  await approvals.start();
});

afterEach(() => {
  approvals.stop();
  gates.dispose();
  vi.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
});

const piano = async () => {
  const { items } = await gates.administrationOperations.getCurrentEntitlements(HOME, { capabilityId: 'piano.games' });
  return items.find((item) => item.subject?.id === 'user_3' && item.period?.id === SCHOOL_DAY.id);
};
const ask = () => request(http).post('/approvals/requests').set('X-Dayside-Device', 'fleet:piano')
  .send({ type: 'piano.extra-game-time', subjectId: 'user_3', item: { contentId: 'piano-game:skyline', label: 'Skyline' } });
const APPROVE_15 = { decision: 'approve', terms: { minutes: 15 }, message: null };

describe('approvals end to end', () => {
  it('reserves tablet.escape for authenticated internal requests', async () => {
    const forged = await request(http).post('/approvals/requests').set('X-Dayside-Device', 'fleet:piano')
      .send({ type: 'tablet.escape', subjectId: 'user_3', item: { label: 'Forged tablet' } });
    expect(forged.status).toBe(403);
    expect(cards).toHaveLength(0);
  });

  it('a signed approval turns piano.games on for 15 minutes and off after', async () => {
    expect(await piano()).toMatchObject({ decision: 'denied', degraded: false });
    const raised = await ask();
    expect(raised.status).toBe(201);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ category: 'approval', recipient: { username: 'user_1', deviceId: 'phone' }, metadata: { deliveryRequired: 'push-android' } });

    expect(await door.execute(press(cards[0], APPROVE_15))).toEqual({ ok: true });
    expect(await piano()).toMatchObject({ decision: 'granted', degraded: false });
    expect((await request(http).get(`/approvals/requests/${raised.body.requestId}`)).body).toMatchObject({ status: 'granted', terms: { minutes: 15 } });
    expect(dismissed).toEqual([{ username: 'user_1', tag: `approval-${raised.body.requestId}` }]);
    expect(announced.at(-1)).toMatchObject({ topic: 'approvals', payload: { requestId: raised.body.requestId, status: 'granted' } });
    expect((await request(http).get('/approvals/grants?subject=user_3')).body.grants).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(15 * 60_000 + 30_000);
    await approvals.tick();
    expect(await piano()).toMatchObject({ decision: 'denied', degraded: false });
    expect((await request(http).get('/approvals/grants?subject=user_3')).body.grants).toEqual([]);
  });

  it('refuses a press from another device and a replayed press', async () => {
    await ask();
    const good = press(cards[0], APPROVE_15);
    expect(await door.execute({ ...good, deviceId: 'phone2' })).toMatchObject({ ok: false, code: 'DEVICE_UNAUTHORIZED', reason: 'KEY_WRONG_DEVICE' });
    expect(await door.execute(good)).toEqual({ ok: true });
    expect(await door.execute(good)).toMatchObject({ ok: false, code: 'DEVICE_UNAUTHORIZED', reason: 'NONCE_USED' });
  });

  it('refuses terms other than the ones signed; the card\'s nonce is spent and nothing is granted', async () => {
    const raised = await ask();
    const tampered = { ...press(cards[0], APPROVE_15), decision: { ...APPROVE_15, terms: { minutes: 60 } } };
    expect(await door.execute(tampered)).toMatchObject({ ok: false, code: 'DEVICE_UNAUTHORIZED', reason: 'SIGNATURE_INVALID' });
    expect((await request(http).get(`/approvals/requests/${raised.body.requestId}`)).body.status).toBe('pending');
    expect(await piano()).toMatchObject({ decision: 'denied' });
  });

  it('a denial with a message keeps piano.games off and tells the kiosk why', async () => {
    const raised = await ask();
    const deny = { decision: 'deny', message: 'Dinner first' };
    expect(await door.execute(press(cards[0], deny, { verb: 'DENY' }))).toEqual({ ok: true });
    expect(await piano()).toMatchObject({ decision: 'denied' });
    expect(announced.at(-1).payload).toMatchObject({ requestId: raised.body.requestId, status: 'denied', message: 'Dinner first' });
  });

  it('an unanswered request expires; a late press is refused', async () => {
    const raised = await ask();
    const late = press(cards[0], APPROVE_15);
    await vi.advanceTimersByTimeAsync(21 * 60_000);
    await approvals.tick();
    expect(announced.at(-1).payload).toMatchObject({ requestId: raised.body.requestId, status: 'expired' });
    expect((await door.execute(late)).ok).toBe(false);
    expect(await piano()).toMatchObject({ decision: 'denied' });
  });

  it('answers the kiosk with codes it can show', async () => {
    expect((await ask()).status).toBe(201);
    expect((await ask()).body).toEqual({ ok: false, code: 'ALREADY_OPEN' });
    const stranger = await request(http).post('/approvals/requests').set('X-Dayside-Device', 'fleet:phone2')
      .send({ type: 'piano.extra-game-time', subjectId: 'user_3' });
    expect(stranger.status).toBe(403);
    expect((await request(http).post('/approvals/requests').set('X-Dayside-Device', 'fleet:piano').send({ type: 'nope', subjectId: 'user_3' })).status).toBe(404);
    expect((await request(http).post('/approvals/requests').send({ type: 'piano.extra-game-time', subjectId: 'user_3' })).status).toBe(400);
    expect((await request(http).get('/approvals/requests/apr-ffffffffffffffff')).status).toBe(404);
  });
});
