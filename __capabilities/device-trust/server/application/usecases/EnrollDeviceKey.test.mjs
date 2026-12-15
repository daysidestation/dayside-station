import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EnrollDeviceKey } from './EnrollDeviceKey.mjs';
import { IssueChallenge } from './IssueChallenge.mjs';
import { ConfirmDeviceKey, ListDeviceKeys, RevokeDeviceKey } from './ManageDeviceKeys.mjs';
import { AuthorizeDeviceCaller } from './AuthorizeDeviceCaller.mjs';
import { InMemoryChallengeStore } from '../../adapters/InMemoryChallengeStore.mjs';
import { AndroidKeyAttestationVerifier } from '../../adapters/AndroidKeyAttestationVerifier.mjs';
import { attestedKey, makeAuthority } from '../../adapters/fixtures/attestationChain.mjs';
import { MemoryKeyStore, directory, fakeClock, quietLogger } from './fixtures/testPorts.mjs';

const START = Date.parse('2026-12-08T18:00:00.000Z');
const SIGNER = Buffer.alloc(32, 0x5a);
const PACKAGE = 'dev.daysidestation.dayside.phone';

let authority;
beforeAll(() => { authority = makeAuthority(); });

let clock; let challenges; let keys; let notifier; let logger; let enroll; let issue;
beforeEach(() => {
  clock = fakeClock(START);
  challenges = new InMemoryChallengeStore({ nowMs: () => clock.nowMs() });
  keys = new MemoryKeyStore();
  notifier = { notifyPending: vi.fn(async () => {}) };
  logger = quietLogger();
  enroll = new EnrollDeviceKey({
    keys, challenges, attestation: new AndroidKeyAttestationVerifier({ roots: [authority.rootPem] }),
    policy: { read: () => ({ allowedPackages: [PACKAGE], allowedSigners: [SIGNER.toString('hex')] }) },
    directory: directory(), notifier, clock, logger,
  });
  issue = new IssueChallenge({ challenges, clock });
});

/** The phone's two calls: a challenge, then the key made with its nonce as the attestation challenge. */
function offer({ purpose = 'device', keyId = 'device-1', description = {}, deviceId = 'phone', context = 'enroll' } = {}) {
  const { challenge } = issue.execute({ deviceId, context });
  const auth = purpose === 'biometric' ? { noAuthRequired: false, userAuthType: 2 } : {};
  const key = attestedKey(authority, {
    description: { challenge: Buffer.from(challenge.nonce, 'base64url'), signerDigest: SIGNER, packageName: PACKAGE, ...auth, ...description },
  });
  return { input: { deviceId: 'phone', keyId, purpose, challengeId: challenge.id, publicKey: key.publicKey, attestationChain: key.chain }, key };
}

describe('EnrollDeviceKey', () => {
  it('stores a well-attested key as pending and tells the owner', async () => {
    const { input } = offer();
    const result = await enroll.execute(input);
    expect(result).toMatchObject({ ok: true, status: 'pending', key: { keyId: 'device-1', status: 'pending', securityLevel: 'TrustedEnvironment' } });
    expect((await keys.get('phone', 'device-1')).status).toBe('pending');
    expect(notifier.notifyPending).toHaveBeenCalledWith({ deviceId: 'phone', keyId: 'device-1', purpose: 'device', owner: 'kc' });
  });

  it('enrolls a biometric key with per-use auth', async () => {
    const result = await enroll.execute(offer({ purpose: 'biometric', keyId: 'bio-1' }).input);
    expect(result).toMatchObject({ ok: true, key: { purpose: 'biometric', userAuth: 'biometric-per-use' } });
  });

  it('a challenge is single-use: the same enrollment again is refused challenge_used', async () => {
    const { input } = offer();
    await enroll.execute(input);
    expect(await enroll.execute({ ...input, keyId: 'device-2' })).toEqual({ ok: false, code: 'ATTESTATION_INVALID', reason: 'challenge_used' });
  });

  it('an expired, foreign or non-enroll challenge is refused', async () => {
    const late = offer();
    clock.advance(121_000);
    expect(await enroll.execute(late.input)).toMatchObject({ reason: 'challenge_expired' });
    expect(await enroll.execute(offer({ deviceId: 'gametab' }).input)).toMatchObject({ reason: 'challenge_unknown' });
    expect(await enroll.execute(offer({ context: 'nfc:tap' }).input)).toMatchObject({ reason: 'challenge_unknown' });
  });

  it('a key attested against another nonce is refused challenge_mismatch', async () => {
    const { input } = offer({ description: { challenge: Buffer.alloc(32, 1) } });
    expect(await enroll.execute(input)).toMatchObject({ code: 'ATTESTATION_INVALID', reason: 'challenge_mismatch' });
  });

  it('a public key that is not the attested one is refused', async () => {
    const { input } = offer();
    const other = offer({ keyId: 'device-x' });
    expect(await enroll.execute({ ...input, publicKey: other.input.publicKey })).toMatchObject({ reason: 'public_key_mismatch' });
  });

  it('a key id or public key already enrolled answers KEY_EXISTS', async () => {
    await enroll.execute(offer().input);
    expect(await enroll.execute(offer().input)).toEqual({ ok: false, code: 'KEY_EXISTS' });
  });

  it('a biometric key without biometric auth is refused', async () => {
    const { input } = offer({ purpose: 'biometric', keyId: 'bio-1', description: { noAuthRequired: true, userAuthType: null } });
    expect(await enroll.execute(input)).toMatchObject({ reason: 'biometric_key_needs_no_auth' });
  });

  it('malformed requests answer INVALID_REQUEST without spending the challenge', async () => {
    const { input } = offer();
    expect(await enroll.execute({ ...input, purpose: 'root' })).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await enroll.execute({ ...input, attestationChain: ['only-one'] })).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await enroll.execute(input)).toMatchObject({ ok: true });
  });

  it('a failed owner push does not undo the enrollment', async () => {
    notifier.notifyPending.mockRejectedValueOnce(new Error('push down'));
    expect(await enroll.execute(offer().input)).toMatchObject({ ok: true });
    expect(logger.lines.some((l) => l.event === 'device-trust.key.notify-failed')).toBe(true);
  });
});

describe('ConfirmDeviceKey and RevokeDeviceKey', () => {
  it('confirming makes a key active and revokes the older active key of its purpose', async () => {
    await enroll.execute(offer({ keyId: 'device-1' }).input);
    await enroll.execute(offer({ keyId: 'bio-1', purpose: 'biometric' }).input);
    const confirm = new ConfirmDeviceKey({ keys, clock, logger });
    expect(await confirm.execute({ deviceId: 'phone', keyId: 'device-1', by: 'kc' })).toMatchObject({ ok: true, replaced: [] });
    expect(await confirm.execute({ deviceId: 'phone', keyId: 'bio-1', by: 'kc' })).toMatchObject({ ok: true, replaced: [] });
    await enroll.execute(offer({ keyId: 'device-2' }).input);
    expect(await confirm.execute({ deviceId: 'phone', keyId: 'device-2', by: 'kc' })).toMatchObject({ ok: true, replaced: ['device-1'] });
    expect((await keys.get('phone', 'device-1'))).toMatchObject({ status: 'revoked', revokedReason: 'replaced' });
    expect((await keys.get('phone', 'bio-1')).status).toBe('active');
    expect(await confirm.execute({ deviceId: 'phone', keyId: 'device-2', by: 'kc' })).toMatchObject({ ok: false, code: 'KEY_NOT_PENDING' });
    expect(await confirm.execute({ deviceId: 'phone', keyId: 'nope', by: 'kc' })).toEqual({ ok: false, code: 'KEY_UNKNOWN' });
  });

  it('revoking ends a key; hasActiveKey follows', async () => {
    await enroll.execute(offer().input);
    const list = new ListDeviceKeys({ keys });
    expect(await list.hasActiveKey('phone')).toBe(false);
    await new ConfirmDeviceKey({ keys, clock }).execute({ deviceId: 'phone', keyId: 'device-1', by: 'kc' });
    expect(await list.hasActiveKey('phone')).toBe(true);
    expect(await list.hasActiveKey('phone', 'biometric')).toBe(false);
    const revoke = new RevokeDeviceKey({ keys, clock, logger });
    expect(await revoke.execute({ deviceId: 'phone', keyId: 'device-1', by: 'kc', reason: 'lost' })).toMatchObject({ ok: true, key: { status: 'revoked', revokedReason: 'lost' } });
    expect(await list.hasActiveKey('phone')).toBe(false);
    expect(await revoke.execute({ deviceId: 'phone', keyId: 'device-1', by: 'kc' })).toEqual({ ok: false, code: 'KEY_ALREADY_REVOKED' });
  });
});

describe('IssueChallenge', () => {
  it('issues for known contexts with a 120 s life and refuses the rest', () => {
    const result = issue.execute({ deviceId: 'phone', context: 'enroll' });
    expect(result).toMatchObject({ ok: true, challenge: { expiresAt: '2026-12-08T18:02:00.000Z' } });
    expect(issue.execute({ deviceId: 'phone', context: 'root' })).toEqual({ ok: false, code: 'CONTEXT_UNKNOWN' });
    expect(issue.execute({ deviceId: 'a b', context: 'enroll' })).toEqual({ ok: false, code: 'DEVICE_INVALID' });
  });
});

describe('AuthorizeDeviceCaller', () => {
  const authorize = new AuthorizeDeviceCaller({ directory: directory() });
  it('needs the matching fleet header and the device token', () => {
    expect(authorize.execute({ deviceId: 'phone', deviceHeader: 'fleet:phone', token: 'inbox-token' })).toEqual({ ok: true });
    expect(authorize.execute({ deviceId: 'phone', deviceHeader: 'fleet:gametab', token: 'inbox-token' })).toEqual({ ok: false, code: 'device_header_mismatch' });
    expect(authorize.execute({ deviceId: 'phone', deviceHeader: 'fleet:phone', token: 'nope' })).toEqual({ ok: false, code: 'wrong_token' });
    expect(authorize.execute({ deviceId: 'phone', deviceHeader: 'fleet:phone', token: null })).toEqual({ ok: false, code: 'no_token' });
  });
});
