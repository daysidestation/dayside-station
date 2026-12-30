import { daysideApiResponse } from '../../../../../frontend/src/lib/api.mjs';
import { refusalOf } from '../shared/refusal.js';

const failures = new Set(['invalid', 'forbidden', 'busy', 'conflict', 'not_installed', 'not_allowed', 'refused', 'unavailable', 'unsupported']);
const directFetch = (url, options) => fetch(url, { ...options, redirect: 'error', cache: 'no-store' });

const takesZoom = (deviceId) => typeof deviceId === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(deviceId);

async function request(deviceId, signal, data) {
  if (!takesZoom(deviceId)) return null;
  const abort = new AbortController();
  const cancel = () => abort.abort();
  if (signal?.aborted) return null;
  signal?.addEventListener('abort', cancel);
  // A launch may include up to 45 seconds of wake polling.
  const timer = setTimeout(cancel, data ? 75000 : 10000);
  try {
    const response = await daysideApiResponse(`/api/v1/device/${deviceId}/meetings/zoom`, {
      signal: abort.signal, method: data ? 'POST' : 'GET', data,
    }, directFetch);
    const body = await response.json();
    return abort.signal.aborted ? null : { ok: response.ok, status: response.status, body };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

/**
 * Whether Zoom can be opened on a device: `available`, and where that is false `reason`:
 * 'signed-out', 'not-permitted' or 'failed'. No reason: the device has no Zoom.
 */
export async function zoomAvailability(deviceId, { signal } = {}) {
  if (!takesZoom(deviceId)) return { available: false };
  const result = await request(deviceId, signal);
  if (result?.ok) return result.body?.available === true ? { available: true, wakeable: result.body.wakeable === true } : { available: false };
  if ([404, 422].includes(result?.status)) return { available: false };
  return { available: false, reason: refusalOf(result) ?? 'failed' };
}

export async function joinZoom(deviceId, { url, dispatchId, signal }) {
  const result = await request(deviceId, signal, { url, dispatchId });
  const body = result?.body;
  if (result?.ok && body?.status === 'launched' && body.dispatchId === dispatchId
      && (body.observedInFront === true || body.observedInFront === null)) {
    return { status: 'launched', observedInFront: body.observedInFront, dispatchId };
  }
  if (!result?.ok && failures.has(body?.status)) return { status: body.status };
  return { status: 'unconfirmed' };
}
