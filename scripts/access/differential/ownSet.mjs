import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { compare } from './compare.mjs';

/** The requests and the filling of a set given with `--set`. A set that is not one stops the run: it never becomes the main set. */
export function readOwnSet(module, callers) {
  const refuse = why => { throw new Error('--set: ' + why); };
  const { requests, prepare } = module ?? {};
  if (!Array.isArray(requests) || !requests.length) refuse('the file must export a list of requests');
  if (prepare !== undefined && typeof prepare !== 'function') refuse('prepare must be a function');
  const seen = new Set();
  for (const row of requests) {
    if (typeof row?.id !== 'string' || !row.id || seen.has(row.id)) refuse('every request needs an id of its own');
    seen.add(row.id);
    if (!callers.includes(row.as)) refuse(`${row.id} names an unknown caller`);
    if (!/^[A-Z]+$/.test(row.method ?? '') || !/^\/[^/]/.test(row.path ?? '')) refuse(`${row.id} needs a method and a path`);
  }
  return { requests, prepare: prepare ?? (() => {}) };
}

/** For --set, only a successful Warn request can establish admission or refusal in the scoped run. */
export function compareOwnSet({ legacy, enforcing }) {
  const { differences } = compare({ legacy, enforcing });
  const byId = new Map(differences.map(row => [row.id, row]));
  const scoped = new Map(enforcing.map(row => [row.id, row.status]));
  const success = status => status >= 200 && status < 300;
  for (const { id, status: legacyStatus, verdict, reason } of legacy) {
    const enforcingStatus = scoped.get(id);
    if (success(legacyStatus) && (success(enforcingStatus) || enforcingStatus === 401 || enforcingStatus === 403)) continue;
    byId.set(id, { id, kind: 'other', legacyStatus, verdict, reason: reason ?? null, enforcingStatus, known: false });
  }
  return { agree: legacy.length - byId.size, differences: [...byId.values()] };
}

const KINDS = ['tcp', 'udp', 'program'];
/** How often the server tried each kind, while it started and while it was asked. */
export function countAttempts(text) {
  const counts = { start: { tcp: 0, udp: 0, program: 0 }, requests: { tcp: 0, udp: 0, program: 0 } };
  let phase = 'start';
  for (const line of text.split('\n').filter(Boolean)) {
    if (Object.hasOwn(counts, line)) phase = line;
    else if (KINDS.includes(line)) counts[phase][line] += 1;
    else throw new Error('An unknown line in the record of attempts');
  }
  return counts;
}

/** Each measured start gets its own prefix, even if a child PID is reused. */
export function displayMarker(root, mode) {
  return join(root, 'private', 'display-' + mode + '-' + randomBytes(16).toString('hex'));
}

function readDisplayMarker(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

/** The app can answer while recording is still starting. Sign-in is the first request. */
export async function measureOwnSet({ server, marker, phase, sendAll, timeoutMs = 600_000,
  now = () => performance.now(), pause = delay, readMarker = readDisplayMarker }) {
  const until = now() + timeoutMs;
  const file = marker + '-' + server.pid;
  for (;;) {
    if (server.exitCode !== null || server.signalCode) throw new Error('The installation exited before the display was ready');
    const remaining = until - now();
    if (remaining <= 0) throw new Error('The recording display did not start in time');
    if (readMarker(file) === 'ready') break;
    await pause(Math.min(20, remaining));
  }
  phase('requests');
  return sendAll();
}

export function setExitCode(comparison, attempts) {
  return Object.values(attempts.requests).some(count => count > 0) ? 1 : comparison;
}

/** The shared wrapper closes the child before returning. Check its final status before publishing rows. */
export async function withMeasuredServer(start, work, attempts, stderr = console.error) {
  let child;
  let workError;
  try {
    const rows = await start(async server => {
      child = server;
      try {
        return await work(server);
      } catch (error) {
        workError = error;
        throw error;
      }
    });
    const { exitCode, signalCode } = child;
    // The wrapper sends SIGTERM and falls back to SIGKILL if the child has not closed.
    const stopped = exitCode === null && ['SIGTERM', 'SIGKILL'].includes(signalCode);
    if (exitCode !== 0 && !stopped) throw new Error('The measured installation exited with ' + (exitCode ?? signalCode));
    return rows;
  } catch (error) {
    // A failed measurement has no complete report. Keep the original failure even if diagnostics fail.
    try {
      stderr(JSON.stringify({ attempts: attempts() }));
    } catch {
      // The counter may itself be unavailable or invalid.
    }
    throw workError ?? error;
  }
}
