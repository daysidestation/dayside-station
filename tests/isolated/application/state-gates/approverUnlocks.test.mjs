/**
 * Parent-locked kiosk areas: a parent unlocks `games` (a parent profile) or
 * `curfew` (anyone) for whoever is selected on one kiosk, with the household
 * admin code or a parent's own phone (its confirmed biometric key); State Gates decides through
 * entitlements piano.parent-games and piano.curfew-lift.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from '../../../_lib/memory-http/request.mjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStateGatesModule } from '../../../../__capabilities/state-gates/server/composition.mjs';
import { YamlSecretsProvider } from '../../../../__backend/src/1_adapters/secrets/YamlSecretsProvider.mjs';
import { householdOtpLoaders } from '../../../../__backend/src/5_composition/modules/stateGates.mjs';
import { INSTALLED_STATE_GATES_POLICY } from '../../../../__backend/src/5_composition/modules/installedStateGatesPolicy.mjs';
import { candidateSteps, lockoutAfter, recordAttempt, emptyGateState, isLockedOut } from '../../../../__capabilities/state-gates/server/domain/index.mjs';
import { TotpApproverCodeVerifier, base32Bytes, totpCode } from '../../../../__capabilities/state-gates/server/adapters/parent-code/TotpApproverCodeVerifier.mjs';
import { isApproverProfile } from '../../../../__capabilities/state-gates/server/adapters/parent-code/ProfileApproverDirectory.mjs';

const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const HOME = 'home';
const T0 = Date.parse('2026-12-10T21:00:10-08:00');
const codeAt = (ms) => totpCode(base32Bytes(RFC_SECRET), Math.floor(ms / 30_000));
const other = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');
const bio = (over = {}) => ({ userId: 'parent_1', deviceId: 'phone_1', keyId: 'bio-key-1', biometric: true, ...over });

describe('the household admin code: the tablet rules, kept exactly', () => {
  it('matches the RFC 6238 vectors, rejects bad secrets, and keeps the lockout ladder', () => {
    const key = base32Bytes(RFC_SECRET);
    expect(totpCode(key, Math.floor(59 / 30))).toBe('287082');
    expect(totpCode(key, Math.floor(1111111109 / 30))).toBe('081804');
    expect(base32Bytes('not base32!')).toBeNull();
    expect(base32Bytes('ABCD')).toBeNull();
    expect([0, 1, 2, 3, 4, 40].map(lockoutAfter)).toEqual([0, 0, 0, 30_000, 60_000, 3_600_000]);
    const now = 30_000 * 100 + 5;
    expect(candidateSteps(now, 100)).toEqual([101]);
    let state = emptyGateState();
    for (let i = 0; i < 3; i += 1) state = recordAttempt(state, { matchedStep: null, nowMs: now }).state;
    expect(isLockedOut(state, now)).toBe(true);
  });

  it('a parent is an owner or has a parent/guardian role', () => {
    expect(isApproverProfile({ type: 'owner' })).toBe(true);
    expect(isApproverProfile({ type: 'family_member', roles: ['guardian'] })).toBe(true);
    expect(isApproverProfile({ type: 'family_member' })).toBe(false);
  });
});

describe('parent-locked areas through a real State Gates module and the installed policy', () => {
  const dirs = [];
  afterEach(() => {
    vi.useRealTimers();
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  async function rig({ personalCard, secret = RFC_SECRET, phoneWired = true, credentials, profile, policy, otp = credentials === undefined ? null : { credentials }, status = null } = {}) {
    vi.useFakeTimers({ now: T0 });
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'parent-unlock-'));
    dirs.push(directory);
    const users = ['parent_1', 'parent_2', 'child_1'];
    const provider = new YamlSecretsProvider(directory);
    if (personalCard) {
      const auth = path.join(directory, 'users/parent_1/auth');
      fs.mkdirSync(auth, { recursive: true });
      fs.writeFileSync(path.join(auth, 'otp.yml'), JSON.stringify({ credentials: [personalCard] }));
    }
    const configService = {
      getUserHouseholdId: () => HOME,
      getUserAuthFresh: (service, user) => provider.readUserAuthFresh(user, service),
      getSecretsStatus: () => status,
      getHouseholdAuth: (service, id) => id === HOME ? ({
        'dayside-android': { placeholders: { tablet_totp_secret: secret } },
        'otp-policy': policy,
        otp,
      })[service] : null,
      getHouseholdPath: (rel) => path.join(directory, rel),
      reloadHouseholdAppConfig: () => null,
      getHouseholdAppConfig: () => null,
      getHouseholdUsers: () => users,
      getHouseholdDevices: () => ({ devices: { piano: {} } }),
      getHouseholdTimezone: () => 'America/Los_Angeles',
      getAllHouseholdIds: () => [],
    };
    const principals = Object.fromEntries(Object.keys(INSTALLED_STATE_GATES_POLICY.publishers)
      .filter((id) => !['parent-code', 'parent-phone'].includes(id)).map((id) => [id, Object.freeze({ service: id })]));
    let seq = 0;
    // Device trust's key summaries (no key material).
    const key = (over) => ({ purpose: 'biometric', status: 'active', confirmedBy: 'owner', userAuth: 'biometric-per-use', securityLevel: 'StrongBox', ...over });
    const keys = [
      key({ deviceId: 'phone_1', keyId: 'device-key-1', purpose: 'device', userAuth: 'none' }),
      key({ deviceId: 'phone_1', keyId: 'bio-key-1' }),
      key({ deviceId: 'phone_1', keyId: 'bio-key-0', status: 'revoked' }),
      key({ deviceId: 'old_phone', keyId: 'old-bio', userAuth: 'other' }),
      key({ deviceId: 'phone_2', keyId: 'bio-key-2', status: 'pending', confirmedBy: null }),
      key({ deviceId: 'spare', keyId: 'spare-bio' }),
    ];
    const phone = {
      raise: vi.fn(async () => ({ ok: true, requestId: `apr-${String(++seq).padStart(12, '0')}`, expiresAt: Date.now() + 120_000 })),
      withdraw: vi.fn(async () => ({ ok: true })),
      // The device file's owners; `spare` has no owner, `phone_2` is the other parent's.
      devicesOwnedBy: (id) => ({ parent_1: ['phone_1', 'old_phone'], parent_2: ['phone_2'] }[id] ?? []),
      keysOf: vi.fn(async (deviceId) => keys.filter((k) => k.deviceId === deviceId)),
    };
    const logs = [];
    const log = (level) => (event, fields) => logs.push([level, event, fields]);
    const logger = { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error'), child() { return this; } };
    const gates = await createStateGatesModule({
      householdId: HOME, eventBus: { publish: vi.fn(async () => {}) }, configService,
      clock: { now: () => Date.now() }, logger, producerPrincipals: principals,
      installedPolicy: INSTALLED_STATE_GATES_POLICY,
      approverCode: {
        ...householdOtpLoaders(configService),
        listUserIds: () => users,
        getProfile: profile ?? ((id) => (id.startsWith('parent') ? { type: 'owner', name: `Parent ${id.slice(-1)}` } : { type: 'family_member', name: `Kid ${id.slice(-1)}` })),
        ...(phoneWired ? { phone } : {}),
      },
    });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.householdId = HOME; req.isLocal = true; next(); });
    app.use('/state-gates', gates.stateGatesRouter);
    app.use('/entitlements', gates.entitlementsRouter);
    const decision = async (capabilityId, subjectId, deviceId = 'piano') => {
      const res = await request(app).get('/entitlements').query({
        capabilityId, subjectKind: 'learner', subjectId, periodKind: 'interval', periodId: `parent-unlock:${deviceId}`,
      });
      return res.body.items.find((item) => item.period?.id === `parent-unlock:${deviceId}`) ?? null;
    };
    const unlock = (body) => request(app).post('/state-gates/parent-unlock').send({ deviceId: 'piano', ...body });
    const lock = (body = {}) => request(app).post('/state-gates/parent-unlock/lock').send({ deviceId: 'piano', ...body });
    const ask = (body) => request(app).post('/state-gates/parent-unlock/phone').send({ deviceId: 'piano', ...body });
    const poll = (requestId, deviceId = 'piano') => request(app).get(`/state-gates/parent-unlock/phone/${requestId}`).query({ deviceId });
    const handoff = (requestId, over = {}) => gates.approverUnlocks.phoneApproved(HOME, {
      requestId, subjectId: 'parent_1', deviceId: 'piano', approver: bio(), ...over,
    });
    return { gates, app, decision, unlock, lock, ask, poll, handoff, logs, phone, keys, key };
  }

  const card = { id: 'personal-card', kind: 'card', owner: { type: 'user', id: 'parent_1' }, enabled: true, secret: 'A'.repeat(32) };
  const appKey = { ...card, id: 'personal-app', kind: 'app', secret: 'B'.repeat(32) };
  const role = { ...appKey, owner: { type: 'role', id: 'parent' } };
  const target = { subjectId: 'child_1', areas: ['curfew'] };
  const otp = (entry) => totpCode(base32Bytes(entry.secret), Math.floor(T0 / 30000));

  it('consumes an admin code once across surfaces', async () => {
    const { gates, unlock, decision } = await rig();
    const input = {deviceId:'tablet', code:codeAt(T0)};
    expect(await gates.approverUnlocks.verifyEscape(HOME,input)).toEqual({ok:true});
    expect(await gates.approverUnlocks.verifyEscape(HOME,input)).toMatchObject({ok:false,reason:'used'});
    expect((await unlock({ ...target, code: input.code })).body.reason).toBe('used');
    for (const device of ['tablet', 'piano']) {
      expect(await decision('piano.parent-games', 'parent_1', device)).toBeNull();
      expect(await decision('piano.curfew-lift', 'child_1', device)).toBeNull();
    }
    gates.dispose();
  });

  it('shares the household lockout', async () => {
    const { gates, unlock, phone } = await rig();
    for (let i=0;i<4;i++) await gates.approverUnlocks.verifyEscape(HOME,{deviceId:'tablet',code:other(codeAt(T0))});
    expect(await gates.approverUnlocks.verifyEscape(HOME,{deviceId:'tablet',code:codeAt(T0)})).toMatchObject({ok:false,lockedOutForMs:30000});
    expect(phone.raise).not.toHaveBeenCalled();
    expect((await unlock({ ...target, code: codeAt(T0) })).body).toMatchObject({ok:false,lockedOutForMs:30000});
    gates.dispose();
  });

  it('rejects a coach credential for escape', async () => {
    const coach = { ...role, owner: { type: 'role', id: 'coach' } };
    const policy = { requiredRole: 'coach', roles: { coach: { profileRoles: ['coach'] } } };
    const { gates } = await rig({ policy, credentials: [coach], profile: () => ({ roles: ['coach'] }) });
    expect((await gates.approverUnlocks.verifyEscape(HOME,{deviceId:'tablet',code:otp(coach)})).ok).toBe(false);
    gates.dispose();
  });

  it('rejects a removed parent for escape', async () => {
    const { gates } = await rig({ credentials: [card], profile: () => null });
    expect((await gates.approverUnlocks.verifyEscape(HOME,{deviceId:'tablet',code:otp(card)})).ok).toBe(false);
    gates.dispose();
  });

  it('accepts a personal parent card for escape', async () => {
    const { gates } = await rig({ credentials: [card] });
    expect((await gates.approverUnlocks.verifyEscape(HOME,{deviceId:'tablet',code:otp(card)})).ok).toBe(true);
    gates.dispose();
  });

  it('refuses escape after the same code unlocked piano', async () => {
    const { gates, unlock } = await rig();
    expect((await unlock({ ...target, code: codeAt(T0) })).body.ok).toBe(true);
    expect(await gates.approverUnlocks.verifyEscape(HOME,{deviceId:'tablet',code:codeAt(T0)})).toMatchObject({ok:false,reason:'used'});
    gates.dispose();
  });

  it.each(['shared app', 'personal card'])('piano Games grants the owner access with a %s', async source => {
    const personalCard = { id: card.id, kind: 'card', enabled: true, secret: card.secret,
      enrollmentStep: Math.floor(T0 / 30000) - 1 };
    const { gates, unlock, decision } = await rig({ personalCard });
    try {
      const code = source === 'shared app' ? codeAt(T0) : otp(card);
      const response = await unlock({ subjectId: 'parent_1', areas: ['games'], code });
      expect(response.body.ok).toBe(true);
      expect(await decision('piano.parent-games', 'parent_1')).toMatchObject({ decision: 'granted' });
      expect(await decision('piano.parent-games', 'child_1')).not.toMatchObject({ decision: 'granted' });
    } finally {
      gates.dispose();
    }
  });

  it('replays are per credential across kiosks, with personal actor only in successful audit', async () => {
    const { gates, unlock, logs } = await rig({ credentials: [card, appKey] });
    for (const code of [otp(card), otp(appKey), codeAt(T0)]) {
      const response = await unlock({ ...target, code, actorId: 'parent_2' });
      expect(response.body.ok).toBe(true);
      expect(response.body).not.toHaveProperty('actorId');
      expect((await unlock({ ...target, code, deviceId: 'other' })).body.reason).toBe('used');
    }
    const audits = logs.filter(([, event]) => event === 'state-gates.parent-unlock.opened');
    expect(audits.map(([, , fields]) => fields.actorId)).toEqual(['parent_1', 'parent_1', undefined]);
    const visible = JSON.stringify([logs, await gates.approverUnlocks.status(HOME)]);
    for (const value of [card.id, card.secret, otp(card), appKey.secret, otp(appKey)]) expect(visible).not.toContain(value);
    gates.dispose();
  });

  it.each(['app', 'card'])('role-owned %s works alone without attributing a user', async kind => {
    const { gates, unlock, logs } = await rig({ secret: null, credentials: [{ ...role, kind }] });
    expect((await unlock({ ...target, code: otp(role), actorId: 'parent_1' })).body.ok).toBe(true);
    expect((await unlock({ ...target, code: otp(role), deviceId: 'other' })).body.reason).toBe('used');
    expect(logs.find(([, event]) => event.endsWith('parent-unlock.opened'))[2]).not.toHaveProperty('actorId');
    gates.dispose();
  });

  it('disabled, missing and demoted owners share the ordinary wrong-code lockout', async () => {
    let current = { roles: ['guardian'] };
    const { gates, unlock } = await rig({ credentials: [card, { ...appKey, enabled: false }],
      profile: id => id === 'parent_1' ? current : null });
    expect((await unlock({ ...target, code: otp(appKey) })).body.reason).toBe('wrong');
    for (current of [null, { roles: [] }]) {
      expect((await unlock({ ...target, code: otp(card) })).body.reason).toBe('wrong');
    }
    expect((await unlock({ ...target, code: codeAt(T0) })).body.reason).toBe('locked');
    gates.dispose();
  });

  it('checks current roles on every use and never resolves by display name', async () => {
    let profile = { roles: ['parent'], name: 'Original' };
    const { gates, unlock } = await rig({ credentials: [card, appKey], profile: id => id === 'parent_1' ? profile : null });
    profile.name = 'Renamed';
    expect((await unlock({ ...target, code: otp(card) })).body.ok).toBe(true);
    profile = { roles: [] };
    expect((await unlock({ ...target, code: otp(appKey) })).body.reason).toBe('wrong');
    gates.dispose();
  });

  it('rejects invalid sets, including equivalent keys, without exposing config', async () => {
    for (const credentials of [null, {}, [{ ...card, enabled: undefined }], [{ ...card, owner: { type: 'other', id: 'parent' } }], [{ ...card, kind: 'other' }],
      [{ ...card, secret: 'invalid!' }], [{ ...card, secret: 'C'.repeat(17) }], [{ ...card, secret: 'C'.repeat(16) + '=C' }], [{ ...card, secret: RFC_SECRET.toLowerCase() }],
      [card, { ...appKey, id: card.id }], [card, { ...appKey, secret: card.secret }],
      [{ ...card, id: 'tablet_totp_secret' }], Array.from({ length: 33 }, (_, i) => ({ ...card, id: String(i), enabled: false, secret: null }))]) {
      const verifier = new TotpApproverCodeVerifier({ loadSecret: () => RFC_SECRET, loadCredentials: () => credentials });
      expect(await verifier.isConfigured(HOME, 'parent')).toBe(false);
    }
  });

  it('returns only the scoped proof, refusing ambiguous matches', async () => {
    const verifier = new TotpApproverCodeVerifier({ loadSecret: () => null, loadCredentials: id => id === HOME ? [card] : [] });
    const steps = candidateSteps(T0);
    expect(await verifier.verify(HOME, otp(card), steps)).toEqual({ credentialId: card.id, kind: card.kind, owner: card.owner, step: steps[1] });
    expect(await verifier.verify('other', otp(card), steps)).toBeNull();
    // Synthetic pair with equal six-digit output at T0.
    const first = { ...card, secret: 'SR'.padStart(32, 'A') };
    const second = { ...appKey, secret: 'XXU'.padStart(32, 'A') };
    expect(otp(first)).toEqual(otp(second));
    const collision = new TotpApproverCodeVerifier({ loadSecret: () => null, loadCredentials: () => [first, second] });
    expect(await collision.isConfigured(HOME)).toBe(true);
    expect(await collision.verify(HOME, otp(first), steps)).toBeNull();
  });

  it.each(['app', 'card'])('a custom gate accepts a matching role-owned %s and rejects other roles', async kind => {
    const coach = { ...role, kind, owner: { type: 'role', id: 'coach' } };
    const policy = { requiredRole: 'coach', roles: { coach: { profileRoles: ['coach'] } } };
    const { gates, unlock } = await rig({ policy, credentials: [coach, card],
      profile: id => id === 'parent_1' ? { roles: ['coach'] } : null });
    expect((await unlock({ ...target, code: codeAt(T0) })).body.reason).toBe('wrong');
    for (const entry of [coach, card]) expect((await unlock({ ...target, code: otp(entry) })).body.ok).toBe(true);
    gates.dispose();
    const otherGate = await rig({ credentials: [coach] });
    expect((await otherGate.unlock({ ...target, code: otp(coach) })).body.reason).toBe('wrong');
    otherGate.gates.dispose();
  });

  it('invalid policies and ineligible-only sets are unavailable', async () => {
    for (const options of [{ policy: {} }, { policy: { requiredRole: 'parent', typo: true } }, { policy: { requiredRole: 'unknown' } }, { policy: { roles: [] } },
      { profile: () => ({ type: 'owner', active: false }) }, { profile: () => ({ type: 'owner', householdId: 'other' }) },
      { credentials: [{ ...card, owner: { type: 'user', id: 'parent_missing' } }] }]) {
      const { gates } = await rig({ secret: null, credentials: [card], ...options });
      expect((await gates.approverUnlocks.status(HOME)).configured).toBe(false);
      gates.dispose();
    }
  });

  it('retired credentials can omit the seed', async () => {
    const { gates, unlock } = await rig({ credentials: [{ ...card, enabled: false, secret: undefined }] });
    expect((await unlock({ ...target, code: codeAt(T0) })).body.ok).toBe(true);
    gates.dispose();
  });

  it('rejects malformed private OTP envelopes even with a valid legacy code', async () => {
    for (const otp of [{ credential: [card] }, [card], {}, { credentials: null }, { credentials: {} }]) {
      const { gates, unlock } = await rig({ otp });
      expect((await gates.approverUnlocks.status(HOME)).configured).toBe(false);
      expect((await unlock({ ...target, code: codeAt(T0) })).status).toBe(503);
      gates.dispose();
    }
  });

  it('cannot fall back to shipped roles during a secrets outage, and recovers when ready', async () => {
    const status = { state: 'unavailable' };
    const { gates, unlock } = await rig({ status, policy: null });
    expect((await gates.approverUnlocks.status(HOME)).configured).toBe(false);
    expect((await unlock({ ...target, code: codeAt(T0) })).status).toBe(503);
    status.state = 'ready';
    status.lastCause = 'timeout';
    expect((await unlock({ ...target, code: codeAt(T0) })).status).toBe(503);
    status.lastCause = null;
    expect((await unlock({ ...target, code: codeAt(T0) })).body.ok).toBe(true);
    gates.dispose();
  });

  it('activates the installed graph with both areas', async () => {
    const { gates } = await rig();
    const { definitions } = await gates.administrationOperations.getCurrentEntitlements(HOME);
    expect(definitions.find((d) => d.capabilityId === 'piano.parent-games')).toMatchObject({ gateId: 'parent.games-unlocked', failurePosture: 'fail_closed' });
    expect(definitions.find((d) => d.capabilityId === 'piano.curfew-lift')).toMatchObject({ gateId: 'parent.curfew-lifted', failurePosture: 'fail_closed' });
    expect(definitions.find((d) => d.capabilityId === 'piano.parent-karaoke')).toMatchObject({ gateId: 'parent.karaoke-unlocked', failurePosture: 'fail_closed' });
    expect(definitions.find((d) => d.capabilityId === 'piano.adult-profile')).toBeUndefined();
    gates.dispose();
  });

  it('the code opens karaoke on a parent\'s profile for that kiosk only; a child never gets the karaoke area', async () => {
    const { gates, decision, unlock } = await rig();
    expect((await unlock({ subjectId: 'child_1', areas: ['karaoke'], code: codeAt(T0) })).status).toBe(403);
    expect((await decision('piano.parent-karaoke', 'child_1'))?.decision ?? 'none').not.toBe('granted');
    const opened = await unlock({ subjectId: 'parent_1', areas: ['karaoke', 'games', 'curfew'], code: codeAt(T0) });
    expect(opened.body).toMatchObject({ ok: true, areas: ['karaoke', 'games', 'curfew'] });
    expect(await decision('piano.parent-karaoke', 'parent_1')).toMatchObject({ decision: 'granted', basisState: 'satisfied' });
    expect(await decision('piano.parent-karaoke', 'parent_1', 'other-kiosk')).toBeNull();
    vi.setSystemTime(T0 + 300_001);
    await gates.administrationOperations.evaluateGates(HOME, 'validity_boundary');
    expect(await decision('piano.parent-karaoke', 'parent_1')).toMatchObject({ decision: 'denied' });
    gates.dispose();
  });

  it('the code allows a recording for whoever is selected, and nothing else', async () => {
    const { gates, decision, unlock } = await rig();
    expect((await decision('piano.parent-recorder', 'child_1'))?.decision ?? 'none').not.toBe('granted');
    const opened = await unlock({ subjectId: 'child_1', areas: ['recorder'], code: codeAt(T0) });
    expect(opened.body).toMatchObject({ ok: true, areas: ['recorder'] });
    expect(await decision('piano.parent-recorder', 'child_1')).toMatchObject({ decision: 'granted', basisState: 'satisfied' });
    expect(await decision('piano.parent-recorder', 'child_1', 'other-kiosk')).toBeNull();
    expect((await decision('piano.curfew-lift', 'child_1'))?.decision ?? 'none').not.toBe('granted');
    gates.dispose();
  });

  it('the code unlocks a parent profile\'s games (and curfew) on that kiosk only, and runs out', async () => {
    const { gates, decision, unlock, logs } = await rig();
    const code = codeAt(T0);
    const opened = await unlock({ subjectId: 'parent_1', areas: ['games', 'curfew'], code });
    expect(opened.body).toEqual({ ok: true, validUntil: T0 + 300_000, areas: ['games', 'curfew'], capUntil: T0 + 3_600_000, capForMs: 3_600_000 });
    expect(JSON.stringify(logs)).not.toContain(code);
    expect(JSON.stringify(logs)).not.toContain(RFC_SECRET);
    expect(await decision('piano.parent-games', 'parent_1')).toMatchObject({ decision: 'granted', basisState: 'satisfied' });
    expect(await decision('piano.curfew-lift', 'parent_1')).toMatchObject({ decision: 'granted' });
    expect(await decision('piano.parent-games', 'parent_1', 'other-kiosk')).toBeNull();
    expect(await decision('piano.parent-games', 'parent_2')).toBeNull();
    vi.setSystemTime(T0 + 300_001);
    await gates.administrationOperations.evaluateGates(HOME, 'validity_boundary');
    expect(await decision('piano.parent-games', 'parent_1')).toMatchObject({ decision: 'denied' });
    gates.dispose();
  });

  it('a parent lifts the curfew for a child; games is never a child\'s area; a code works once', async () => {
    const { gates, decision, unlock } = await rig();
    expect((await unlock({ subjectId: 'child_1', areas: ['games'], code: codeAt(T0) })).status).toBe(403);
    const lifted = await unlock({ subjectId: 'child_1', areas: ['curfew'], code: codeAt(T0) });
    expect(lifted.body).toMatchObject({ ok: true, areas: ['curfew'] });
    expect(await decision('piano.curfew-lift', 'child_1')).toMatchObject({ decision: 'granted' });
    expect((await decision('piano.parent-games', 'child_1'))?.decision ?? 'none').not.toBe('granted');
    expect((await unlock({ subjectId: 'parent_1', areas: ['games'], code: codeAt(T0) })).body).toEqual({ ok: false, reason: 'used' });
    expect((await unlock({ subjectId: 'stranger', areas: ['curfew'], code: '123456' })).status).toBe(403);
    gates.dispose();
  });

  it('lock re-locks everything on the kiosk at once; a new user\'s unlock locks the last one\'s', async () => {
    const { gates, decision, unlock, lock } = await rig();
    await unlock({ subjectId: 'child_1', areas: ['curfew'], code: codeAt(T0) });
    vi.setSystemTime(T0 + 30_000);
    await unlock({ subjectId: 'parent_1', areas: ['games', 'curfew'], code: codeAt(T0 + 30_000) });
    expect(await decision('piano.curfew-lift', 'child_1')).toMatchObject({ decision: 'denied', basisState: 'unsatisfied' });
    expect((await lock()).body).toEqual({ ok: true });
    expect(await decision('piano.parent-games', 'parent_1')).toMatchObject({ decision: 'denied', basisState: 'unsatisfied' });
    expect(await decision('piano.curfew-lift', 'parent_1')).toMatchObject({ decision: 'denied', basisState: 'unsatisfied' });
    expect(await gates.approverUnlocks.renew(HOME, { deviceId: 'piano' })).toEqual({ ok: false, reason: 'expired' });
    gates.dispose();
  });

  it('wrong codes lock out across kiosks; an unset secret is a 503', async () => {
    const { gates, unlock } = await rig();
    for (let i = 0; i < 3; i += 1) await unlock({ subjectId: 'child_1', areas: ['curfew'], code: other(codeAt(T0)) });
    const locked = await unlock({ deviceId: 'other-kiosk', subjectId: 'child_1', areas: ['curfew'], code: codeAt(T0) });
    expect(locked.body).toMatchObject({ ok: false, reason: 'locked' });
    gates.dispose();
    const unset = await rig({ secret: null });
    expect((await unset.unlock({ subjectId: 'child_1', areas: ['curfew'], code: '123456' })).status).toBe(503);
    unset.gates.dispose();
  });

  it('a parent\'s own phone with a confirmed biometric key is ready at once: no setup, no code first', async () => {
    const { gates, app, ask, handoff, decision } = await rig();
    // parent_2's only key is pending (unconfirmed): code only.
    expect((await request(app).get('/state-gates/parent-unlock')).body.phones).toEqual({ parent_1: 'ready', parent_2: 'none' });
    expect((await ask({ approverId: 'parent_2', subjectId: 'child_1', areas: ['curfew'] })).body).toEqual({ ok: false, reason: 'no-phone' });
    const asked = await ask({ approverId: 'parent_1', subjectId: 'child_1', areas: ['curfew'] });
    expect(asked.body).toMatchObject({ ok: true });
    expect(await handoff(asked.body.requestId)).toEqual({ ok: true });
    expect(await decision('piano.curfew-lift', 'child_1')).toMatchObject({ decision: 'granted' });
    gates.dispose();
  });

  it('only that parent, biometric, on their own phone with its active confirmed per-use key, once', async () => {
    const { gates, app, decision, ask, poll, handoff, keys, key } = await rig();
    expect((await ask({ approverId: 'child_1', subjectId: 'child_1', areas: ['curfew'] })).status).toBe(403);
    const asked = await ask({ approverId: 'parent_1', subjectId: 'child_1', areas: ['curfew'] });
    expect((await poll(asked.body.requestId)).body).toEqual({ state: 'pending' });
    expect((await poll(asked.body.requestId, 'other-kiosk')).status).toBe(404);
    expect(await handoff(asked.body.requestId, { approver: bio({ biometric: false }) })).toEqual({ ok: false, reason: 'not-the-parent' });
    expect(await handoff(asked.body.requestId)).toEqual({ ok: false, reason: 'used' });
    // Not their phone's qualifying key: a revoked key, a key that is not per-use,
    // the device-only key, the other parent's phone, a device with no owner.
    for (const approver of [
      bio({ keyId: 'bio-key-0' }), bio({ deviceId: 'old_phone', keyId: 'old-bio' }), bio({ keyId: 'device-key-1' }),
      bio({ deviceId: 'phone_2', keyId: 'bio-key-2' }), bio({ deviceId: 'spare', keyId: 'spare-bio' }),
    ]) {
      const again = await ask({ approverId: 'parent_1', subjectId: 'child_1', areas: ['curfew'] });
      expect(await handoff(again.body.requestId, { approver })).toEqual({ ok: false, reason: 'not-their-phone' });
    }
    const third = await ask({ approverId: 'parent_1', subjectId: 'child_1', areas: ['curfew'] });
    expect(await handoff(third.body.requestId, { deviceId: 'other-kiosk' })).toEqual({ ok: false, reason: 'mismatch' });
    // Revoked between the ask and the answer: refused, and the phone is no longer offered.
    const fourth = await ask({ approverId: 'parent_1', subjectId: 'child_1', areas: ['curfew'] });
    keys[1] = key({ deviceId: 'phone_1', keyId: 'bio-key-1', status: 'revoked' });
    expect(await handoff(fourth.body.requestId)).toEqual({ ok: false, reason: 'not-their-phone' });
    expect((await request(app).get('/state-gates/parent-unlock')).body.phones.parent_1).toBe('none');
    // A newly confirmed key on the same phone works with no other step.
    keys.push(key({ deviceId: 'phone_1', keyId: 'bio-key-3' }));
    const fifth = await ask({ approverId: 'parent_1', subjectId: 'child_1', areas: ['curfew'] });
    expect(await handoff(fifth.body.requestId, { approver: bio({ keyId: 'bio-key-3' }) })).toEqual({ ok: true });
    expect((await poll(fifth.body.requestId)).body).toMatchObject({ state: 'open' });
    expect(await decision('piano.curfew-lift', 'child_1')).toMatchObject({ decision: 'granted' });

    const late = await ask({ approverId: 'parent_1', subjectId: 'parent_1', areas: ['games'] });
    vi.setSystemTime(Date.now() + 120_001);
    expect((await poll(late.body.requestId)).body).toEqual({ state: 'expired' });
    expect(await handoff(late.body.requestId, { approver: bio({ keyId: 'bio-key-3' }) })).toEqual({ ok: false, reason: 'expired' });
    gates.dispose();
  });

  it('there is no enrol step to ask for', async () => {
    const { gates, ask } = await rig();
    expect((await ask({ approverId: 'parent_1', enrol: true })).status).toBe(400);
    gates.dispose();
  });

  const statusOf = (r) => request(r.app).get('/state-gates/parent-unlock').query({ deviceId: 'piano' }).then((res) => res.body);

  it('status says how long the lockout lasts, from the server clock, while it lasts', async () => {
    const r = await rig();
    for (let i = 0; i < 3; i += 1) await r.unlock({ subjectId: 'child_1', areas: ['curfew'], code: other(codeAt(T0)) });
    expect(await statusOf(r)).toMatchObject({ lockedOutUntil: T0 + 30_000, lockedOutForMs: 30_000 });
    vi.setSystemTime(T0 + 30_001);
    expect(await statusOf(r)).toMatchObject({ lockedOutUntil: null, lockedOutForMs: 0 });
    r.gates.dispose();
  });

  it('the phone is never blocked by a lockout, and its approval unlocks and clears the lockout', async () => {
    const r = await rig();
    for (let i = 0; i < 4; i += 1) await r.unlock({ subjectId: 'child_1', areas: ['curfew'], code: '000000' });
    expect((await statusOf(r)).lockedOutForMs).toBeGreaterThan(0);
    const asked = await r.ask({ approverId: 'parent_1', subjectId: 'child_1', areas: ['curfew'] });
    expect(asked.body).toMatchObject({ ok: true });
    expect(await r.handoff(asked.body.requestId)).toEqual({ ok: true });
    expect(await r.decision('piano.curfew-lift', 'child_1')).toMatchObject({ decision: 'granted' });
    expect(await statusOf(r)).toMatchObject({ lockedOutUntil: null, lockedOutForMs: 0 });
    vi.setSystemTime(Date.now() + 30_000);
    expect((await r.unlock({ subjectId: 'child_1', areas: ['curfew'], code: codeAt(Date.now()) })).body).toMatchObject({ ok: true });
    r.gates.dispose();
  });

  it('a just-used code is "wait for the next code", never a wrong try', async () => {
    const r = await rig();
    const code = codeAt(T0);
    expect((await r.unlock({ subjectId: 'child_1', areas: ['curfew'], code })).body).toMatchObject({ ok: true });
    for (let i = 0; i < 5; i += 1) {
      expect((await r.unlock({ subjectId: 'child_1', areas: ['curfew'], code })).body).toEqual({ ok: false, reason: 'used' });
    }
    expect((await statusOf(r)).lockedOutForMs).toBe(0);
    vi.setSystemTime(T0 + 30_000);
    expect((await r.unlock({ subjectId: 'child_1', areas: ['curfew'], code: codeAt(T0 + 30_000) })).body).toMatchObject({ ok: true });
    r.gates.dispose();
  });

  it('a kiosk that may not raise the card is told so, not that the phone is unreachable', async () => {
    const r = await rig();
    r.phone.raise.mockResolvedValueOnce({ ok: false, code: 'REQUESTER_NOT_ALLOWED' });
    const asked = await r.ask({ approverId: 'parent_1', subjectId: 'child_1', areas: ['curfew'] });
    expect(asked.body).toMatchObject({ ok: false, reason: 'not-allowed' });
    r.gates.dispose();
  });

  it('wrong codes notify no phone until they start a lockout; then one ask per parent per kiosk', async () => {
    const r = await rig();
    for (let i = 0; i < 2; i += 1) await r.unlock({ subjectId: 'child_1', areas: ['curfew'], code: '000000' });
    await vi.advanceTimersByTimeAsync(20);
    expect(r.phone.raise).not.toHaveBeenCalled();
    for (let i = 0; i < 4; i += 1) await r.unlock({ subjectId: 'child_1', areas: ['curfew'], code: '000000' });
    await vi.waitFor(() => expect(r.phone.raise).toHaveBeenCalledTimes(1));
    // The card names who and what.
    expect(r.phone.raise).toHaveBeenCalledWith({
      subjectId: 'parent_1', deviceId: 'piano',
      item: { contentId: 'parent-unlock:piano:child_1:curfew', label: 'Lift the curfew for Kid 1 on the piano' },
    });
    expect((await statusOf(r)).asks).toEqual([{ approverId: 'parent_1', expiresAt: expect.any(Number), subjectId: 'child_1', areas: ['curfew'] }]);
    // The same ask again (a tap from the pad) is the same request: nothing new on the phone.
    const same = await r.ask({ approverId: 'parent_1', subjectId: 'child_1', areas: ['curfew'] });
    expect(r.phone.raise).toHaveBeenCalledTimes(1);
    // The pad closes; the parent approves minutes later: the kiosk is unlocked for who asked.
    vi.setSystemTime(Date.now() + 100_000);
    expect(await r.handoff(same.body.requestId)).toEqual({ ok: true });
    expect(await r.decision('piano.curfew-lift', 'child_1')).toMatchObject({ decision: 'granted' });
    expect((await statusOf(r)).unlock).toMatchObject({ subjectId: 'child_1', areas: ['curfew'] });
    r.gates.dispose();
  });

  it('a pending ask is never re-bound: another user or area supersedes it with a new request', async () => {
    const r = await rig();
    const first = await r.ask({ approverId: 'parent_1', subjectId: 'child_1', areas: ['curfew'] });
    vi.setSystemTime(Date.now() + 20_000);
    const second = await r.ask({ approverId: 'parent_1', subjectId: 'parent_1', areas: ['games', 'curfew'] });
    expect(second.body.requestId).not.toBe(first.body.requestId);
    expect(r.phone.withdraw).toHaveBeenCalledWith({ requestId: first.body.requestId, deviceId: 'piano' });
    expect(r.phone.raise).toHaveBeenLastCalledWith({
      subjectId: 'parent_1', deviceId: 'piano',
      item: { contentId: 'parent-unlock:piano:parent_1:games+curfew', label: 'Unlock Games for Parent 1 on the piano' },
    });
    // The superseded approval opens nothing, for anyone.
    expect(await r.handoff(first.body.requestId)).toEqual({ ok: false, reason: 'used' });
    expect((await r.decision('piano.curfew-lift', 'child_1'))?.decision).not.toBe('granted');
    // Superseding again at once is throttled: a child switching users cannot spam a phone.
    const third = await r.ask({ approverId: 'parent_1', subjectId: 'child_1', areas: ['curfew'] });
    expect(third.body).toMatchObject({ ok: false, reason: 'just-asked' });
    expect(r.phone.raise).toHaveBeenCalledTimes(2);
    expect(await r.handoff(second.body.requestId)).toEqual({ ok: true });
    expect(await r.decision('piano.parent-games', 'parent_1')).toMatchObject({ decision: 'granted' });
    r.gates.dispose();
  });

  it('a fresh proof restarts the hour cap; renew and status say when it ends', async () => {
    const r = await rig();
    const opened = await r.unlock({ subjectId: 'parent_1', areas: ['games'], code: codeAt(T0) });
    expect(opened.body).toMatchObject({ capUntil: T0 + 3_600_000 });
    vi.setSystemTime(T0 + 3_500_000);
    expect((await statusOf(r)).unlock).toBeNull(); // not renewed: the 5 minutes ran out
    const again = await r.unlock({ subjectId: 'parent_1', areas: ['games'], code: codeAt(T0 + 3_500_000) });
    expect(again.body).toMatchObject({ capUntil: T0 + 3_500_000 + 3_600_000 });
    vi.setSystemTime(T0 + 3_560_000);
    expect(await r.gates.approverUnlocks.renew(HOME, { deviceId: 'piano' })).toMatchObject({ ok: true, capUntil: T0 + 7_100_000 });
    expect((await statusOf(r)).unlock).toMatchObject({ capForMs: 3_540_000 });
    r.gates.dispose();
  });

  it('without the phone wired, asking is a 503 and no phones are offered', async () => {
    const { gates, app, ask } = await rig({ phoneWired: false });
    expect((await ask({ approverId: 'parent_1', subjectId: 'child_1', areas: ['curfew'] })).status).toBe(503);
    expect((await request(app).get('/state-gates/parent-unlock')).body.phones).toEqual({});
    gates.dispose();
  });
});

describe('user auth OTP files', () => {
  const step = Math.floor(T0 / 30000);
  const item = {id: 'mini', kind: 'card', enabled: true, secret: RFC_SECRET, enrollmentStep: step - 1};
  const verify = async (credential, home = HOME) => {
    const cfg = {
      getHouseholdUsers: () => [{username:'alex'}],
      getUserHouseholdId: () => HOME,
      getHouseholdAuth: () => null,
      getUserAuthFresh: async (service, user) => service === 'otp' && user === 'alex'
        ? { credentials: [credential] } : null,
    };
    return new TotpApproverCodeVerifier(householdOtpLoaders(cfg)).verify(home, codeAt(T0), [step], 'parent');
  };
  it('binds a confirmed card to the roster user in their own household', async () => {
    expect(await verify(item)).toMatchObject({owner:{type:'user',id:'alex'},kind:'card'});
    expect(await verify(item, 'other')).toBeNull();
    expect(await verify({...item,enabled:false})).toBeNull();
    expect(await verify({...item,enrollmentStep:step})).toBeNull();
    expect(await verify({...item,enrollmentStep:undefined})).toBeNull();
  });
  it('cannot grant a role or impersonate another user through a user file', async () => {
    expect(await verify({...item,owner:{type:'role',id:'parent'}})).toBeNull();
    expect(await verify({...item,owner:{type:'user',id:'sam'}})).toBeNull();
  });
});
