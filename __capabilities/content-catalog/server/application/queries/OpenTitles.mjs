/**
 * Opens the titles of a queue that wait for their turn (domain/queries/unopened.mjs), by the
 * rule of whoever plays them: `next(contentId)` is the part of a title that plays, or null.
 * There are two such rules, each kept where it is used: a slot's (ListAdapter.nextOf) and a
 * play's (PlaybackReadService.nextOf). How long that may take is for whoever asks to say.
 *
 * @module content-catalog/application/queries/OpenTitles
 */
import { isUnopened } from '../../domain/queries/unopened.mjs';
import { SourceReads } from './SourceReads.mjs';

/** What plays in a title's place. A list that wrote its name on the title has it on that too. */
function inPlaceOf(title, item) {
  const listId = title.metadata?.listId;
  return listId ? Object.assign(Object.create(Object.getPrototypeOf(item)), item, { metadata: { ...item.metadata, listId } }) : item;
}

export class OpenTitles {
  #next;
  #deadline;
  #clock;
  #logger;

  /**
   * @param {Object} deps
   * @param {(contentId: string, how: {opening: string[], withinMs: number}) => Promise<Object|null>} deps.next -
   *   `opening`: the lists that are being opened, so that one that holds itself comes to an end; `withinMs`: the time
   *   there is left. Null when nothing of it plays; it throws when that could not be read
   * @param {{run: Function}} deps.deadline - promise-deadline port
   * @param {() => number} [deps.clock]
   * @param {Object} [deps.logger]
   */
  constructor({ next, deadline, clock = () => Date.now(), logger = console }) {
    this.#next = next;
    this.#deadline = deadline;
    this.#clock = clock;
    this.#logger = logger;
  }

  now() { return this.#clock(); }

  /** Whether any of these waits to be opened. */
  needed(items) { return Array.isArray(items) && items.some(isUnopened); }

  /**
   * @param {Object[]} items - a queue, in its order
   * @param {Object} [how]
   * @param {number} [how.since] - when whoever asks began to wait, a time of `now()`
   * @param {number} [how.withinMs] - how long it waits; none said: as long as it takes
   * @param {number} [how.want] - how many that play are enough; none said: all
   * @param {boolean} [how.keep] - for a player that opens titles itself: one that could not be opened stays in its place
   * @param {(item: Object) => Promise<Object|null>|Object|null} [how.use] - what whoever asks can do with an opened
   *   one; null: nothing
   * @param {string[]} [how.opening]
   * @returns {Promise<{items: Object[], rest: Object[], opened: Set<Object>, left: number, failed: number}>} `rest`: what comes after
   *   enough of them, as it was; `opened`: those of `items` that were opened now; `left`: how many titles there was
   *   no time for; `failed`: how many could not be read. A title that plays nothing is left out
   */
  async open(items, { since = this.#clock(), withinMs = Infinity, want = Infinity, keep = false, use = (item) => item, opening = [] } = {}) {
    const opened = new Set();
    const until = since + withinMs;
    const left = () => Math.max(0, until - this.#clock());
    const ms = left();
    // Places of its own: a long queue that is being opened holds up nobody else's.
    const read = new SourceReads({ deadline: this.#deadline, clock: this.#clock, logger: this.#logger }).begin({ buildMs: ms, readMs: ms });
    const counts = { left: 0, failed: 0 };
    const openOne = async (item) => {
      if (!isUnopened(item)) return item;
      const { value, reason } = await read(item.source, async () => {
        const next = await this.#next(item.id, { opening, withinMs: left() });
        return next ? use(inPlaceOf(item, next)) : null;
      });
      if (value) { opened.add(value); return value; }
      if (!reason) return null;
      counts[reason === 'timeout' ? 'left' : 'failed'] += 1;
      return keep ? item : null;
    };
    const out = [];
    let at = 0;
    while (at < items.length && out.length < want) {
      const some = items.slice(at, at + want - out.length);
      at += some.length;
      out.push(...(await Promise.all(some.map(openOne))).filter(Boolean));
    }
    if (counts.left || counts.failed) this.#logger.warn?.('content.query.titles_not_opened', { titles: items.length, opened: opened.size, ...counts });
    return { items: out, rest: items.slice(at), opened, ...counts };
  }

  /**
   * The first of these that plays, `item`, and the one of them that it was, `of`. Without one, `item` is null, and
   * `unread` says that some could not be read, or not in time: then nobody knows that nothing plays.
   * @returns {Promise<{item: Object|null, of?: Object, unread: boolean}>}
   */
  async first(items, { since = this.#clock(), ...how } = {}) {
    let unread = false;
    for (const of of items) {
      const { items: [item], left, failed } = await this.open([of], { ...how, since });
      if (item) return { item, of, unread };
      if (left) return { item: null, unread: true };
      unread ||= failed > 0;
    }
    return { item: null, unread };
  }
}

export default OpenTitles;
