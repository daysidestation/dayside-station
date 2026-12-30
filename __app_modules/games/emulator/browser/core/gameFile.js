// What the server's answer for a game file means for the start (codes of `gameStartFailures.mjs`). Any other answer
// has no code of its own.
const FAILURES = Object.freeze({ 401: 'ROM_REFUSED', 403: 'ROM_REFUSED', 404: 'NO_COPY' });
const LOOK_MS = 5000;

/** @returns {'NO_COPY'|'ROM_REFUSED'|undefined} */
export const gameFileFailure = (status) => FAILURES[status];

/**
 * Asks for the game file before a core that loads it by itself: such a core says nothing about a file it cannot
 * get, and is only given up after a minute. Throws with `startFailure` when the file is missing or refused. A look
 * that fails in any other way decides nothing: the core tries for itself.
 */
export async function checkGameFile(romUrl, { fetchImpl, waitMs = LOOK_MS } = {}) {
  if (typeof fetchImpl !== 'function') return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), waitMs);
  let startFailure;
  try { startFailure = gameFileFailure((await fetchImpl(romUrl, { signal: controller.signal })).status); }
  catch { /* no answer: the core tries for itself */ }
  // Only the answer was wanted, not the file.
  finally { clearTimeout(timer); controller.abort(); }
  if (startFailure) throw Object.assign(new Error('The game file could not be read'), { startFailure });
}
