/** A path segment that names a folder: no traversal, no separators. */
const FOLDER = '[a-z0-9][a-z0-9_-]*';
const TALK = new RegExp(`^talk:(${FOLDER}/${FOLDER})/${FOLDER}$`, 'i');
const POEM = new RegExp(`^readalong:poetry/(${FOLDER})/[^/]+$`, 'i');

/**
 * The Library page a poem or a talk is listed on: its collection (`text:poem/<collection>`)
 * or its conference (`text:talk/<series>/<conference>`). The folder id its source names has
 * no info, so its page would have no header. The rule is the server's
 * (`TextCollectionAdapter.containerOf`); the test holds the two together.
 * @param {string} contentId - the item's own id
 * @returns {string|null} null for any other item
 */
export function textLibraryPageOf(contentId) {
  const id = String(contentId ?? '');
  const talk = TALK.exec(id);
  if (talk) return `text:talk/${talk[1]}`;
  const poem = POEM.exec(id);
  return poem ? `text:poem/${poem[1]}` : null;
}
