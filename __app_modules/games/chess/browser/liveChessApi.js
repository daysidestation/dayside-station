/**
 * The live chess routes (`/api/v1/piano-games/chess/live`), for both screens.
 *
 * Never throws for an answer the server gave: every call resolves to
 * `{ game, error, status }`. A refusal (409) carries the board as it is, so the
 * caller merges `game` either way and the screen catches up with the truth.
 * Only a network failure leaves `game` null (`error: 'network'`).
 */
export const LIVE_CHESS_BASE = '/api/v1/piano-games/chess/live';

export function createLiveChessApi(fetchImpl = globalThis.fetch?.bind(globalThis)) {
  async function call(path, { method = 'GET', body, keepalive } = {}) {
    try {
      const res = await fetchImpl(`${LIVE_CHESS_BASE}${path}`, {
        method,
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
        ...(keepalive && { keepalive }),
      });
      let payload = null;
      try { payload = await res.json(); } catch { payload = null; }
      if (res.ok) return { ...payload, error: null, status: res.status };
      return { game: payload?.game ?? null, games: null, error: payload?.error ?? `http_${res.status}`, status: res.status };
    } catch (error) {
      return { game: null, games: null, error: 'network', status: 0, message: error?.message };
    }
  }
  const post = (path, body, options) => call(path, { ...options, method: 'POST', body });
  return {
    list: () => call(''),
    get: (id) => call(`/${encodeURIComponent(id)}`),
    offer: (body) => post('', body),
    join: (id, body) => post(`/${encodeURIComponent(id)}/join`, body),
    move: (id, body) => post(`/${encodeURIComponent(id)}/move`, body),
    presence: (id, body) => post(`/${encodeURIComponent(id)}/presence`, body),
    resign: (id, body) => post(`/${encodeURIComponent(id)}/resign`, body),
    answer: (id, body) => post(`/${encodeURIComponent(id)}/answer`, body),
    // Said as a page closes, too.
    leave: (id, body) => post(`/${encodeURIComponent(id)}/leave`, body, { keepalive: true }),
    end: (id, body) => post(`/${encodeURIComponent(id)}/end`, body),
    screens: (id) => call(`/${encodeURIComponent(id)}/screens`),
    showOn: (id, body) => post(`/${encodeURIComponent(id)}/screens`, body),
  };
}

/**
 * Which of two snapshots of one game is newer. A game the server re-hosted
 * after a restart starts its revisions again, so its creation time wins first.
 */
export function newerSnapshot(current, next) {
  if (!next) return current;
  if (!current || current.id !== next.id) return next;
  if (next.createdAt !== current.createdAt) return next.createdAt > current.createdAt ? next : current;
  return (next.revision ?? 0) >= (current.revision ?? 0) ? next : current;
}
