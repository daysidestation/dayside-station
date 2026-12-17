/**
 * An item's own line and its collection, as every player names them (owner, 2026-12-16: a hymn on
 * a screen showed neither its number nor its book on the phone, though the phone's own player did).
 *
 * `{ artist?, album? }`:
 * - `artist`: the line under the title: a song's artist, a hymn's number ("Hymn 10"), a chapter's book.
 * - `album`: the collection it belongs to: an album, a songbook ("Hymns"), a volume.
 *
 * The server presents both on a queue item and a /play answer (`artist`, `album`). A screen's session
 * report passes them on in `currentItem` (playerSessionBridge.normalizePlayableItem), and a phone reads
 * them there as it reads its own player's track. This module is the one place the fields are named.
 */

const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** The item's credits from its presented answer (`src`), else the item it was loaded as (`fallback`). */
export function presentedCredits(src, fallback = null) {
  const out = {};
  const artist = text(src?.artist) ?? text(fallback?.artist);
  const album = text(src?.album) ?? text(fallback?.album);
  if (artist) out.artist = artist;
  if (album) out.album = album;
  return out;
}

/** Shape errors for a PlayableItem's credits (each optional, a non-empty string when present). */
export function creditsShapeErrors(obj) {
  const e = [];
  for (const key of ['artist', 'album']) {
    if (obj?.[key] !== undefined && !text(obj[key])) e.push(`PlayableItem.${key}: must be a non-empty string`);
  }
  return e;
}
