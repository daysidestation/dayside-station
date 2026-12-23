/** What every hosted relay needs besides the protocol: a key it makes itself, and a way for its owner to pair. */
import { createSigner, secretKey, signerFrom } from '../../portable/relay-v1/protocol.mjs';
import { allowPairing } from './RelayCore.mjs';

const EC = { name: 'ECDSA', namedCurve: 'P-256' };
export const HOST_LIMITS = Object.freeze({ guests: 200 });

/** Made on first use and kept in the relay's own store, so nobody has to copy a private key into a cloud console. */
export async function relaySigner(store) {
  const { subtle } = globalThis.crypto;
  const saved = await store.get('signer');
  if (saved) return signerFrom({ privateKey: await subtle.importKey('jwk', saved.privateKey, EC, false, ['sign']), publicKey: await subtle.importKey('jwk', saved.publicKey, EC, true, ['verify']) });
  const signer = await createSigner({ extractable: true });
  await store.put('signer', { privateKey: await subtle.exportKey('jwk', signer.pair.privateKey), publicKey: await subtle.exportKey('jwk', signer.pair.publicKey) });
  return signer;
}

/** `POST /pairing` with the owner's setup token. The host is given only the token's SHA-256. */
export async function answerSetup({ method, path, authorization, setupDigest, relay, signer, store, now }) {
  if (path === '/healthz') return { status: 200, body: null };
  if (path !== '/pairing') return { status: 404, body: null };
  if (method !== 'POST') return { status: 405, body: null };
  const token = /^Bearer ([\w-]{32,128})$/.exec(authorization ?? '')?.[1];
  // Digests of equal length are compared, so timing says nothing about the token.
  if (!setupDigest || !token || await secretKey(token) !== setupDigest) return { status: 403, body: null };
  return { status: 200, body: { relay, relayKey: signer.key, code: await allowPairing({ store, now }) } };
}

/** The role for a new WebSocket, or null to refuse it. The origin only keeps other sites' pages out. */
export function admit({ path, origin, guestOrigin, guests }) {
  if (path === '/installation') return 'installation';
  if (path !== '/guest' || guests >= HOST_LIMITS.guests) return null;
  return !guestOrigin || !origin || origin === guestOrigin ? 'guest' : null;
}
