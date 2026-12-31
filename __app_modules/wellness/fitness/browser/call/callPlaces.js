import { useLayoutEffect, useState, useSyncExternalStore } from 'react';

/**
 * Where Fitness has room for a call right now. Each place says so while it is on the page, and only the best one is used,
 * so the caller is never shown twice.
 *
 * card: the caller's picture. `sidebar` beside a workout, `rail` under the menu, `float` when both are hidden.
 * main: the area beside the sidebar, for something the caller opened. The newest one is on top.
 */
const RANK = { float: 0, rail: 1, sidebar: 2 };
let places = Object.freeze({ card: [], main: [] });
const listeners = new Set();
const set = next => { places = next; listeners.forEach(listener => listener()); };
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };

const best = type => (type === 'card'
  ? places.card.reduce((top, place) => (!top || RANK[place.kind] >= RANK[top.kind] ? place : top), null)
  : places.main.at(-1)) ?? null;

/** Offers a place while `active`. Answers whether this is the one to use. */
export function useCallPlace(type, { kind, active = true } = {}) {
  const [me] = useState(() => ({ kind }));
  useLayoutEffect(() => {
    if (!active) return undefined;
    set({ ...places, [type]: [...places[type], me] });
    return () => set({ ...places, [type]: places[type].filter(place => place !== me) });
  }, [active, me, type]);
  return useSyncExternalStore(subscribe, () => best(type) === me);
}

export const useHasCallPlace = type => useSyncExternalStore(subscribe, () => places[type].length > 0);
/** A timer fits beside the caller's picture, except in the narrow rail. */
export const useCardIsNarrow = () => useSyncExternalStore(subscribe, () => best('card')?.kind === 'rail');
