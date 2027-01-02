import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';

/**
 * What the piano's gathering and its games know of each other. The listener that follows the gathering is mounted for the
 * whole kiosk, and the school lock, the exercise and the board come and go on their own addresses, so they meet here.
 *
 * - `game`: the game the gathering has open at the piano, as `{ gameId, learnerId, paid, key }`, while it is not over.
 *   `key` is the gathering's own for a game it made, and null for one that was offered at the piano.
 * - `door`: 'locked' while a school lock is on the screen, 'open' while a game or its exercise is, null anywhere else.
 * - `board`: the id of the live game whose board is on the screen.
 */
let state = { game: null, door: null, board: null };
const listeners = new Set();
/** The games that belong to a gathering, also one that waits: game id → gathering id. */
const held = new Map();
/** Games that this page saw end. */
const ended = new Set();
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
export function nameGame(game, gatheringId) {
  if (game) held.set(game.gameId, gatheringId);
  set({ game });
}
/** True while a gathering keeps this game, so that leaving its screen does not leave the game. That is so whoever is at the piano. */
export const isHeld = (gameId) => held.has(gameId);

// The number of the last screen that was opened for a gathering. It is kept for as long as the browser tab, so that a page
// that loads again does not fetch back a child who went somewhere else.
const keyOf = (gatheringId) => `piano-gathering:${gatheringId}`;
const obeyed = new Map();
function numberOf(gatheringId) {
  try { return Number(sessionStorage.getItem(keyOf(gatheringId))); } catch { return 0; }
}
/** True once for each new `number` of a gathering. */
export function isNewScreen(gatheringId, number) {
  if (number <= (obeyed.get(gatheringId) ?? numberOf(gatheringId))) return false;
  obeyed.set(gatheringId, number);
  try { sessionStorage.setItem(keyOf(gatheringId), String(number)); } catch { /* it then lasts until the page loads again */ }
  return true;
}

/** This gathering is over, and nothing of it is kept. */
export function forgetGathering(gatheringId) {
  for (const [gameId, owner] of held) if (owner === gatheringId) held.delete(gameId);
  obeyed.delete(gatheringId);
  try { sessionStorage.removeItem(keyOf(gatheringId)); } catch { /* nothing was kept */ }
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

/** From the live game: its board is on the screen, and whether the game is over. */
export function useBoardIs(gameId, isOver) {
  useEffect(() => { if (gameId && isOver) ended.add(gameId); }, [gameId, isOver]);
  useEffect(() => {
    if (!gameId) return undefined;
    set({ board: gameId });
    return () => set({ board: null });
  }, [gameId]);
}

/**
 * From the exercise before a match. Whoever comes back to a gathering's game, by themselves or because the page was loaded
 * again, stands before it a second time. The gathering remembers that the exercise was played, so the match opens at once.
 * When this page saw that game end, the exercise is for the next one.
 */
export function useMatchOfGathering({ gameId, learnerId, onPassed }) {
  const game = useGatheringGame();
  const opened = useRef(false);
  const mine = gameId === 'chess-live' && game?.learnerId === learnerId;
  useDoorIs(mine ? 'open' : null);
  const open = mine && game.paid && !ended.has(game.gameId);
  useEffect(() => {
    if (!open || opened.current) return;
    opened.current = true;
    onPassed();
  }, [open, onPassed]);
}

/** What the page itself knows when it loads again: nothing. What the browser tab keeps stays. For tests. */
export function forgetGatheringGame() {
  held.clear();
  ended.clear();
  obeyed.clear();
  doors = [];
  set({ game: null, door: null, board: null });
}
