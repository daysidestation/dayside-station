/**
 * A query for a player: its answer, with the titles opened into what plays, the cards as
 * slides and the groups laid flat. A shelf never comes here.
 *
 * What a container opens into is said by whoever asks. Without `next` it is everything in it
 * that plays. With `next` it is the one part that this rule picks. There are two such rules, and
 * both are kept where they are used: a slot's (ListAdapter.nextOf) and a play's
 * (PlaybackReadService.nextOf). A title that carries its own `play` is that.
 *
 * Reading, checking and opening share one time limit. What is not there by then is left out and
 * named. All of it goes by the caller's own content limits, as every playing does.
 *
 * @module content-catalog/application/queries/QueryPlay
 */
import { flat, isCard } from '../../domain/queries/nodes.mjs';
import { SourceReads } from './SourceReads.mjs';

/** The browser's player gives a queue up after 10 seconds. */
export const PLAY_MS = 9000;
/** Parts of the time: reading ends after so much of it, checking too, and opening has the rest. */
const READING = 2 / 3;
const CHECKING = 5 / 6;

/** Role → the slide of a card; `usual` for every role without its own. */
const SLIDES = { usual: (card) => card.play ?? null };
const slideOf = (card) => (Object.hasOwn(SLIDES, card.role) ? SLIDES[card.role] : SLIDES.usual)(card);

export class QueryPlay {
  #answers;
  #catalog;
  #clock;
  #reads;

  /**
   * @param {Object} deps
   * @param {import('./QueryAnswers.mjs').QueryAnswers} deps.answers
   * @param {import('../ports/IContentCatalogGateway.mjs').IContentCatalogGateway} deps.contentCatalog
   * @param {{run: Function}} deps.deadline - promise-deadline port
   * @param {() => number} [deps.clock]
   * @param {Object} [deps.logger]
   */
  constructor({ answers, contentCatalog, deadline, clock = () => Date.now(), logger }) {
    this.#answers = answers;
    this.#catalog = contentCatalog;
    this.#clock = clock;
    this.#reads = new SourceReads({ deadline, clock, logger });
  }

  /**
   * @param {string|Object} query
   * @param {{now: Date, timeZone: string, household?: string}} moment
   * @param {Object} [how]
   * @param {{id?: string}} [how.person] - whom the facts are of
   * @param {(contentId: string) => Promise<Object|null>} [how.next] - the part of a title that plays; none: all of them
   * @param {number} [how.withinMs]
   * @returns {Promise<{query: Object, items: Object[], audio: Object|null, ordered: boolean, pending: boolean, failed: Object[], unplayable: string[]}|null>}
   *   null when there is no such query. `failed`: what could not be read, and titles that gave nothing
   *   (`{type: 'open', id, source, reason}`; `empty` when the source said so, which one that is down may do too);
   *   `unplayable`: ids of titles whose source plays nothing
   */
  async play(query, moment, { person, next = null, withinMs = PLAY_MS } = {}) {
    const until = this.#clock() + withinMs;
    const reading = withinMs * READING;
    const result = await this.#answers.answer(query, moment, person, {
      limits: { buildMs: reading, readMs: reading, factsMs: reading, until: until - withinMs * (1 - CHECKING) },
    });
    if (!result) return null;
    const { query: about, audio = null, ordered, pending } = result;
    return { query: about, audio, ordered, pending, ...await this.#opened(result, next, until) };
  }

  async #opened(result, next, until) {
    const left = Math.max(0, until - this.#clock());
    const read = this.#reads.begin({ buildMs: left, readMs: left });
    const failed = [...result.failed];
    const unplayable = [];
    const opened = await Promise.all(flat(result.nodes).map(async (node) => {
      if (isCard(node)) return [slideOf(node)].filter(Boolean);
      if (node.play) return [node.play];
      const source = node.id.split(':')[0];
      const { value, reason } = await read(source, () => this.#open(source, node.id, next));
      if (value?.length) return value;
      if (value === null) unplayable.push(node.id);
      else failed.push({ type: 'open', id: node.id, source, reason: reason ?? 'empty' });
      return [];
    }));
    return { items: opened.flat(), failed, unplayable };
  }

  /** What a title plays; null when its source plays nothing. */
  async #open(source, id, next) {
    const resolution = this.#catalog.resolveSource(source, id.slice(source.length + 1));
    if (!resolution) return null;
    if (!next) return (await this.#catalog.resolvePlayables(resolution, resolution.localId)) ?? null;
    const item = await next(id);
    return item ? [item] : [];
  }
}

export default QueryPlay;
