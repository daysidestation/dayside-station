// The browser and the server both name a note this way, so neither has to ask the other.
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * The short name of a note, for its address: `/notes/<key>`. Ten letters, digits, hyphens or underscores, written from the
 * first 60 bits of its ID, so every note has one and it never changes. An ID that is not 32 hexadecimal digits is its own key.
 */
export function noteKey(id) {
  if (!/^[0-9a-f]{32}$/.test(id)) return id;
  let key = '';
  for (let at = 0; at < 15; at += 3) {
    const bits = parseInt(id.slice(at, at + 3), 16);
    key += LETTERS[bits >> 6] + LETTERS[bits & 63];
  }
  return key;
}

/** Whether this can be such a short name. Some stores give IDs that look the same, so an exact ID goes first. */
export const isNoteKey = value => typeof value === 'string' && /^[A-Za-z0-9_-]{10}$/.test(value);
