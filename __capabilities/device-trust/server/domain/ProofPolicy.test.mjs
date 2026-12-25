import { describe, expect, it } from 'vitest';
import { attestationRefusal, normalizeSignerDigest, signedAtFresh, userAuthLabel } from './ProofPolicy.mjs';

const SIGNER = 'ab'.repeat(32);
const goodFacts = (over = {}) => ({
  leafPublicKeySpki: 'PUB', challenge: 'NONCE', attestationSecurityLevel: 'TrustedEnvironment',
  purposes: [2, 3], noAuthRequired: true, userAuthType: null, authTimeout: null,
  verifiedBootState: 'Verified', packageNames: ['dev.daysidestation.dayside.phone'], signerDigests: [SIGNER], ...over,
});
const expected = (over = {}) => ({
  publicKeySpki: 'PUB', nonce: 'NONCE', purpose: 'device',
  allowedPackages: ['dev.daysidestation.dayside.phone'], allowedSigners: [SIGNER.toUpperCase().match(/../g).join(':')], ...over,
});
const biometricFacts = (over = {}) => goodFacts({ noAuthRequired: false, userAuthType: 2, ...over });

describe('attestationRefusal', () => {
  it('accepts a good device key and a good biometric key (StrongBox too)', () => {
    expect(attestationRefusal(goodFacts(), expected())).toBeNull();
    expect(attestationRefusal(biometricFacts({ attestationSecurityLevel: 'StrongBox' }), expected({ purpose: 'biometric' }))).toBeNull();
  });

  it.each([
    ['public_key_mismatch', goodFacts({ leafPublicKeySpki: 'OTHER' }), expected()],
    ['challenge_mismatch', goodFacts({ challenge: 'OLD' }), expected()],
    ['software_key', goodFacts({ attestationSecurityLevel: 'Software' }), expected()],
    ['not_a_signing_key', goodFacts({ purposes: [0, 1] }), expected()],
    ['no_packages_configured', goodFacts(), expected({ allowedPackages: [] })],
    ['package_not_allowed', goodFacts({ packageNames: ['com.example.rogue'] }), expected()],
    ['no_signers_configured', goodFacts(), expected({ allowedSigners: [] })],
    ['signer_not_allowed', goodFacts({ signerDigests: ['cd'.repeat(32)] }), expected()],
    ['boot_not_verified', goodFacts({ verifiedBootState: 'Unverified' }), expected()],
    ['biometric_key_needs_no_auth', goodFacts(), expected({ purpose: 'biometric' })],
    ['biometric_key_not_biometric', biometricFacts({ userAuthType: 1 }), expected({ purpose: 'biometric' })],
    ['biometric_key_accepts_screen_lock', biometricFacts({ userAuthType: 3 }), expected({ purpose: 'biometric' })],
    ['unlock_key_needs_no_auth', goodFacts(), expected({ purpose: 'unlock' })],
    ['unlock_key_has_timeout', biometricFacts({ userAuthType: 3, authTimeout: 30 }), expected({ purpose: 'unlock' })],
    ['biometric_key_has_timeout', biometricFacts({ authTimeout: 30 }), expected({ purpose: 'biometric' })],
  ])('%s', (reason, facts, want) => {
    expect(attestationRefusal(facts, want)).toBe(reason);
  });
});

describe('signedAtFresh', () => {
  const now = Date.parse('2026-12-08T18:00:00Z');
  it('allows 120 s either way, with any offset', () => {
    expect(signedAtFresh('2026-12-08T10:02:00-08:00', now)).toBe(true);
    expect(signedAtFresh('2026-12-08T17:58:00Z', now)).toBe(true);
    expect(signedAtFresh('2026-12-08T17:57:59Z', now)).toBe(false);
    expect(signedAtFresh('2026-12-08T18:02:01Z', now)).toBe(false);
    expect(signedAtFresh('not a time', now)).toBe(false);
  });
});

describe('helpers', () => {
  it('normalizes a signer digest and labels user auth', () => {
    expect(normalizeSignerDigest('AB:CD')).toBe('abcd');
    expect(userAuthLabel(goodFacts())).toBe('none');
    expect(userAuthLabel(biometricFacts())).toBe('biometric-per-use');
  });
});
