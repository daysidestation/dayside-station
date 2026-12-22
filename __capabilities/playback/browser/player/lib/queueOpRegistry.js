import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'player-queue-op-registry' });
  return _logger;
}

// How long a transport command waits for its owner to answer before the sender is told it was accepted: under the
// 4 s a wake-and-load wait and the 5 s the server waits for an ack, so a slow owner (a renderer restart) is never
// reported as a refusal, and the phone never retries a command that is still being applied.
export const OUTCOME_WAIT_MS = 3000;

/**
 * An owner's return value as an answer. Only an explicit refusal (`{ ok: false, ... }`) or a failure is a refusal: a
 * handler that returns nothing, or a value, ran.
 * @returns {{ ok: true } | { ok: false, code: string, error: string }}
 */
export function outcomeOf(result) {
  if (result && typeof result === 'object' && result.ok === false) {
    return { ok: false, code: result.code ?? 'NOT_APPLIED', error: result.error ?? result.reason ?? 'The player did not apply the command' };
  }
  return { ok: true };
}

/**
 * Arbitrates screen-level play-now/play-next commands across mounted Players.
 *
 * A window CustomEvent is a broadcast: every Player listening to it mutates its
 * own queue. Fullscreen overlays can briefly coexist with a background player,
 * and auxiliary Players are legitimate in a few composite views, so broadcast
 * is never a safe transport. Registrations form a mount-order stack; only the
 * newest live Player receives a command, and removing it restores the prior
 * owner without letting a stale unregister clobber a newer one.
 * A registration's onDeactivate callback retires work from that foreground visit.
 * An optional payload.onResult observes the handler's settled return value;
 * dispatch's boolean still reports only owner presence. Retry uses the result
 * to acknowledge guarded admission instead of optimistic command receipt.
 */
export function createPlayerQueueOpRegistry() {
  const entries = [];

  const api = {
    register(handler, onDeactivate) {
      if (typeof handler !== 'function') return () => {};
      const previous = entries.at(-1);
      const entry = { handler, onDeactivate };
      entries.push(entry);
      previous?.onDeactivate?.();

      return () => {
        const index = entries.indexOf(entry);
        if (index < 0) return;
        const wasForeground = index === entries.length - 1;
        entries.splice(index, 1);
        if (wasForeground) entry.onDeactivate?.();
      };
    },

    /** Whether a Player is registered to take commands. */
    hasOwner() { return entries.length > 0; },

    /**
     * dispatch, answered by the owner's result: null when no Player is registered (nothing was dispatched), else a
     * promise of {@link outcomeOf} the owner's settled return value (a throw or a rejection is a refusal,
     * PLAYBACK_OWNER_ERROR). An owner that has not answered in `timeoutMs` has accepted the command and is still
     * applying it: the promise resolves ok then (and the late result is dropped), because a refusal here would be a lie.
     * @returns {Promise<{ok: boolean, code?: string, error?: string, slow?: boolean}>|null}
     */
    dispatchForResult(payload, { timeoutMs = OUTCOME_WAIT_MS } = {}) {
      let settle;
      const answer = new Promise((resolve) => { settle = resolve; });
      const timer = setTimeout(() => settle({ ok: true, slow: true }), timeoutMs);
      const dispatched = api.dispatch({ ...payload, onResult: (result) => { clearTimeout(timer); settle(outcomeOf(result)); } });
      if (!dispatched) { clearTimeout(timer); return null; }
      return answer;
    },

    dispatch(payload) {
      const current = entries.at(-1);
      if (!current) return false;
      try {
        const result = current.handler(payload);
        if (typeof payload?.onResult === 'function') {
          Promise.resolve(result).then(payload.onResult, error => payload.onResult({ ok: false, code: 'PLAYBACK_OWNER_ERROR', error: error?.message ?? String(error) }));
        } else if (result && typeof result.catch === 'function') {
          result.catch((err) => logger().warn('player.queue-op.handler-failed', {
            op: payload?.op,
            contentId: payload?.contentId,
            error: err?.message ?? String(err),
          }));
        }
      } catch (err) {
        payload?.onResult?.({ ok: false, code: 'PLAYBACK_OWNER_ERROR', error: err?.message ?? String(err) });
        logger().warn('player.queue-op.handler-failed', {
          op: payload?.op,
          contentId: payload?.contentId,
          error: err?.message ?? String(err),
        });
      }
      return true;
    },
  };
  return api;
}

let _singleton = null;

export function getPlayerQueueOpRegistry() {
  if (!_singleton) _singleton = createPlayerQueueOpRegistry();
  return _singleton;
}

export function __resetPlayerQueueOpRegistryForTests() {
  _singleton = null;
}

export default getPlayerQueueOpRegistry;
