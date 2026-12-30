// What a link was found to be, kept on this device for a day, so that opening it again draws everything at
// once while it is looked up afresh. Only what mediaLink finds: a meeting invitation carries a passcode.
const KEY = 'dayside.share.found';
const SCREENS = 'dayside.share.screens';
const MAX = 20;
const DAY_MS = 86_400_000;
const BIG = 60_000;

const storage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };
const keyOf = (url, sent) => [url, ...(sent?.play ?? [])].join('\n');

function all(now) {
  try {
    const list = JSON.parse(storage()?.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter(e => e && typeof e.key === 'string' && now - e.at < DAY_MS) : [];
  } catch { return []; }
}

/** `{ answer, screens }`, where an `answer` of null means nothing can play it; or null when it is not known. */
export function recallLink(url, sent, now = Date.now()) {
  return all(now).find(e => e.key === keyOf(url, sent)) ?? null;
}

export function rememberLink(url, sent, { answer, screens = [] }, now = Date.now()) {
  const key = keyOf(url, sent);
  // A cover that came inside the answer can be large; it is looked up again.
  const kept = answer?.thumbnail?.length > BIG ? { ...answer, thumbnail: null } : answer;
  const next = [{ key, answer: kept, screens, at: now }, ...all(now).filter(e => e.key !== key)].slice(0, MAX);
  try { storage()?.setItem(KEY, JSON.stringify(next)); } catch { /* full or blocked: the link is looked up each time */ }
}

/** The screens of the last lookup, whichever link it was for: what to offer while the station is away. */
export function rememberScreens(screens) {
  try { storage()?.setItem(SCREENS, JSON.stringify(screens)); } catch { /* ignore */ }
}
export function recallScreens() {
  try { const list = JSON.parse(storage()?.getItem(SCREENS) ?? '[]'); return Array.isArray(list) ? list : []; } catch { return []; }
}

/** Forgets one address, however it was sent; with none given, all of them. */
export function forgetLinks(url) {
  const kept = url ? all(Date.now()).filter(e => e.key.split('\n')[0] !== url) : [];
  try { kept.length ? storage()?.setItem(KEY, JSON.stringify(kept)) : storage()?.removeItem(KEY); } catch { /* ignore */ }
}
