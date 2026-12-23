/**
 * The fence around the test-harness roles.
 *
 * Harness roles can do almost anything, so they are kept to installations that are
 * made of invented data, and permissions play no part in that decision. All of these
 * must hold, or the server does not start:
 *
 * - DAYSIDE_ENV is exactly one of the test environments. Unset, unknown and production
 *   values fail.
 * - The data folder carries a marker the fixture generator wrote for that very folder.
 *   A copied marker names another folder and fails.
 * - The run key is a private file outside the data folder, and it is the key the marker
 *   was written for.
 * - The process was started with outbound capture (scripts/harness/outbound.cjs).
 *
 * An installation with no harness settings skips all of it: `openSyntheticFence` answers
 * null and no harness code is loaded.
 */
import { createHash } from 'node:crypto';
import { join, relative, isAbsolute } from 'node:path';
import { getLinkStats, readOwnedPrivateText, readTextFromPath, resolveRealPathStrict, writeFileExclusive } from '#system/utils/FileIO.mjs';

export const SYNTHETIC_MARKER = '.dayside-synthetic.json';
export const OUTBOUND_CAPTURE = Symbol.for('dayside.outbound-capture');
const schema = 'dayside-synthetic/v1';
const testEnvironments = new Set(['test', 'staging', 'rehearsal']);
const settings = ['DAYSIDE_HARNESS_URL', 'DAYSIDE_HARNESS_KEY_FILE'];
const keyId = key => createHash('sha256').update(key).digest('hex');
const inside = (parent, child) => {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith('..') && !isAbsolute(path));
};

export function isTestEnvironment(value) {
  return testEnvironments.has(value);
}

/** Called by the fixture generator only, for a folder it has just created. */
export function writeSyntheticMarker(dataDir, { installationId, key }) {
  const marker = { schema, installationId, dataRoot: resolveRealPathStrict(dataDir), keyId: keyId(key) };
  writeFileExclusive(join(dataDir, SYNTHETIC_MARKER), JSON.stringify(marker) + '\n', { mode: 0o600 });
  return marker;
}

function readMarker(dataDir) {
  const file = join(dataDir, SYNTHETIC_MARKER);
  if (!getLinkStats(file).isFile()) throw new Error('not a file');
  const marker = JSON.parse(readTextFromPath(file));
  if (marker?.schema !== schema || !/^[a-z0-9][a-z0-9-]{2,60}$/.test(marker.installationId)
      || marker.dataRoot !== resolveRealPathStrict(dataDir)) throw new Error('not this folder');
  return marker;
}

function readKey(file, dataDir, uid) {
  if (!isAbsolute(file ?? '')) throw new Error('no key file');
  if (inside(resolveRealPathStrict(dataDir), resolveRealPathStrict(file))) throw new Error('not private');
  const key = readOwnedPrivateText(file, { uid, maxBytes: 128 }).trim();
  if (!/^h1_[A-Za-z0-9_-]{43}$/.test(key)) throw new Error('not a run key');
  return key;
}

function listenerFor(url) {
  const origin = new URL(url);
  const port = Number(origin.port);
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !port || origin.origin !== url) throw new Error('not loopback');
  return { host: '127.0.0.1', port };
}

/** @returns {null | {installationId: string, dataRoot: string, key: string, host: string, port: number, effects: object}} */
export function openSyntheticFence({ env, dataDir, uid = process.getuid?.(), capture = globalThis[OUTBOUND_CAPTURE] }) {
  if (!settings.some(name => env[name])) return null;
  const refuse = why => { throw new Error('Test harness settings are present but this installation may not use them: ' + why); };
  if (!isTestEnvironment(env.DAYSIDE_ENV)) refuse('it is not marked as a test environment');
  let marker, key, listener;
  try { marker = readMarker(dataDir); } catch { refuse('its data folder has no valid synthetic marker'); }
  try { key = readKey(env.DAYSIDE_HARNESS_KEY_FILE, dataDir, uid); } catch { refuse('its run key is missing or not private'); }
  if (marker.keyId !== keyId(key)) refuse('the run key belongs to another installation');
  try { listener = listenerFor(env.DAYSIDE_HARNESS_URL); } catch { refuse('the harness address is not a loopback address'); }
  if (typeof capture?.list !== 'function') refuse('outbound capture is not active');
  return Object.freeze({ installationId: marker.installationId, dataRoot: marker.dataRoot, key, ...listener, effects: capture });
}
