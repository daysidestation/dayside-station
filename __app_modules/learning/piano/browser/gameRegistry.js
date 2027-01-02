/**
 * Game Registry — maps game IDs to their component/hook lazy loaders and layout mode.
 *
 * layout modes:
 *   'replace'   — game takes over the entire PianoVisualizer viewport
 */
import { importWithReload, lazyWithReload } from '../../../../frontend/src/lib/chunkReload.js';

// All game code is code-split into lazy chunks. Wrap every dynamic import with
// stale-chunk reload recovery so a deploy that rotates asset hashes can never
// leave a game DOA on a long-lived tab — it hard-reloads to the fresh shell
// instead of failing into a blank Suspense. See lib/chunkReload.js.
const GAME_REGISTRY = {
  'card-game': {
    label: 'Battle Stadium', icon: 'game-battle-stadium', status: 'preview', family: 'external-runtime',
    menuHidden: true, // no tile on the tablet's Games menu until released
    component: () => importWithReload(() => import('./PianoCardGame/CardGame.jsx')),
    hook: () => importWithReload(() => import('./PianoCardGame/CardGame.jsx')),
    layout: 'replace',
    LazyComponent: lazyWithReload(() => import('./PianoCardGame/CardGame.jsx')),
  },
  'space-invaders': {
    label: 'Space Invaders', icon: 'game-space-invaders', status: 'released', family: 'note-stream',
    exerciseGate: true,
    component: () => importWithReload(() => import('./PianoSpaceInvaders/SpaceInvadersGame.jsx')),
    hook: () => importWithReload(() => import('./PianoSpaceInvaders/useSpaceInvadersGame.js')),
    layout: 'replace',
    LazyComponent: lazyWithReload(() => import('./PianoSpaceInvaders/SpaceInvadersGame.jsx')),
  },
  tetris: {
    label: 'Tetris', icon: 'game-tetris', status: 'released', family: 'bound-action',
    exerciseGate: true,
    component: () => importWithReload(() => import('./PianoTetris/PianoTetris.jsx')),
    hook: () => importWithReload(() => import('./PianoTetris/useTetrisGame.js')),
    layout: 'replace',
    LazyComponent: lazyWithReload(() => import('./PianoTetris/PianoTetris.jsx')),
  },
  flashcards: {
    label: 'Flashcards', icon: 'game-flashcards', status: 'released', family: 'prompt-response',
    exerciseGate: true,
    component: () => importWithReload(() => import('./PianoFlashcards/PianoFlashcards.jsx')),
    hook: () => importWithReload(() => import('./PianoFlashcards/useFlashcardGame.js')),
    layout: 'replace',
    LazyComponent: lazyWithReload(() => import('./PianoFlashcards/PianoFlashcards.jsx')),
  },
  hero: {
    label: 'Piano Hero', icon: 'game-hero', status: 'released', family: 'note-stream',
    exerciseGate: true,
    component: () => importWithReload(() => import('./PianoHeroGame/PianoHeroGame.jsx')),
    hook: () => importWithReload(() => import('./PianoHeroGame/PianoHeroGame.jsx')),
    layout: 'replace',
    LazyComponent: lazyWithReload(() => import('./PianoHeroGame/PianoHeroGame.jsx')),
  },
  'side-scroller': {
    label: 'Side Scroller', icon: 'game-side-scroller', status: 'released', family: 'bound-action',
    exerciseGate: true,
    component: () => importWithReload(() => import('./SideScrollerGame/SideScrollerGame.jsx')),
    hook: () => importWithReload(() => import('./SideScrollerGame/useSideScrollerGame.js')),
    layout: 'replace',
    LazyComponent: lazyWithReload(() => import('./SideScrollerGame/SideScrollerGame.jsx')),
  },
  chess: {
    label: 'Piano Chess', icon: 'game-chess', status: 'released', family: 'addressed-board',
    // This is a property of Chess, not of a particular launcher. Every host
    // that mounts this entry must put its configured match boundary in front of
    // it, including the office piano display.
    exerciseGate: true,
    // Starting Chess opens its lobby. Against a person the host opens `personAs` in its place: the same game on the
    // server's board, for somebody at another screen.
    personAs: 'chess-live',
    component: () => importWithReload(() => import('./PianoChessGame/PianoChessEntry.jsx')),
    hook: () => importWithReload(() => import('./PianoChessGame/PianoChessEntry.jsx')),
    layout: 'replace',
    LazyComponent: lazyWithReload(() => import('./PianoChessGame/PianoChessEntry.jsx')),
  },
  'connect-four': {
    label: 'Connect Four', icon: 'game-connect-four', status: 'released', family: 'addressed-board',
    exerciseGate: true,
    component: () => importWithReload(() => import('./PianoConnectFour/PianoConnectFour.jsx')),
    hook: () => importWithReload(() => import('./PianoConnectFour/PianoConnectFour.jsx')),
    layout: 'replace',
    LazyComponent: lazyWithReload(() => import('./PianoConnectFour/PianoConnectFour.jsx')),
  },
  checkers: {
    label: 'Piano Checkers', icon: 'game-checkers', status: 'released', family: 'addressed-board',
    exerciseGate: true,
    component: () => importWithReload(() => import('./PianoCheckers/PianoCheckers.jsx')),
    hook: () => importWithReload(() => import('./PianoCheckers/PianoCheckers.jsx')),
    layout: 'replace',
    LazyComponent: lazyWithReload(() => import('./PianoCheckers/PianoCheckers.jsx')),
  },
  // Not a game: Learn, run from the keyboard on the office screen. `practice`
  // keeps it on the launcher when school rules switch games off — practising a
  // piece is the thing games are switched off in favour of. Added after the
  // games, so it added a key (D5) instead of moving every game one key along.
  // Spec: ops:docs/superpowers/specs/2026-11-23-piano-office-sheet-music-design.md
  'sheet-music': {
    label: 'Sheet Music', icon: 'sheet-music', status: 'released', family: 'practice',
    practice: true,
    // The board's lowest + highest keys open Sheet Music's own menu (Leave is in it), so the
    // launcher neither opens over it nor quits it on that hold. Every other game keeps the old gesture.
    ownsEdgeHold: true,
    component: () => importWithReload(() => import('./PianoKiosk/modes/SheetMusic/office/OfficeSheetMusic.jsx')),
    hook: () => importWithReload(() => import('./PianoKiosk/modes/SheetMusic/office/OfficeSheetMusic.jsx')),
    layout: 'replace',
    LazyComponent: lazyWithReload(() => import('./PianoKiosk/modes/SheetMusic/office/OfficeSheetMusic.jsx')),
  },
  // After Sheet Music, so it takes the tenth launcher key (E5) and no game moves.
  // Not `2048`: an integer-like key is ordered first by JavaScript.
  'tiles-2048': {
    label: '2048', icon: 'game-2048', status: 'released', family: 'bound-action',
    exerciseGate: true,
    // Shows the day's clocks and its own low-time warning (GameBudgetContext),
    // so the host's warning chip would only cover its score row.
    showsGameBudget: true,
    component: () => importWithReload(() => import('./Piano2048/Piano2048.jsx')),
    hook: () => importWithReload(() => import('./Piano2048/use2048Game.js')),
    layout: 'replace',
    LazyComponent: lazyWithReload(() => import('./Piano2048/Piano2048.jsx')),
  },
  // Chess against a person (owner, 2026-12-15): the server holds the game.
  // Not a game of its own to pick: Chess's lobby opens it (owner, 2027-01-02: one game per title). Counts toward the match gate like Chess, never the ladder.
  // `social`: playing it uses no game time (owner, 2026-12-31). When it stops
  // being with a friend it says so (`onSocialChange(false)`), and the host opens
  // the `gateAs` game in its place: that is an ordinary game in every way.
  // Last, so no launcher key moves; off the office launcher,
  // whose screen has no tablet partner flow and no touch for the waiting card.
  'chess-live': {
    label: 'Chess with a friend', icon: 'game-chess', status: 'released', family: 'addressed-board',
    exerciseGate: true,
    // A household that scopes its match gate to `chess` means this game too.
    gateAs: 'chess',
    social: true,
    officeHidden: true,
    menuHidden: true,
    component: () => importWithReload(() => import('./PianoChessGame/PianoLiveChess.jsx')),
    hook: () => importWithReload(() => import('./PianoChessGame/PianoLiveChess.jsx')),
    layout: 'replace',
    LazyComponent: lazyWithReload(() => import('./PianoChessGame/PianoLiveChess.jsx')),
  },
};

export function getGameEntry(gameId) {
  return GAME_REGISTRY[gameId] ?? null;
}

/**
 * Whether the running game keeps the board's lowest + highest keys to itself
 * (Sheet Music: its menu). Not once it has crashed: the crash card's only way
 * out on a keyboard-only screen is the launcher's hold-to-quit.
 */
export function gameOwnsEdgeHold(gameId, { crashed = false } = {}) {
  return !crashed && Boolean(getGameEntry(gameId)?.ownsEdgeHold);
}

/**
 * Fetch a game's chunk BEFORE anything is riding on it.
 *
 * `lazyWithReload` recovers from a stale chunk by reloading the shell, which is
 * the right repair and the wrong MOMENT when the import is triggered by a game
 * mounting: by then a child has passed a gate, and the recovery costs them the
 * thing they just earned. Worse, when the reload guard was latched (see
 * lib/chunkReload.js) there was no recovery at all and they got "This game
 * stopped." — four times running, on 2026-09-11, after four clean passes.
 *
 * A gate takes tens of seconds. Warming the chunk while the child is still
 * playing means a stale shell reloads BEFORE they have spent anything, and a
 * warm chunk makes the hand-over after the ceremony instant. Failure is not
 * propagated: `importWithReload` has already either reloaded or decided this is
 * a real fault, and a preflight must never be the reason a gate does not open.
 *
 * @param {string} gameId
 * @returns {Promise<void>} resolves whatever happened.
 */
export function preloadGame(gameId) {
  const entry = getGameEntry(gameId);
  if (!entry?.component) return Promise.resolve();
  return Promise.resolve()
    .then(() => entry.component())
    .then(() => {}, () => {});
}

export function getGameIds() {
  return Object.keys(GAME_REGISTRY);
}

/** The entries the office screen's note launcher binds, in key order (not `officeHidden` ones). */
export function getLauncherGames() {
  return getGameIds()
    .filter((id) => !GAME_REGISTRY[id].officeHidden)
    .map((id) => ({ id, ...GAME_REGISTRY[id] }));
}

export { GAME_REGISTRY };
