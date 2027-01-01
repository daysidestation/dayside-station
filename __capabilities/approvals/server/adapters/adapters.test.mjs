import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { YamlApprovalStore, CLOSED_KEPT_MS } from './YamlApprovalStore.mjs';
import { YamlApprovalAuditLog } from './YamlApprovalAuditLog.mjs';
import { YamlApprovalConfig } from './YamlApprovalConfig.mjs';
import { NotificationServiceApprovalNotifier, approvalActions } from './NotificationServiceApprovalNotifier.mjs';
import { StateGatesGrantPublisher, APPROVALS_PERIOD } from './StateGatesGrantPublisher.mjs';
import { ApprovalActionHandler } from './ApprovalActionHandler.mjs';
import { InjectedApproverDirectory, RandomRequestIds, DeviceTrustProofChallenges } from './householdAdapters.mjs';
import { ApprovalRequest } from '../domain/ApprovalRequest.mjs';
import { HOUSEHOLD, T0, TZ, configDocument, pianoType } from '../domain/fixtures/approvalTypes.mjs';
import { NotificationIntent } from '../../../../__backend/src/2_domains/notification/entities/NotificationIntent.mjs';

const dirs = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'approvals-')); dirs.push(dir); return dir; };
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

const raised = (id = 'apr-0123456789abcdef', nowMs = T0) => ApprovalRequest.raise({
  id, type: pianoType(), subjectId: 'user_3', deviceId: 'piano', item: { contentId: 'piano-game:skyline', label: 'Skyline' }, nowMs,
});

describe('YamlApprovalStore', () => {
  it('round-trips a request and keeps closed ones for 30 days only', async () => {
    const dir = tmp();
    let now = T0;
    const store = new YamlApprovalStore({ basePath: () => path.join(dir, 'state/approvals/requests'), nowMs: () => now });
    const request = raised().markNotified([{ userId: 'user_1', delivered: true }], T0);
    await store.save(request);
    const back = await store.get(request.id);
    expect(back).toEqual(request);
    expect(await store.list()).toHaveLength(1);
    expect(await store.get('apr-ffffffffffffffff')).toBeNull();

    await store.save(request.withdraw(T0));
    now = T0 + CLOSED_KEPT_MS + 1;
    await store.save(raised('apr-1111111111111111', now));
    expect((await store.list()).map((r) => r.id)).toEqual(['apr-1111111111111111']);
  });
});

describe('YamlApprovalStore and a document it cannot trust (DS1)', () => {
  const documents = {
    'requests as a list': 'requests:\n  - typeId: a\n',
    'null requests': 'requests: null\n',
    'no requests key': 'other: 1\n',
    'an empty file': '',
    'malformed YAML': 'requests: [unclosed\n',
    'a record that is not a mapping': 'requests:\n  apr-1: text\n',
  };
  for (const [label, text] of Object.entries(documents)) {
    it(`refuses to save over ${label} and keeps the bytes`, async () => {
      const dir = tmp();
      const file = path.join(dir, 'requests.yml');
      fs.writeFileSync(file, text);
      const store = new YamlApprovalStore({ basePath: () => path.join(dir, 'requests'), nowMs: () => T0 });
      await expect(store.save(raised())).rejects.toThrow(/was not changed/);
      await expect(store.list()).rejects.toThrow(/requests\.yml/);
      expect(fs.readFileSync(file, 'utf8')).toBe(text);
      expect(fs.readdirSync(dir)).toEqual(['requests.yml']);
    });
  }

  it('saves over a valid empty document', async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'requests.yml'), 'requests: {}\n');
    const store = new YamlApprovalStore({ basePath: () => path.join(dir, 'requests'), nowMs: () => T0 });
    await store.save(raised());
    expect(await store.list()).toHaveLength(1);
  });
});

describe('YamlApprovalAuditLog', () => {
  it('appends rows to one file per local day with ISO times', async () => {
    const dir = tmp();
    const log = new YamlApprovalAuditLog({ directory: () => dir, timezone: () => TZ });
    await log.append({ at: T0, verb: 'raise', requestId: 'apr-1', expiresAt: T0 + 60_000 });
    await log.append({ at: T0 + 1000, verb: 'notify', requestId: 'apr-1' });
    const text = fs.readFileSync(path.join(dir, '2026-12-07.yml'), 'utf8');
    expect(text).toContain('verb: raise');
    expect(text).toContain('verb: notify');
    expect(text).toContain(new Date(T0).toISOString());
  });
});

describe('YamlApprovalConfig', () => {
  it('keeps the last valid config when the file turns invalid, naming every YAML path once', () => {
    let document = configDocument();
    const logger = { info: vi.fn(), error: vi.fn() };
    const config = new YamlApprovalConfig({ readConfig: () => document, users: () => HOUSEHOLD.users, devices: () => HOUSEHOLD.devices, logger });
    expect([...config.current().types.keys()]).toEqual(['piano.extra-game-time']);
    document = configDocument({ quorum: 9 });
    expect([...config.current().types.keys()]).toEqual(['piano.extra-game-time']);
    config.current();
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith('approvals.config-invalid', expect.objectContaining({
      code: 'APPROVALS_CONFIG_INVALID', errors: [expect.objectContaining({ path: 'request_types.piano.extra-game-time.quorum' })],
    }));
  });

  it('has no types without a file', () => {
    const config = new YamlApprovalConfig({ readConfig: () => null, users: () => [], devices: () => [] });
    expect(config.current().types.size).toBe(0);
  });
});

describe('NotificationServiceApprovalNotifier', () => {
  it('sends one valid approval card to one device, never through Home Assistant', async () => {
    const sent = [];
    const notifier = new NotificationServiceApprovalNotifier({
      send: async (intent) => { sent.push(intent); return [{ channel: 'push-android', delivered: true }]; },
      dismiss: vi.fn(), broadcast: vi.fn(),
    });
    const request = raised();
    const result = await notifier.notifyApprover({
      request, type: pianoType(), userId: 'user_1', deviceId: 'phone', challenge: { id: 'c-1', nonce: 'x'.repeat(43) }, subjectName: 'Kid Three',
    });
    expect(result).toEqual({ delivered: true, transport: 'push-android' });
    const intent = sent[0];
    expect(intent).toMatchObject({
      category: 'approval', urgency: 'critical', recipient: { username: 'user_1', deviceId: 'phone' },
      presentation: { tag: `approval-${request.id}` },
      metadata: { deliveryRequired: 'push-android' },
      body: 'Kid Three is asking to play piano games: Skyline',
      approval: { requestId: request.id, tier: 'low', nonceId: 'c-1', custom: ['minutes', 'until'], denyMessage: 'optional' },
    });
    expect(intent.actions.map((a) => a.id)).toEqual([
      `APPROVAL_${request.id}_APPROVE`, `APPROVAL_${request.id}_P_15m`, `APPROVAL_${request.id}_P_today`,
      `APPROVAL_${request.id}_TERMS`, `APPROVAL_${request.id}_DENY`,
    ]);
    expect(() => new NotificationIntent(intent)).not.toThrow();
  });

  it('a self-approved request with an item says exactly what it does, not "<parent> is asking"', async () => {
    const sent = [];
    const notifier = new NotificationServiceApprovalNotifier({
      send: async (intent) => { sent.push(intent); return [{ channel: 'push-android', delivered: true }]; }, dismiss: vi.fn(), broadcast: vi.fn(),
    });
    const type = { ...pianoType(), selfApproval: true };
    const request = ApprovalRequest.raise({
      id: 'apr-0123456789abcdef', type: pianoType(), subjectId: 'user_3', deviceId: 'piano', nowMs: T0,
      item: { contentId: 'parent-unlock:piano:user_3:games', label: 'Unlock Games for Kid Three on the piano' },
    });
    await notifier.notifyApprover({ request, type, userId: 'user_1', deviceId: 'phone', challenge: { id: 'c-1', nonce: 'x'.repeat(43) }, subjectName: 'Parent One' });
    expect(sent[0].body).toBe('Unlock Games for Kid Three on the piano');
  });

  it('makes Deny a plain button when the type takes no message', () => {
    const deny = approvalActions(raised(), pianoType({ deny_message: 'off' })).at(-1);
    expect(deny).toMatchObject({ kind: 'button', label: 'Deny' });
  });

  it('dismisses by tag and announces on the approvals topic', async () => {
    const dismiss = vi.fn();
    const broadcast = vi.fn();
    const notifier = new NotificationServiceApprovalNotifier({ send: vi.fn(), dismiss, broadcast });
    await notifier.dismiss({ userId: 'user_1', requestId: 'apr-1' });
    expect(dismiss).toHaveBeenCalledWith({ username: 'user_1', tag: 'approval-apr-1' });
    notifier.announce({ requestId: 'apr-1', typeId: 't', subjectId: 'user_3', deviceId: 'piano', status: 'granted', terms: { minutes: 15 }, validUntil: T0, message: null });
    expect(broadcast).toHaveBeenCalledWith('approvals', expect.objectContaining({ requestId: 'apr-1', type: 't', status: 'granted', validUntil: new Date(T0).toISOString() }));
  });
});

describe('StateGatesGrantPublisher', () => {
  const gates = {
    definitions: [
      { id: 'school.day-complete', expression: { kind: 'claim', claimTypeId: 'school.day.complete', publisherId: 'school' } },
      { id: 'piano.games-allowed', expression: { kind: 'any', children: [
        { kind: 'reference', gateId: 'school.day-complete' },
        { kind: 'claim', claimTypeId: 'approvals.piano-games.granted', publisherId: 'approvals', period: APPROVALS_PERIOD },
      ] } },
    ],
  };
  const entitlements = { definitions: [{ capabilityId: 'piano.games', gateId: 'piano.games-allowed' }, { capabilityId: 'piano.karaoke', gateId: 'school.day-complete' }] };
  const publisher = (observe = vi.fn()) => new StateGatesGrantPublisher({ observe, getGates: async () => gates, getEntitlements: async () => entitlements });

  it('writes one slot per claim and subject with rising revisions', async () => {
    const observe = vi.fn();
    const p = publisher(observe);
    await p.publish({ claimType: 'approvals.piano-games.granted', subjectId: 'user_3', value: true, nowMs: T0, validUntil: T0 + 900_000, actor: { id: 'user_1', roles: ['parent'] }, evidenceRef: 'approval:apr-1' });
    await p.publish({ claimType: 'approvals.piano-games.granted', subjectId: 'user_3', value: false, nowMs: T0 });
    const [first, second] = observe.mock.calls.map(([a]) => a);
    expect(first).toMatchObject({ assertionId: 'approval:approvals.piano-games.granted:user_3', value: true, validUntil: T0 + 900_000, period: APPROVALS_PERIOD, actor: { id: 'user_1', roles: ['parent'] } });
    expect(second.value).toBe(false);
    expect(second.validUntil).toBeUndefined();
    expect(second.sourceRevision).toBeGreaterThan(first.sourceRevision);
  });

  it('says whether the entitlement reads the claim from approvals', async () => {
    const p = publisher();
    expect(await p.refusal({ claimType: 'approvals.piano-games.granted', entitlement: 'piano.games' })).toBeNull();
    expect(await p.refusal({ claimType: 'approvals.piano-games.granted', entitlement: 'piano.karaoke' })).toBe('claim_not_read_by_entitlement');
    expect(await p.refusal({ claimType: 'approvals.other', entitlement: 'piano.games' })).toBe('claim_not_read_by_entitlement');
    expect(await p.refusal({ claimType: 'approvals.piano-games.granted', entitlement: 'nope' })).toBe('entitlement_not_in_policy');
  });
});

describe('ApprovalActionHandler', () => {
  it('claims APPROVAL_ ids, asks the use case for the proof and never decides without an actor', async () => {
    const decide = { proofFor: vi.fn(async () => ({ context: 'approval:decide', subject: 'apr-1', needs: 'device' })), execute: vi.fn(async () => ({ ok: true })) };
    const handler = new ApprovalActionHandler({ decide });
    expect(handler.matches('APPROVAL_apr-1_APPROVE')).toBe(true);
    expect(handler.matches('DONOW_APPROVE_1')).toBe(false);
    const decision = { decision: 'approve', terms: { minutes: 15 }, message: null };
    expect(await handler.requiredProof({ actionId: 'APPROVAL_apr-1_APPROVE', decision }))
      .toEqual({ context: 'approval:decide', subject: 'apr-1', needs: 'device', decision });
    expect(await handler.handle({ actionId: 'APPROVAL_apr-1_APPROVE', decision })).toEqual({ ok: false, code: 'PROOF_REQUIRED' });
    expect(decide.execute).not.toHaveBeenCalled();
  });
});

describe('household adapters', () => {
  it('lists only the devices with an active key of the strength', async () => {
    const directory = new InjectedApproverDirectory({
      devicesOwnedBy: () => ['phone', 'gametab'],
      hasActiveKey: async (deviceId, needs) => deviceId === 'phone' || needs === 'device',
      displayName: (id) => (id === 'user_1' ? 'Parent One' : null),
    });
    expect(await directory.devicesFor('user_1', 'biometric')).toEqual(['phone']);
    expect(await directory.devicesFor('user_1', 'device')).toEqual(['phone', 'gametab']);
    expect(directory.displayName('user_1')).toBe('Parent One');
    expect(directory.displayName('user_2')).toBe('user_2');
  });

  it('makes request ids the action ids can carry', () => {
    const ids = new RandomRequestIds();
    const id = ids.next();
    expect(id).toMatch(/^apr-[a-z0-9]{16}$/);
    expect(ids.next()).not.toBe(id);
  });

  it('issues approval:decide challenges for the request', () => {
    const issueChallenge = vi.fn(() => ({ ok: true, challenge: { id: 'c-1', nonce: 'n', expiresAt: 'x' } }));
    const challenges = new DeviceTrustProofChallenges({ issueChallenge });
    expect(challenges.issue({ deviceId: 'phone', subject: 'apr-1', ttlMs: 1200000.4 })).toEqual({ id: 'c-1', nonce: 'n', expiresAt: 'x' });
    expect(issueChallenge).toHaveBeenCalledWith({ deviceId: 'phone', context: 'approval:decide', subject: 'apr-1', ttlMs: 1200000 });
    const refused = new DeviceTrustProofChallenges({ issueChallenge: () => ({ ok: false, code: 'TTL_INVALID' }) });
    expect(refused.issue({ deviceId: 'phone', subject: 'apr-1', ttlMs: 1 })).toBeNull();
  });
});
