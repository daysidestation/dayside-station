import { daysideApiResponse } from '../../../../../frontend/src/lib/api.mjs';

const failures = new Set(['invalid', 'forbidden', 'busy', 'conflict', 'not_installed', 'not_allowed', 'refused', 'unavailable', 'unsupported']);
const directFetch = (url, options) => fetch(url, { ...options, redirect: 'error', cache: 'no-store' });

async function request(deviceId, signal, data) {
  if (typeof deviceId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(deviceId)) return null;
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
    return abort.signal.aborted ? null : { ok: response.ok, body };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

export async function zoomAvailability(deviceId, { signal } = {}) {
  const result = await request(deviceId, signal);
  return result?.ok && result.body?.available === true
    ? { available: true, wakeable: result.body.wakeable === true }
    : { available: false };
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
