import { beforeEach, describe, expect, it } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { VerifyDeviceProof } from './VerifyDeviceProof.mjs';
import { IssueChallenge } from './IssueChallenge.mjs';
import { DeviceKey } from '../../domain/DeviceKey.mjs';
import { buildProofStatement, decisionDigest } from '../../domain/ProofStatement.mjs';
import { InMemoryChallengeStore } from '../../adapters/InMemoryChallengeStore.mjs';
import { NodeEcdsaSignatureVerifier } from '../../adapters/NodeEcdsaSignatureVerifier.mjs';
import { MemoryKeyStore, directory, fakeClock, quietLogger } from './fixtures/testPorts.mjs';

const START = Date.parse('2026-12-08T18:00:00.000Z');
const pairs = {
  device: generateKeyPairSync('ec', { namedCurve: 'prime256v1' }),
  biometric: generateKeyPairSync('ec', { namedCurve: 'prime256v1' }),
  rogue: generateKeyPairSync('ec', { namedCurve: 'prime256v1' }),
};
const spki = (pair) => pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url');

const makeKey = (keyId, purpose, pair, over = {}) => new DeviceKey({
  deviceId: 'phone', keyId, purpose, publicKeySpki: spki(pair), status: 'active',
  attestation: { securityLevel: 'StrongBox', verifiedBoot: 'Verified', packageName: 'p', signerDigest: 'd', userAuth: purpose === 'biometric' ? 'biometric-per-use' : 'none' },
  enrolledAt: '2026-12-08T17:00:00.000Z', confirmedAt: '2026-12-08T17:01:00.000Z', confirmedBy: 'kc', ...over,
});

let clock; let challenges; let keys; let logger; let verify; let issue;
beforeEach(() => {
  clock = fakeClock(START);
  challenges = new InMemoryChallengeStore({ nowMs: () => clock.nowMs() });
  keys = new MemoryKeyStore([
    makeKey('device-1', 'device', pairs.device),
    makeKey('bio-1', 'biometric', pairs.biometric),
    makeKey('unlock-1', 'unlock', pairs.device),
    makeKey('pending-1', 'device', pairs.device, { status: 'pending', confirmedAt: null, confirmedBy: null }),
    makeKey('revoked-1', 'device', pairs.device, { status: 'revoked', revokedAt: '2026-12-08T17:30:00.000Z' }),
    makeKey('tab-1', 'device', pairs.device, { deviceId: 'gametab' }),
  ]);
  logger = quietLogger();
  verify = new VerifyDeviceProof({ keys, challenges, signatures: new NodeEcdsaSignatureVerifier(), directory: directory(), clock, logger });
  issue = new IssueChallenge({ challenges, clock });
});

/** A proof as the phone makes it: a challenge, the statement, a signature. */
function prove({ context = 'nfc:tap', subject = 'tap-1', keyId = 'device-1', pair = pairs.device, decision = null,
  signedAtMs = START, challengeSubject = subject, challengeContext = context, challengeDevice = 'phone', statementOverride = null } = {}) {
  const issued = issue.execute({ deviceId: challengeDevice, context: challengeContext, subject: challengeSubject });
  const { id, nonce } = issued.challenge;
  const signedAt = new Date(signedAtMs).toISOString();
  const text = statementOverride ?? buildProofStatement({
    deviceId: 'phone', keyId, context, subject: subject ?? id, digest: decisionDigest(decision), nonce, signedAt,
  });
  const signature = sign('sha256', Buffer.from(text, 'utf8'), { key: pair.privateKey, dsaEncoding: 'der' }).toString('base64url');
  return { keyId, nonceId: id, signedAt, signature };
}

describe('VerifyDeviceProof', () => {
  it('accepts a fresh proof by the device key and names the owner as the actor', async () => {
    const result = await verify.execute({ deviceId: 'phone', context: 'nfc:tap', subject: 'tap-1', proof: prove() });
    expect(result).toEqual({ ok: true, actor: { deviceId: 'phone', userId: 'kc', keyId: 'device-1', biometric: false } });
    expect(logger.lines.at(-1)).toMatchObject({ event: 'device-trust.proof', data: { ok: true, code: null, context: 'nfc:tap' } });
  });

  it('a replayed proof fails NONCE_USED', async () => {
    const proof = prove();
    expect((await verify.execute({ deviceId: 'phone', context: 'nfc:tap', subject: 'tap-1', proof })).ok).toBe(true);
    expect(await verify.execute({ deviceId: 'phone', context: 'nfc:tap', subject: 'tap-1', proof })).toEqual({ ok: false, code: 'NONCE_USED' });
  });

  it('a proof signed by another key fails SIGNATURE_INVALID and spends the nonce', async () => {
    const proof = prove({ pair: pairs.rogue });
    expect(await verify.execute({ deviceId: 'phone', context: 'nfc:tap', subject: 'tap-1', proof })).toEqual({ ok: false, code: 'SIGNATURE_INVALID' });
    expect(await verify.execute({ deviceId: 'phone', context: 'nfc:tap', subject: 'tap-1', proof })).toEqual({ ok: false, code: 'NONCE_USED' });
  });

  it('an expired challenge fails NONCE_EXPIRED', async () => {
    const proof = prove();
    clock.advance(121_000);
    const result = await verify.execute({ deviceId: 'phone', context: 'nfc:tap', subject: 'tap-1', proof: { ...proof, signedAt: new Date(clock.nowMs()).toISOString() } });
    expect(result).toEqual({ ok: false, code: 'NONCE_EXPIRED' });
  });

  it('a key of another device fails KEY_WRONG_DEVICE; an unknown key KEY_UNKNOWN', async () => {
    expect(await verify.execute({ deviceId: 'phone', context: 'nfc:tap', subject: 'tap-1', proof: prove({ keyId: 'tab-1' }) }))
      .toEqual({ ok: false, code: 'KEY_WRONG_DEVICE' });
    expect(await verify.execute({ deviceId: 'phone', context: 'nfc:tap', subject: 'tap-1', proof: prove({ keyId: 'nobody' }) }))
      .toEqual({ ok: false, code: 'KEY_UNKNOWN' });
  });

  it('a nonce issued for another device, context or subject fails NONCE_MISMATCH', async () => {
    const run = (p) => verify.execute({ deviceId: 'phone', context: 'nfc:tap', subject: 'tap-1', proof: p });
    expect(await run(prove({ challengeDevice: 'gametab' }))).toEqual({ ok: false, code: 'NONCE_MISMATCH' });
    expect(await run(prove({ challengeContext: 'approval:decide' }))).toEqual({ ok: false, code: 'NONCE_MISMATCH' });
    expect(await run(prove({ challengeSubject: 'tap-2' }))).toEqual({ ok: false, code: 'NONCE_MISMATCH' });
  });

  it('pending and revoked keys fail KEY_NOT_ACTIVE', async () => {
    const run = (keyId) => verify.execute({ deviceId: 'phone', context: 'nfc:tap', subject: 'tap-1', proof: prove({ keyId }) });
    expect(await run('pending-1')).toEqual({ ok: false, code: 'KEY_NOT_ACTIVE' });
    expect(await run('revoked-1')).toEqual({ ok: false, code: 'KEY_NOT_ACTIVE' });
  });

  it('a signedAt more than 120 s off fails SIGNED_AT_SKEW', async () => {
    const proof = prove({ signedAtMs: START - 121_000 });
    expect(await verify.execute({ deviceId: 'phone', context: 'nfc:tap', subject: 'tap-1', proof })).toEqual({ ok: false, code: 'SIGNED_AT_SKEW' });
  });

  it('a tampered decision fails SIGNATURE_INVALID', async () => {
    const proof = prove({ context: 'approval:decide', subject: 'req-1', keyId: 'bio-1', pair: pairs.biometric, decision: { decision: 'deny' } });
    const result = await verify.execute({
      deviceId: 'phone', context: 'approval:decide', subject: 'req-1', decision: { decision: 'approve' }, proof, needs: 'biometric',
    });
    expect(result).toEqual({ ok: false, code: 'SIGNATURE_INVALID' });
  });

  it('needs biometric: the device key fails KEY_PURPOSE, the biometric key passes and says so', async () => {
    const devProof = prove({ context: 'approval:decide', subject: 'req-1', decision: { decision: 'approve' } });
    expect(await verify.execute({ deviceId: 'phone', context: 'approval:decide', subject: 'req-1', decision: { decision: 'approve' }, proof: devProof, needs: 'biometric' }))
      .toEqual({ ok: false, code: 'KEY_PURPOSE' });
    const bioProof = prove({ context: 'approval:decide', subject: 'req-1', keyId: 'bio-1', pair: pairs.biometric, decision: { decision: 'approve' } });
    const ok = await verify.execute({ deviceId: 'phone', context: 'approval:decide', subject: 'req-1', decision: { decision: 'approve' }, proof: bioProof, needs: 'biometric' });
    expect(ok).toMatchObject({ ok: true, actor: { biometric: true, keyId: 'bio-1' } });
  });

  it('the unlock key opens Admin and nothing else, and no other key opens Admin', async () => {
    const attempt = (context, keyId, pair, needs) => verify.execute({ deviceId: 'phone', context, subject: 's-1', needs,
      proof: prove({ context, subject: 's-1', keyId, pair }) });
    expect(await attempt('admin:unlock', 'unlock-1', pairs.device, 'unlock')).toMatchObject({ ok: true, actor: { biometric: false } });
    for (const [context, keyId, pair, needs] of [
      ['approval:decide', 'unlock-1', pairs.device, 'device'], ['approval:decide', 'unlock-1', pairs.device, 'biometric'],
      ['approval:decide', 'unlock-1', pairs.device, 'unlock'], ['nfc:tap', 'unlock-1', pairs.device, 'device'],
      ['admin:unlock', 'bio-1', pairs.biometric, 'unlock'], ['admin:unlock', 'bio-1', pairs.biometric, 'biometric'],
      ['admin:unlock', 'device-1', pairs.device, 'device'],
    ]) expect(await attempt(context, keyId, pair, needs)).toEqual({ ok: false, code: 'KEY_PURPOSE' });
  });

  it('a hello signs against its challenge id when the challenge names no subject', async () => {
    const proof = prove({ context: 'push:hello', subject: null, challengeSubject: null });
    expect((await verify.execute({ deviceId: 'phone', context: 'push:hello', subject: proof.nonceId, proof })).ok).toBe(true);
  });

  it('no proof, or a malformed one, fails before any nonce is spent', async () => {
    expect(await verify.execute({ deviceId: 'phone', context: 'nfc:tap', subject: 'tap-1', proof: null })).toEqual({ ok: false, code: 'PROOF_MISSING' });
    const proof = prove();
    expect(await verify.execute({ deviceId: 'phone', context: 'nfc:tap', subject: 'tap-1', proof: { ...proof, signature: 'x' } })).toEqual({ ok: false, code: 'PROOF_MALFORMED' });
    expect((await verify.execute({ deviceId: 'phone', context: 'nfc:tap', subject: 'tap-1', proof })).ok).toBe(true);
  });

  it('never logs the signature or the nonce', async () => {
    const proof = prove();
    await verify.execute({ deviceId: 'phone', context: 'nfc:tap', subject: 'tap-1', proof });
    const logged = JSON.stringify(logger.lines);
    expect(logged).not.toContain(proof.signature);
    expect(logged).not.toContain(proof.nonceId);
  });
});
