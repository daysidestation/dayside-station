const subtle = () => globalThis.crypto?.subtle;

function toBase64(bytes) {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function derInteger(bytes) {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start += 1;
  const value = bytes.slice(start);
  const needsSignByte = (value[0] & 0x80) !== 0;
  const body = needsSignByte ? Uint8Array.from([0, ...value]) : value;
  return Uint8Array.from([0x02, body.length, ...body]);
}

function derSignature(raw) {
  const bytes = new Uint8Array(raw);
  if (bytes.length !== 64) throw new Error('Unexpected P-256 signature length');
  const r = derInteger(bytes.slice(0, 32));
  const s = derInteger(bytes.slice(32));
  const body = Uint8Array.from([...r, ...s]);
  return Uint8Array.from([0x30, body.length, ...body]);
}

/** Generate an origin-local P-256 keypair with an unextractable signing key. */
export async function createStationKey() {
  const cryptoSubtle = subtle();
  if (!cryptoSubtle) throw new Error('WebCrypto is unavailable');
  const generated = await cryptoSubtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const [privateBytes, publicBytes] = await Promise.all([
    cryptoSubtle.exportKey('pkcs8', generated.privateKey),
    cryptoSubtle.exportKey('spki', generated.publicKey),
  ]);
  const [privateKey, publicKey] = await Promise.all([
    cryptoSubtle.importKey('pkcs8', privateBytes, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']),
    cryptoSubtle.importKey('spki', publicBytes, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']),
  ]);
  new Uint8Array(privateBytes).fill(0);
  return { privateKey, publicKey };
}

/** Sign a station challenge and return the DER ECDSA encoding expected by Node. */
export async function signStation(key, challenge) {
  if (!key || key.extractable || typeof challenge !== 'string' || !challenge) {
    throw new TypeError('A nonextractable station key and challenge are required');
  }
  const raw = await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(challenge));
  return toBase64(derSignature(raw));
}

export async function exportStationPublicKey(key) {
  if (!key || key.type !== 'public' || key.algorithm?.namedCurve !== 'P-256') {
    throw new TypeError('A P-256 public station key is required');
  }
  return toBase64(await subtle().exportKey('spki', key));
}
