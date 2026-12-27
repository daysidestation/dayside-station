import { useMemo, useSyncExternalStore } from 'react';

// The owner-keyed diary outlives its tiles. Give each date a fresh store so
// commands that finish on an earlier day only update that day's draft.
export function useMealDrafts(date) {
  return useMemo(() => new Map(), [date]);
}

export function useMealField(drafts, key, initial) {
  const field = useMemo(() => {
    if (drafts.has(key)) return drafts.get(key);
    let value = initial;
    const listeners = new Set();
    const state = {
      read: () => value,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      set(change) {
        const next = typeof change === 'function' ? change(value) : change;
        if (!Object.is(value, next)) {
          value = next;
          listeners.forEach(listener => listener());
        }
        return next;
      },
    };
    drafts.set(key, state);
    return state;
  }, [drafts, key]);
  return [useSyncExternalStore(field.subscribe, field.read), field.set];
}
