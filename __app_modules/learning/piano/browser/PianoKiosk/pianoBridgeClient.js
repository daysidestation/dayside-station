import { pagePiano } from './bridgeMidiOut.js';

/**
 * The piano doctor, in the Dayside Station app on the tablet. It checks each layer between
 * the piano and this page and fixes only the one that failed. The page asks it to
 * check or fix and reads its verdict; everything else happens natively.
 */

/** The doctor's latest verdict, advice and fix in progress, or null off the tablet. */
export function doctorSummary() {
  try { return pagePiano()?.doctor?.() ?? null; } catch { return null; }
}

/** Log a maintenance-panel event with the incident it happened in: opened, closed or action. */
export function markMaintenance(event, detail = {}) {
  try { return pagePiano()?.maintenance?.(event, detail) === true; } catch { return false; }
}

/**
 * The panel's page tools. Each answers `{ available: false }` (or null) when this tablet's
 * payload predates the tool, so the panel hides what it cannot do instead of failing.
 * Tool results are read as plain objects, as `doctor()` is; a promise is awaited.
 */
async function callTool(name, args = []) {
  const tool = pagePiano()?.[name];
  if (typeof tool !== 'function') return { available: false };
  try { return { available: true, value: await tool.apply(pagePiano(), args) }; } catch { return { available: true, value: undefined, failed: true }; }
}

/** The doctor, with its lease, JamCorder readings and fix steps; null off the tablet or on failure. */
export async function readDoctor() {
  const { value } = await callTool('doctor');
  return value && typeof value === 'object' ? value : null;
}

/** `{ outVerified, lastEchoAgoMs, rttMs }`, or null when the tablet has no `loopback()` tool. */
export async function readLoopback() {
  const { value } = await callTool('loopback');
  return value && typeof value === 'object' ? value : null;
}

/** The tablet's speaker object (`connected`, `proxyReady`, `bondState`, `lastError`), or null. */
export async function readSpeaker() {
  const { value } = await callTool('speaker');
  return value && typeof value === 'object' ? value : null;
}

/**
 * Ask the doctor to check now. A test note that went out is evidence the piano may be
 * answering again; the check closes its incident at once instead of on the next minute.
 * True when the check was queued.
 */
export async function requestDoctorCheck() {
  const { available, value } = await callTool('checkDoctor');
  return available && value === true;
}

/** Start an echo probe. True when it started; false when the tool is missing or refused. */
export async function startProbe() {
  const { available, value } = await callTool('probe');
  return available && value === true;
}

/**
 * Start a person-run fix. `from` is null (the verdict picks the rung) or a rung; L4 needs `confirm`.
 * @returns {Promise<{started: boolean, reason: 'started'|'busy'|'unavailable'}>} busy: the tablet refused (a fix or another owner's lease)
 */
export async function startFix(from = null, confirm = false) {
  const { available, value } = await callTool('fixDoctor', [from, confirm]);
  if (!available) return { started: false, reason: 'unavailable' };
  return value === true ? { started: true, reason: 'started' } : { started: false, reason: 'busy' };
}

const FAILED_TEXT = 'The piano link did not come back.';

function fixResult(last) {
  if (last.fixed === true) return { ok: true, reason: 'fixed', recoveredAt: last.rung ?? null, verdict: last.verdict ?? null };
  if (last.advice) return { ok: false, reason: 'needs-a-person', verdict: last.advice };
  return { ok: false, reason: last.reason || 'not-fixed', verdict: FAILED_TEXT };
}

/** Ask the doctor to fix the failed layer, and wait for its answer. */
export async function resetPianoBridge({ timeoutMs = 240000, pollMs = 500 } = {}) {
  const piano = pagePiano();
  if (!piano?.fixDoctor) return { ok: false, reason: 'unavailable' };
  const before = piano.doctor()?.lastFix?.seq ?? 0;
  if (!piano.fixDoctor()) return { ok: false, reason: 'busy' };
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, Math.max(0, deadline - Date.now()))));
    const summary = piano.doctor();
    if (summary && !summary.fixing && summary.lastFix && summary.lastFix.seq !== before) return fixResult(summary.lastFix);
  }
  return { ok: false, reason: 'timeout' };
}

export default resetPianoBridge;
