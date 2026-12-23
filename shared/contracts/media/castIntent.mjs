import { isRepeatMode } from './commands.mjs';

const CONTENT_KEYS = ['play', 'queue', 'contentId', 'plex'];

const firstString = (...values) => values.find((v) => typeof v === 'string' && v) ?? null;

function readShuffle(v) {
  if ([true, 'true', '1'].includes(v)) return true;
  if ([false, 'false', '0'].includes(v)) return false;
  return undefined;
}

function readSeconds(v) {
  if (v === '' || v == null || typeof v === 'boolean') return undefined;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/**
 * One reading of a load query for a cast: what to play, which item to start
 * on, how far into it, and whether to shuffle or repeat. Only said things are
 * present on the result (`contentId` is always there, null when none given).
 */
export function normalizeCastIntent(query = {}) {
  const q = query ?? {};
  const contentId = firstString(...CONTENT_KEYS.map((key) => q[key]));
  const start = firstString(q.start, q.startItem);
  const startSeconds = readSeconds(q.startSeconds);
  const shuffle = readShuffle(q.shuffle);
  return {
    contentId,
    ...(start ? { start } : {}),
    ...(startSeconds !== undefined ? { startSeconds } : {}),
    ...(shuffle !== undefined ? { shuffle } : {}),
    ...(isRepeatMode(q.repeat) ? { repeat: q.repeat } : {}),
  };
}
