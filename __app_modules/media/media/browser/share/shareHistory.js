// Recently shared links, kept on this device so a share can be sent again
// with one tap. Only links are kept: Meeting invitations carry passcodes and
// free text may be private, so neither is ever written here.
const KEY = 'dayside.share.history';
const MAX = 30;

const storage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

export function readHistory() {
  try {
    const list = JSON.parse(storage()?.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter(e => e && typeof e.url === 'string') : [];
  } catch { return []; }
}

export function recordShare({ url, title = '', thumbnail = '', screen = '', action = 'play', sent }, now = Date.now()) {
  const entry = { url, title, thumbnail, screen, action, at: now, ...(sent && { sent }) };
  const next = [entry, ...readHistory().filter(e => e.url !== url)].slice(0, MAX);
  try { storage()?.setItem(KEY, JSON.stringify(next)); } catch { /* full or blocked: history is a convenience */ }
  return next;
}

export function forgetShare(url) {
  const next = readHistory().filter(e => e.url !== url);
  try { storage()?.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
  return next;
}

/** Puts back what was just removed. */
export function restoreHistory(list) {
  try { storage()?.setItem(KEY, JSON.stringify(list)); } catch { /* ignore */ }
  return list;
}

export function clearHistory() {
  try { storage()?.removeItem(KEY); } catch { /* ignore */ }
  return [];
}
