import { daysideApiResponse } from '../../../../../frontend/src/lib/api.mjs';

// An unsigned browser asks a parent's phone to open one meeting on a screen
// (meeting-approvals). The invitation travels only in the POST body.
const BASE = '/api/v1/meeting-approvals/screens';
const directFetch = (url, options) => fetch(url, { ...options, redirect: 'error', cache: 'no-store' });
const SAFE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const ASK = /^[a-zA-Z0-9-]{8,64}$/;
const states = new Set(['pending', 'opening', 'launched', 'failed', 'denied', 'expired', 'closed']);

async function call(path, init) {
  try {
    const response = await daysideApiResponse(path, init, directFetch);
    return { status: response.status, body: await response.json().catch(() => null) };
  } catch {
    return null;
  }
}

/** `[{id, label, parents: [{id, name}]}]`, or `[]`. */
export async function fetchAskableScreens({ signal } = {}) {
  const result = await call(BASE, { signal, withContentType: false });
  const screens = result?.status === 200 && Array.isArray(result.body?.screens) ? result.body.screens : [];
  return screens.filter(s => typeof s?.id === 'string' && SAFE.test(s.id) && typeof s.label === 'string'
    && Array.isArray(s.parents) && s.parents.length);
}

/** `{ok: true, askId}` or `{ok: false, code}`. */
export async function askParent(deviceId, { approverId, url, signal }) {
  if (!SAFE.test(deviceId)) return { ok: false, code: 'INVALID' };
  const result = await call(`${BASE}/${deviceId}/asks`, { method: 'POST', data: { approverId, url }, signal });
  if (result?.status === 201 && typeof result.body?.askId === 'string' && ASK.test(result.body.askId)) {
    return { ok: true, askId: result.body.askId };
  }
  return { ok: false, code: typeof result?.body?.code === 'string' ? result.body.code : 'UNAVAILABLE' };
}

/** `{state, observedInFront?, reason?}`; a failed read is `{state: 'unknown'}` so the page tries again. */
export async function askStatus(deviceId, askId, { signal } = {}) {
  if (!SAFE.test(deviceId) || !ASK.test(askId)) return { state: 'closed' };
  const result = await call(`${BASE}/${deviceId}/asks/${askId}`, { signal, withContentType: false });
  const state = result?.status === 200 ? result.body?.state : null;
  if (!states.has(state)) return { state: 'unknown' };
  return { state, ...(state === 'launched' ? { observedInFront: result.body.observedInFront === true } : {}),
    ...(state === 'failed' && typeof result.body.reason === 'string' ? { reason: result.body.reason } : {}) };
}

export async function cancelAsk(deviceId, askId) {
  if (!SAFE.test(deviceId) || !ASK.test(askId)) return;
  await call(`${BASE}/${deviceId}/asks/${askId}`, { method: 'DELETE' });
}
