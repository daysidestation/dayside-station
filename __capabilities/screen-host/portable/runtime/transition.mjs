import { createScope } from './scope.mjs';

export function createSlot(host) {
  let active = null;
  let pending;

  function revoke() {
    pending = undefined;
    const previous = active;
    active = null;
    previous?.revoke();
  }

  async function check(request) {
    try {
      return await host.check(request);
    } catch {
      return 'unavailable';
    }
  }

  async function replace(request) {
    if (pending) return 'busy';
    const attempt = Symbol('replacement');
    pending = attempt;
    const previous = active;
    try {
      const decision = await check(request);
      if (pending !== attempt || active !== previous) return 'stale';
      if (decision !== 'ready') return decision;

      if (previous) {
        // Coalesced closes keep the first caller's result. Only our own token
        // authorizes continuing the replacement instead of exiting the host.
        const outcome = await previous.close(attempt);
        if (pending !== attempt) return 'stale';
        if (outcome !== 'closed') return outcome;

        const recheck = await check(request);
        if (pending !== attempt) return 'stale';
        if (recheck !== 'ready') {
          host.onExit();
          return recheck;
        }
      }

      const scope = createScope(result => {
        if (active !== scope) return;
        active = null;
        if (pending && result === pending) return;
        pending = undefined;
        host.onExit(result);
      });
      active = scope;
      try {
        scope.own(host.mount(request, scope));
      } catch {
        if (active !== scope) return 'stale';
        active = null;
        scope.revoke();
        if (pending !== attempt) return 'stale';
        if (previous) host.onExit();
        return 'unavailable';
      }
      return active === scope ? 'ready' : 'stale';
    } finally {
      if (pending === attempt) pending = undefined;
    }
  }

  return { replace, current: () => active, revoke };
}
