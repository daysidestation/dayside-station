import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { it, expect } from 'vitest';
import { NodeFactorVerifier } from './NodeFactorVerifier.mjs';
it('requires verified registration for the configured RP and rejects malformed attestations', async () => {
  const verifier = new NodeFactorVerifier();
  const input = { method:'passkey', purpose:'enroll', accountId:'a', rpId:'test.example', origin:'https://test.example' };
  const { options, challenge } = await verifier.begin(input);
  expect(options.rp.id).toBe(input.rpId);
  expect(options.authenticatorSelection.userVerification).toBe('required');
  await expect(verifier.finish({ ...input, challenge, response:{} })).rejects.toThrow();
});

const scope = {
  accountId: 'eligible-account', alias: 'Owner', origin: 'https://family.fixture.test', rpId: 'fixture.test',
};
it('verifies a synthetic WebAuthn registration and signed assertion with the real verifier', async () => {
  const verifier = new NodeFactorVerifier();
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const key = isoCBOR.encode(new Map([[1, 2], [3, -7], [-1, 1],
    [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
  const credential = Buffer.from('synthetic-authenticator-credential');
  const id = credential.toString('base64url');
  const hash = value => createHash('sha256').update(value).digest();
  const number = (value, bytes) => {
    const result = Buffer.alloc(bytes);
    result.writeUIntBE(value, 0, bytes);
    return result;
  };
  const authData = (rpId, flags, counter) => Buffer.concat([hash(rpId), Buffer.from([flags]), number(counter, 4)]);
  const clientData = (type, challenge, origin) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const description = { purpose: 'enroll', method: 'passkey', ...scope };
  const enrollment = await verifier.begin(description);
  const createResponse = ({ origin = scope.origin, rpId = scope.rpId, verified = true } = {}) => ({
    id, rawId: id, type: 'public-key', clientExtensionResults: {},
    response: {
      clientDataJSON: clientData('webauthn.create', enrollment.options.challenge, origin).toString('base64url'),
      attestationObject: Buffer.from(isoCBOR.encode(new Map([
        ['fmt', 'none'], ['attStmt', new Map()], ['authData', Buffer.concat([
          authData(rpId, verified ? 0x45 : 0x41, 0), Buffer.alloc(16), number(credential.length, 2), credential, key,
        ])],
      ]))).toString('base64url'),
      transports: ['internal'],
    },
  });
  const register = response => verifier.finish({ ...description, challenge: enrollment.challenge, response });
  await expect(register(createResponse({ origin: 'https://foreign.fixture.test' }))).rejects.toThrow();
  await expect(register(createResponse({ rpId: 'foreign.test' }))).rejects.toThrow();
  await expect(register(createResponse({ verified: false }))).rejects.toThrow();
  const enrolled = await register(createResponse());
  expect(enrolled).toMatchObject({ id, rpId: scope.rpId, counter: 0 });

  const signIn = { ...description, purpose: 'sign-in', factor: enrolled };
  const requested = await verifier.begin(signIn);
  const client = clientData('webauthn.get', requested.options.challenge, scope.origin);
  const observed = authData(scope.rpId, 0x05, 1);
  const assertion = {
    id, rawId: id, type: 'public-key', clientExtensionResults: {},
    response: {
      authenticatorData: observed.toString('base64url'), clientDataJSON: client.toString('base64url'),
      signature: sign('sha256', Buffer.concat([observed, hash(client)]), privateKey).toString('base64url'),
    },
  };
  const verified = await verifier.finish({ ...signIn, challenge: requested.challenge, response: assertion });
  expect(verified).toMatchObject({ id, counter: 1 });
  await expect(verifier.finish({
    ...signIn, factor:verified, challenge: requested.challenge, response: assertion,
  })).rejects.toThrow();
});
