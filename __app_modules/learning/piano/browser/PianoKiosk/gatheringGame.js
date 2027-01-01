import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';

/**
 * What the piano's gathering and its games know of each other. The listener that follows the gathering is mounted for the
 * whole kiosk, and the school lock, the exercise and the board come and go on their own addresses, so they meet here.
 *
 * - `game`: the game the gathering has open at the piano, as `{ gameId, learnerId, paid }`, while it is not over.
 * - `door`: 'locked' while a school lock is on the screen, 'open' while a game or its exercise is, null anywhere else.
 * - `board`: the id of the live game whose board is on the screen.
 */
let state = { game: null, door: null, board: null };
const listeners = new Set();
/** The games of the gathering, also one that waits. */
const held = new Set();
/** Boards that were on the screen since the page was loaded. */
const shown = new Set();
/** gathering id → the number of the last screen that was opened for it. */
const obeyed = new Map();
let doors = [];

function set(patch) {
  if (Object.keys(patch).every((key) => state[key] === patch[key])) return;
  state = { ...state, ...patch };
  for (const listener of [...listeners]) listener();
}
const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };

export const useGatheringGame = () => useSyncExternalStore(subscribe, () => state.game);
export const useDoor = () => useSyncExternalStore(subscribe, () => state.door);
export const useBoard = () => useSyncExternalStore(subscribe, () => state.board);

/** From the gathering: the game it has open here, or null. */
export function nameGame(game) {
  if (game) held.add(game.gameId);
  set({ game });
}
/** The gathering is over, or somebody else is at the piano. */
export function letGo() {
  held.clear();
  set({ game: null });
}
/** True while the gathering keeps this game, so that leaving its screen does not leave the game. */
export const isHeld = (gameId) => held.has(gameId);

/** True once for each new `number` of a gathering. */
export function isNewScreen(gatheringId, number) {
  if (number <= (obeyed.get(gatheringId) ?? 0)) return false;
  obeyed.set(gatheringId, number);
  return true;
}

/** From a lock, an exercise or a game: what is on the screen for as long as this is mounted. */
export function useDoorIs(door) {
  useLayoutEffect(() => {
    if (!door) return undefined;
    const mine = { door };
    const change = (next) => { doors = next; set({ door: doors.at(-1)?.door ?? null }); };
    change([...doors, mine]);
    return () => change(doors.filter((each) => each !== mine));
  }, [door]);
}

/** From the live game: its board is on the screen. */
export function useBoardIs(gameId) {
  useEffect(() => {
    if (!gameId) return undefined;
    shown.add(gameId);
    set({ board: gameId });
    return () => set({ board: null });
  }, [gameId]);
}

/**
 * From the exercise before a match. A page that was loaded again in the middle of a gathering's game stands before it a
 * second time. The gathering remembers that the exercise was played, so the match opens at once. A game whose board this
 * page has shown already is not that case: then the exercise is for the next one.
 */
export function useMatchOfGathering({ gameId, learnerId, onPassed }) {
  useDoorIs('open');
  const game = useGatheringGame();
  const opened = useRef(false);
  const open = gameId === 'chess-live' && Boolean(game?.paid) && game.learnerId === learnerId && !shown.has(game.gameId);
  useEffect(() => {
    if (!open || opened.current) return;
    opened.current = true;
    onPassed();
  }, [open, onPassed]);
}

/** What a page that loads again knows: nothing. For tests. */
export function forgetGatheringGame() {
  held.clear();
  shown.clear();
  obeyed.clear();
  doors = [];
  set({ game: null, door: null, board: null });
}
