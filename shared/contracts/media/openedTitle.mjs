/**
 * A title in a queue that is opened when its turn comes.
 *
 * A saved query may hold titles to look at, such as a series. In a queue it is `unopened: true`: an entry without a
 * media address, for which `/play` finds the one part that is next. Once opened, the entry is that part, by its id, so
 * that whoever restores, repeats, goes back to or hands over the queue means the same part and not what is next by
 * then. `openedFrom` keeps the title it came from.
 */
import { EPISODE_CONTEXT_FIELDS } from './episodeContext.mjs';

/** How long a request waits for titles to be opened: a person looks at a dark screen meanwhile, and the
 * browser's Player gives a queue up after 10 seconds. */
export const OPEN_WITHIN_MS = 9000;

const isStr = (value) => typeof value === 'string' && value.length > 0;

/** What an entry takes over of the part it was opened to. Not its address, which is asked for when it plays. */
const OF_THE_PART = Object.freeze(['title', 'thumbnail', 'format', 'mediaType', 'duration', 'series', ...EPISODE_CONTEXT_FIELDS]);

/** The fields that say so, of an entry or an item, for a copy that names its fields one by one. */
export function titleFields(item) {
  return {
    ...(item?.unopened === true ? { unopened: true } : {}),
    ...(isStr(item?.openedFrom) ? { openedFrom: item.openedFrom } : {}),
  };
}

/** The id an entry entered its queue with: the same before and after it was opened. */
export const titleIdOf = (item) => item?.openedFrom ?? item?.contentId ?? item?.id ?? null;

/**
 * The entry, opened to `part` (a `/play` answer or a queue item).
 * @param {Object} entry
 * @param {{contentId?: string, id?: string}|null} part
 * @returns {Object} the entry itself when it did not wait to be opened, or the part has no full id
 */
export function asOpened(entry, part) {
  const id = part?.contentId ?? part?.id;
  if (entry?.unopened !== true || !isStr(id) || !id.includes(':')) return entry;
  const { unopened: _was, ...rest } = entry;
  const titleId = titleIdOf(entry);
  const facts = Object.fromEntries(OF_THE_PART.filter((key) => part[key] != null).map((key) => [key, part[key]]));
  return { ...rest, ...facts, contentId: id, ...('id' in entry ? { id } : {}), ...(id !== titleId ? { openedFrom: titleId } : {}) };
}
