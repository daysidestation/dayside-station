/** The two-screen game routes (`/api/v1/piano-games/together`). */
export const TOGETHER_BASE = '/api/v1/piano-games/together';

/**
 * Every call resolves to `{ ...body, error: null, status }`, or to `{ error, message, status, invitation?, why? }` for
 * an answer the server refused. It never throws: a lost connection is `{ error: 'network', status: 0 }`.
 */
export function createTogetherApi({ fetchImpl = globalThis.fetch?.bind(globalThis) } = {}) {
  async function call(path, { method = 'GET', body } = {}) {
    try {
      const res = await fetchImpl(`${TOGETHER_BASE}${path}`, {
        method,
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      });
      let payload = null;
      try { payload = await res.json(); } catch { payload = null; }
      if (res.ok) return { ...payload, error: null, status: res.status };
      return {
        error: payload?.error ?? `http_${res.status}`, message: payload?.message ?? null, status: res.status,
        ...(payload?.invitation ? { invitation: payload.invitation } : {}),
        ...(payload?.why ? { why: payload.why } : {}),
      };
    } catch (error) {
      return { error: 'network', status: 0, message: error?.message };
    }
  }
  const post = (path, body) => call(path, { method: 'POST', body: body ?? {} });
  const id = (invitationId) => encodeURIComponent(invitationId);
  return {
    lobby: ({ title, screenId }) => call(`/lobby?title=${encodeURIComponent(title)}&screenId=${encodeURIComponent(screenId)}`),
    invite: ({ title, from, to, timing }) => post('/invitations', { title, from, to, ...(timing ? { timing } : {}) }),
    cancel: (invitationId, { by }) => post(`/invitations/${id(invitationId)}/cancel`, { by }),
    answer: (invitationId, { by, play, invitee }) => post(`/invitations/${id(invitationId)}/answer`, { by, play, ...(invitee ? { invitee } : {}) }),
    report: (invitationId, { by, blocked }) => post(`/invitations/${id(invitationId)}/report`, { by, blocked }),
    screen: (screenId) => call(`/screens/${encodeURIComponent(screenId)}`),
  };
}

export default createTogetherApi;
