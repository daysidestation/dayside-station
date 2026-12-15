import { beforeAll, describe, expect, it } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { AndroidKeyAttestationVerifier } from './AndroidKeyAttestationVerifier.mjs';
import { GOOGLE_ATTESTATION_ROOTS } from './googleAttestationRoots.mjs';
import { attestationRefusal } from '../domain/ProofPolicy.mjs';
import { attestedKey, makeAuthority } from './fixtures/attestationChain.mjs';

const SIGNER = Buffer.alloc(32, 0x5a);
const NONCE = Buffer.alloc(32, 0x11);
const PACKAGE = 'dev.daysidestation.dayside.phone';

let authority;
let verifier;
beforeAll(() => {
  authority = makeAuthority();
  verifier = new AndroidKeyAttestationVerifier({ roots: [authority.rootPem] });
});

const description = (over = {}) => ({ challenge: NONCE, signerDigest: SIGNER, packageName: PACKAGE, ...over });
const expectations = (key, over = {}) => ({
  publicKeySpki: key.publicKey, nonce: NONCE.toString('base64url'), purpose: 'device',
  allowedPackages: [PACKAGE], allowedSigners: [SIGNER.toString('hex')], ...over,
});

async function judge(over = {}, purpose = 'device', want = {}) {
  const key = attestedKey(authority, { description: description(over) });
  const result = await verifier.verify(key.chain);
  expect(result.ok).toBe(true);
  return attestationRefusal(result.facts, expectations(key, { purpose, ...want }));
}

describe('AndroidKeyAttestationVerifier', () => {
  it('reads the facts of a good TEE device key', async () => {
    const key = attestedKey(authority, { description: description() });
    const result = await verifier.verify(key.chain);
    expect(result).toMatchObject({
      ok: true,
      facts: {
        leafPublicKeySpki: key.publicKey, challenge: NONCE.toString('base64url'),
        attestationSecurityLevel: 'TrustedEnvironment', purposes: [2, 3], noAuthRequired: true,
        verifiedBootState: 'Verified', packageNames: [PACKAGE], signerDigests: [SIGNER.toString('hex')],
      },
    });
    expect(attestationRefusal(result.facts, expectations(key))).toBeNull();
  });

  it('accepts a good StrongBox biometric key with per-use auth', async () => {
    expect(await judge({ securityLevel: 2, noAuthRequired: false, userAuthType: 2 }, 'biometric')).toBeNull();
  });

  it.each([
    ['challenge_mismatch', { challenge: Buffer.alloc(32, 0x22) }, 'device'],
    ['package_not_allowed', { packageName: 'com.example.rogue' }, 'device'],
    ['signer_not_allowed', { signerDigest: Buffer.alloc(32, 0x01) }, 'device'],
    ['software_key', { securityLevel: 0 }, 'device'],
    ['boot_not_verified', { bootState: 2 }, 'device'],
    ['not_a_signing_key', { purposes: [0, 1] }, 'device'],
    ['biometric_key_has_timeout', { noAuthRequired: false, userAuthType: 2, authTimeout: 30 }, 'biometric'],
    ['biometric_key_needs_no_auth', {}, 'biometric'],
  ])('a chain mutated for %s is refused with that reason', async (reason, over, purpose) => {
    expect(await judge(over, purpose)).toBe(reason);
  });

  it('refuses a chain whose root is not pinned', async () => {
    const other = makeAuthority();
    const key = attestedKey(other, { description: description() });
    expect(await verifier.verify(key.chain)).toEqual({ ok: false, reason: 'root_not_pinned' });
  });

  it('refuses a leaf not signed by the next certificate', async () => {
    const rogue = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const key = attestedKey(authority, { description: description(), signLeafWith: rogue.privateKey });
    expect(await verifier.verify(key.chain)).toEqual({ ok: false, reason: 'chain_broken' });
  });

  it('refuses a leaf with no KeyDescription, unreadable base64 and a one-certificate chain', async () => {
    const plain = attestedKey(authority, { withExtension: false });
    expect(await verifier.verify(plain.chain)).toEqual({ ok: false, reason: 'no_key_description' });
    expect(await verifier.verify(['!!!', '???'])).toMatchObject({ ok: false });
    expect(await verifier.verify([plain.chain[0]])).toEqual({ ok: false, reason: 'chain_short' });
  });

  it('pins Google\'s published roots by default', () => {
    expect(GOOGLE_ATTESTATION_ROOTS.length).toBeGreaterThanOrEqual(2);
    expect(() => new AndroidKeyAttestationVerifier()).not.toThrow();
  });
});
