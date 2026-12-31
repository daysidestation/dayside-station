/**
 * Debounce stage factory. Per-key sliding window with prune-on-check. `set` may
 * name a window of its own (a source's `guards.debounce.windowMs`), and a `note`
 * that `check` hands back when it debounces a repeat of the key.
 * Mirrors the 30s window semantics previously inline in TriggerDispatchService.
 * Layer: APPLICATION.
 * @module applications/trigger/guards/debounce
 */
export function createDebounce({ windowMs = 30000 } = {}) {
  const recent = new Map(); // key -> { ts, windowMs, note }
  const prune = (now) => {
    for (const [k, entry] of recent) if (now - entry.ts > entry.windowMs) recent.delete(k);
  };
  return {
    check(key, now) {
      prune(now);
      const last = recent.get(key);
      if (last && now - last.ts < last.windowMs) return { debounced: true, sinceMs: now - last.ts, ...(last.note ? { note: last.note } : {}) };
      return { debounced: false };
    },
    set(key, now, keyWindowMs = windowMs, note = null) { recent.set(key, { ts: now, windowMs: keyWindowMs, note }); },
    delete(key) { recent.delete(key); },
  };
}
export default createDebounce;
