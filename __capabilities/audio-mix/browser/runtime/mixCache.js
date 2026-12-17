/**
 * Offline cache of the last mix view, so a screen boots at its own levels
 * before the server answers (and keeps them while it cannot). The server is
 * the source of truth; this is never read once the server has answered.
 */
export const mixCacheKey = ({ deviceId, app }) => (deviceId ? `audio-mix:${deviceId}` : `audio-mix:local:${app}`);

const storage = () => {
  try { return globalThis.localStorage ?? null; } catch { return null; }
};

export function readMixCache(key) {
  try {
    const raw = storage()?.getItem(key);
    if (!raw) return null;
    const view = JSON.parse(raw);
    return view && typeof view === 'object' && view.channels && typeof view.channels === 'object' ? view : null;
  } catch {
    return null;
  }
}

export function writeMixCache(key, view) {
  if (!view) return;
  try { storage()?.setItem(key, JSON.stringify(view)); } catch { /* full or blocked storage: the server still holds it */ }
}
