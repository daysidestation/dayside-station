/**
 * Dayside relay protocol, version 1: limits, message checks and signatures.
 * Runs in Node and in browsers. Reference: __docs/reference/sharing/relay-protocol-v1.md
 */
import schema from './messages.schema.json' with { type: 'json' };

export const VERSION = 1;
export const LABEL = 'dayside-relay/1';
export const LIMITS = Object.freeze({
  frameBytes: 32 * 1024, bodyChars: schema.$defs.request.properties.body.maxLength, heartbeatMs: 240_000, deadlineMs: 60_000, skewMs: 30_000,
  inFlight: 64, credit: 256, perSecond: 40, burst: 80, pairingMs: 10 * 60_000, proveMs: 10_000,
});

const encoder = new TextEncoder();
const fits = (rule, value) => {
  if ('const' in rule) return value === rule.const;
  if (rule.enum) return rule.enum.includes(value);
  if (rule.type === 'string') return typeof value === 'string' && value.length <= (rule.maxLength ?? Infinity)
    && (!rule.pattern || new RegExp(rule.pattern).test(value));
  if (rule.type === 'integer') return Number.isSafeInteger(value) && value >= (rule.minimum ?? -Infinity);
  if (rule.type === 'boolean') return typeof value === 'boolean';
  if (rule.type === 'array') return Array.isArray(value) && value.length <= (rule.maxItems ?? Infinity) && value.every(item => fits(rule.items, item));
  return false;
};

/** The parsed message, or an error code with the ID it named. The published schema is the only definition. */
export function read(text, sender) {
  if (typeof text !== 'string') return { code: 'bad_message' };
  if (encoder.encode(text).length > LIMITS.frameBytes) return { code: 'too_large' };
  let message;
  try { message = JSON.parse(text); } catch { return { code: 'bad_message' }; }
  const rule = message && typeof message === 'object' && Object.hasOwn(schema.$defs, message.type) ? schema.$defs[message.type] : null;
  if (!rule || (sender && rule['x-from'] !== 'any' && rule['x-from'] !== sender)
    || rule.required.some(name => !Object.hasOwn(message, name))
    || Object.entries(message).some(([name, value]) => !Object.hasOwn(rule.properties, name) || !fits(rule.properties[name], value))) {
    return { code: 'bad_message', ...(fits(schema.$defs.request.properties.id, message?.id) && { id: message.id }) };
  }
  return { message };
}
/** Whether a body fits its own limit and, once escaped, leaves the frame room for the rest. */
export const bodyFits = body => body.length <= LIMITS.bodyChars && encoder.encode(JSON.stringify(body)).length <= LIMITS.frameBytes - 2048;
export const frame = message => {
  const text = JSON.stringify(message);
  if (encoder.encode(text).length > LIMITS.frameBytes) throw Object.assign(new Error('too_large'), { code: 'too_large' });
  return text;
};

// ---- Signatures: ECDSA P-256 with SHA-256. Keys travel as SPKI, everything as base64url. ----
const EC = { name: 'ECDSA', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const { subtle } = globalThis.crypto;
const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const decode = text => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
const bytesOf = parts => encoder.encode(JSON.stringify([LABEL, ...parts]));

export const randomId = (bytes = 16) => encode(globalThis.crypto.getRandomValues(new Uint8Array(bytes)));

/** A key pair whose private half cannot be exported. */
export async function createSigner({ extractable = false } = {}) {
  return signerFrom(await subtle.generateKey(EC, extractable, ['sign', 'verify']));
}
export async function signerFrom(pair) {
  const key = encode(await subtle.exportKey('spki', pair.publicKey));
  return { key, pair, sign: async parts => encode(await subtle.sign(SIGN, pair.privateKey, bytesOf(parts))) };
}
export async function verify(key, parts, sig) {
  try {
    return await subtle.verify(SIGN, await subtle.importKey('spki', decode(key), EC, false, ['verify']), decode(sig), bytesOf(parts));
  } catch { return false; }
}
/** Proof of a one-time secret, bound to a key, without sending the secret. */
export async function secretKey(secret) {
  return encode(await subtle.digest('SHA-256', encoder.encode(secret)));
}
export async function proveSecret(stored, parts) {
  const key = await subtle.importKey('raw', encoder.encode(stored), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  return encode(await subtle.sign('HMAC', key, bytesOf(parts)));
}
export async function checkSecret(stored, parts, proof) {
  try {
    const key = await subtle.importKey('raw', encoder.encode(stored), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    return await subtle.verify('HMAC', key, decode(proof), bytesOf(parts));
  } catch { return false; }
}

// ---- What each signature covers. ----
export const signed = {
  challenge: ({ relay, installation, theirs, nonce }) => ['challenge', relay, installation, theirs, nonce],
  prove: ({ relay, installation, key, theirs, nonce }) => ['prove', relay, installation, key, theirs, nonce],
  pairing: ({ relay, installation, key, nonce }) => ['pairing', relay, installation, key, nonce],
  rotate: ({ relay, installation, epoch, key }) => ['rotate', relay, installation, epoch, key],
  redeem: ({ installation, invitation, key }) => ['redeem', installation, invitation, key],
  ask: (installation, m) => [m.type, installation, m.session, m.id, m.operation, m.resource, m.deadline, m.body],
  response: (installation, m) => ['response', installation, m.id, m.ok, m.code ?? '', m.body ?? ''],
  event: (installation, m) => ['event', installation, m.id, m.seq, m.body],
  close: (installation, m) => ['close', installation, m.id, m.code],
};

/** Full jitter, so a relay that restarts is not met by everyone at once. */
export const reconnectDelay = (attempt, random = Math.random) => Math.round(random() * Math.min(60_000, 1000 * 2 ** Math.min(attempt, 6)));
