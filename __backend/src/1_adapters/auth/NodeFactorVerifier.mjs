import { randomBytes, createHash } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import { generateRegistrationOptions, generateAuthenticationOptions, verifyRegistrationResponse, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { IFactorVerifier } from '#apps/auth/ports/IFactorVerifier.mjs';

const totp = (accountId, secret) => new TOTP({
  issuer:'Dayside Station', label:accountId, secret, period:30, digits:6,
});

export class NodeFactorVerifier extends IFactorVerifier {
  token() { return randomBytes(32).toString('base64url'); }
  digest(value) { return createHash('sha256').update(value).digest('base64url'); }

  async begin({ method, purpose, accountId, rpId, factor }) {
    const enroll = purpose === 'enroll';
    if (method === 'totp') {
      if (!enroll) return { options:{} };
      const secret = new Secret({ size:20 });
      return { challenge:secret.base32, options:{ secret:secret.base32, uri:totp(accountId, secret).toString() } };
    }
    const options = enroll
      ? await generateRegistrationOptions({
        rpName:'Dayside Station', rpID:rpId, userName:accountId,
        userID:createHash('sha256').update(accountId).digest(),
        authenticatorSelection:{ userVerification:'required' },
      })
      : await generateAuthenticationOptions({
        rpID:rpId, allowCredentials:[{ id:factor.id }], userVerification:'required',
      });
    return { options, challenge:options.challenge };
  }

  async finish({ method, purpose, accountId, origin, rpId, factor, challenge, response, now }) {
    if (method === 'totp') {
      const secret = factor?.secret ?? challenge;
      if (typeof response !== 'string' || !/^[0-9]{6}$/.test(response)) throw new Error('Invalid code');
      const delta = totp(accountId, Secret.fromBase32(secret)).validate({ token:response, timestamp:now, window:1 });
      const step = Math.floor(now / 30000) + delta;
      if (delta === null || step <= (factor?.step ?? -1)) throw new Error('Invalid code');
      return { method, secret, step };
    }
    const proof = { response, expectedOrigin:origin, expectedRPID:rpId, expectedChallenge:challenge, requireUserVerification:true };
    if (purpose === 'enroll') {
      const result = await verifyRegistrationResponse(proof);
      if (!result.verified) throw new Error('Invalid registration');
      const { id, publicKey, counter } = result.registrationInfo.credential;
      return { method, rpId, id, counter, publicKey:Buffer.from(publicKey).toString('base64url') };
    }
    if (response.id !== factor.id) throw new Error('Invalid credential');
    const result = await verifyAuthenticationResponse({
      ...proof, credential:{ id:factor.id, counter:factor.counter, publicKey:Buffer.from(factor.publicKey,'base64url') },
    });
    if (!result.verified) throw new Error('Invalid authentication');
    return { ...factor, counter:result.authenticationInfo.newCounter };
  }
}
