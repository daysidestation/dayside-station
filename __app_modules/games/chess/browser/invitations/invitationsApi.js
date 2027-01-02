import { LIVE_CHESS_BASE } from '../liveChessApi.js';

/**
 * The invitation routes of the live chess API. Like the live game's, every call resolves to
 * `{ ..., error, status }` and never throws for an answer the server gave.
 */
export function createInvitationsApi(fetchImpl = globalThis.fetch?.bind(globalThis)) {
  async function post(path, body) {
    try {
      const res = await fetchImpl(`${LIVE_CHESS_BASE}/invitations${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      });
      let payload = null;
      try { payload = await res.json(); } catch { payload = null; }
      if (res.ok) return { ...payload, error: null, status: res.status };
      return { error: payload?.error ?? `http_${res.status}`, message: payload?.message ?? null, status: res.status };
    } catch (error) {
      return { error: 'network', status: 0, message: error?.message };
    }
  }
  return {
    hello: (body) => post('/hello', body),
    invite: (body) => post('', body),
    answer: (id, body) => post(`/${encodeURIComponent(id)}/answer`, body),
    cancel: (id, body) => post(`/${encodeURIComponent(id)}/cancel`, body),
  };
}
