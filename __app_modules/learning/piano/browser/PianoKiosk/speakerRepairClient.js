import { DaylightAPI } from '../../../../../frontend/src/lib/api.mjs';

/**
 * The backend's speaker repair (PianoBridgeSupervisorService): Fix opens an episode now, and the
 * status says which rung is running. Both answer `{ ok, ... }`; `unavailable` means this backend
 * predates the route (404), so the panel hides the speaker Fix instead of failing.
 */
const PATH = 'api/v1/piano/speaker/repair';

const refusal = (error) => (error?.status === 404 ? { ok: false, code: 'unavailable' }
  : error?.status === 409 ? { ok: false, code: 'busy', ...(error.body && typeof error.body === 'object' ? error.body : {}) }
    : { ok: false, code: 'request_failed', error: error?.message || 'request failed' });

/** Start a speaker repair for the tablet. A running episode answers `{ ok: false, code: 'busy' }`. */
export async function startSpeakerRepair(deviceId) {
  try {
    const body = await DaylightAPI(PATH, { deviceId }, 'POST');
    return body?.ok === false ? { ok: false, code: body.code || 'request_failed' } : { ok: true, episode: body?.episode ?? null };
  } catch (error) { return refusal(error); }
}

/** `{ ok: true, phase, rung, action, steps, lastResult }`, or `{ ok: false, code }`. */
export async function readSpeakerRepair(deviceId) {
  try {
    const body = await DaylightAPI(`${PATH}?deviceId=${encodeURIComponent(deviceId)}`);
    return body?.ok === true ? body : { ok: false, code: body?.code || 'request_failed' };
  } catch (error) { return refusal(error); }
}
