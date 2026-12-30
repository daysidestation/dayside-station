/**
 * Debounce stage factory. Per-key sliding window with prune-on-check. `set` may
 * name a window of its own (a source's `guards.debounce.windowMs`).
 * Mirrors the 30s window semantics previously inline in TriggerDispatchService.
 * Layer: APPLICATION.
 * @module applications/trigger/guards/debounce
 */
export function createDebounce({ windowMs = 30000 } = {}) {
  const recent = new Map(); // key -> { ts, windowMs }
  const prune = (now) => {
    for (const [k, entry] of recent) if (now - entry.ts > entry.windowMs) recent.delete(k);
  };
  return {
    check(key, now) {
      prune(now);
      const last = recent.get(key);
      if (last && now - last.ts < last.windowMs) return { debounced: true, sinceMs: now - last.ts };
      return { debounced: false };
    },
    set(key, now, keyWindowMs = windowMs) { recent.set(key, { ts: now, windowMs: keyWindowMs }); },
    delete(key) { recent.delete(key); },
  };
}
export default createDebounce;
