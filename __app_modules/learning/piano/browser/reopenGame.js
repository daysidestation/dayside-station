/**
 * The game a page was opening when it had to reload, so the reloaded page can open it again.
 * Kept in the tab, read once, and only believed for a short time: a game picked long ago
 * must not open by itself in front of somebody else.
 */
const KEY = 'dayside.piano.reopen';
export const REOPEN_MS = 2 * 60_000;

export function rememberGame(gameId, now = Date.now()) {
  try { window.sessionStorage.setItem(KEY, JSON.stringify({ gameId, at: now })); }
  catch { /* a tab that keeps nothing opens on its home page, as before */ }
}

/** @returns {string|null} the game to open again; asking takes it away */
export function takeGame(now = Date.now()) {
  try {
    const { gameId, at } = JSON.parse(window.sessionStorage.getItem(KEY)) ?? {};
    window.sessionStorage.removeItem(KEY);
    return typeof gameId === 'string' && now >= at && now - at < REOPEN_MS ? gameId : null;
  } catch { return null; }
}
