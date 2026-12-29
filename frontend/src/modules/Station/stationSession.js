/**
 * A paired screen's own sign-in, for browsers (the Android shell has its own).
 *
 * The private key is made here, cannot be exported, and stays in this browser.
 * The session is a cookie the page cannot read. It lasts five minutes, so the
 * page renews it every minute.
 */
import { stationOrigin } from '../../lib/stationAddress.js';

const DATABASE = 'dayside-station';
const FLAG = 'dayside.station';
const RENEW_MS = 60_000;
const RETRY_MS = 5_000;
const base = '/api/v1/device/station/';

const base64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));

function store(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DATABASE, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('station');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const transaction = open.result.transaction('station', mode);
      const request = run(transaction.objectStore('station'));
      transaction.oncomplete = () => { open.result.close(); resolve(request.result); };
      transaction.onabort = transaction.onerror = () => { open.result.close(); reject(transaction.error); };
    };
  });
}
export const readStation = () => store('readonly', rows => rows.get('current'));
const writeStation = value => store('readwrite', rows => rows.put(value, 'current'));

async function post(action, body) {
  const response = await fetch(stationOrigin() + base + action, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw Object.assign(new Error('The screen sign-in was refused.'), { status: response.status });
  return response.json();
}

/** WebCrypto signs as two 32-byte numbers. The server reads the usual DER form. */
export function derSignature(raw) {
  const integer = bytes => {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) start += 1;
    const value = [...bytes.slice(start)];
    if (value[0] & 0x80) value.unshift(0);
    return [2, value.length, ...value];
  };
  const bytes = new Uint8Array(raw);
  const body = [...integer(bytes.slice(0, 32)), ...integer(bytes.slice(32))];
  return new Uint8Array([48, body.length, ...body]);
}

/** A background worker has no localStorage, and asks the database. */
function flag(paired) {
  if (typeof window === 'undefined') return;
  if (paired) window.localStorage.setItem(FLAG, '1');
  else window.localStorage.removeItem(FLAG);
}

/** Whether this browser was paired. Read before anything else, so it cannot wait on a database. */
export function isPairedScreen() {
  try { return window.localStorage.getItem(FLAG) === '1'; } catch { return false; }
}

/** The key this browser asks with. Kept, so a reload shows the same code. */
export async function pairingKey() {
  const saved = await readStation();
  if (saved && !saved.credentialId) return saved;
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const next = { privateKey, publicKey: base64(await crypto.subtle.exportKey('spki', publicKey)) };
  await writeStation(next);
  flag(false);
  return next;
}

/** A code to show, or the screen's name once an administrator approved it. */
export async function askToPair(key) {
  const answer = await post('pair', { publicKey: key.publicKey });
  if (answer.paired) await keepPairing(key, answer.paired);
  return answer;
}

/** `paired`: `{ householdId, credentialId, id }`, from the station or from the program that set this browser up. */
export async function keepPairing(key, paired) {
  await writeStation({ ...key, ...paired });
  flag(true);
}

/** Forgets the key. The station keeps its row until somebody removes it there. */
export async function forgetPairing() {
  await store('readwrite', rows => rows.delete('current'));
  flag(false);
}

/** For a page the session is a cookie it cannot read. A client of its own (`browser: false`) gets it in the answer. */
export async function openStationSession({ browser = true } = {}) {
  const station = await readStation();
  if (!station?.credentialId) throw Object.assign(new Error('This screen is not paired.'), { status: 401 });
  const { challenge } = await post('challenge', { credentialId: station.credentialId });
  // Sign only a challenge made for this screen.
  if (!challenge.startsWith(`dayside.station.session.v1~${station.householdId}~${station.credentialId}~`)) {
    throw new Error('Unexpected sign-in challenge.');
  }
  const raw = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, station.privateKey, new TextEncoder().encode(challenge));
  return post('session', { challenge, signature: base64(derSignature(raw)), ...(browser && { browser }) });
}

// A successful retry reloads the document. Until then the display stays closed.
let unavailable = false;
export const stationUnavailable = () => unavailable;
export function watchStation(listener) {
  window.addEventListener('dayside:station-unavailable', listener);
  return () => window.removeEventListener('dayside:station-unavailable', listener);
}

/**
 * Sign the screen in before the page asks for anything, and keep it signed in.
 * A page that started without a session reloads once it has one.
 */
export async function startStation({ reload = () => window.location.reload(), logger = null } = {}) {
  unavailable = false;
  // Requests then name this screen, not an anonymous browser. A screen may only speak for itself.
  const id = (await readStation().catch(() => null))?.id;
  if (id) window.__DAYSIDE_DEVICE_ID = id;
  let started = false;
  let timer;
  const renew = async () => {
    let next = RENEW_MS;
    try {
      await openStationSession();
      if (!started && timer) reload();
      started = true;
    } catch (error) {
      // Refused means unpaired or revoked. Pairing again is a person's decision,
      // so the page stays and the log says why.
      logger?.warn?.('station.session_failed', { status: error.status ?? null });
      if (!started || error.status === 401 || error.status === 403) {
        started = false;
        unavailable = true;
        window.dispatchEvent(new Event('dayside:station-unavailable'));
      }
      next = error.status === 401 ? RENEW_MS : RETRY_MS;
    }
    timer = setTimeout(renew, next);
  };
  await renew();
  return () => clearTimeout(timer);
}
