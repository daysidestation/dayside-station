import { useSyncExternalStore } from 'react';

/** The keys one person holds. Outside React, so a note redraws its keyboard and nothing around it. */
export function createKeyBoard() {
  let held = new Map();
  const listeners = new Set();
  const set = next => { held = next; listeners.forEach(tell => tell()); };
  return {
    note(note, velocity) {
      if (!velocity && !held.has(note)) return;
      const next = new Map(held);
      if (velocity) next.set(note, { velocity }); else next.delete(note);
      set(next);
    },
    replace(notes) { set(new Map(notes.map(note => [note, { velocity: 80 }]))); },
    clear() { if (held.size) set(new Map()); },
    held: () => [...held.keys()],
    subscribe(tell) { listeners.add(tell); return () => listeners.delete(tell); },
    getSnapshot: () => held,
  };
}

export const useHeldKeys = board => useSyncExternalStore(board.subscribe, board.getSnapshot);
