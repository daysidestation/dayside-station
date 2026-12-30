/**
 * What a player makes of an answer: the titles opened into what plays, and the cards as slides,
 * groups laid flat. A shelf never comes here.
 *
 *   open: all    a container gives everything in it that plays
 *   open: next   it gives the one that is next for the household, by its watch state
 *
 * A title that carries its own `play` is that. Opening goes by the caller's own content limits,
 * as every playing does.
 *
 * @module content-catalog/application/queries/QueryPlay
 */
import { flat, isCard } from '../../domain/queries/nodes.mjs';
import { SourceReads } from './SourceReads.mjs';

/** Somebody pressed play and waits for all of it, so a slow source gets its time. For `answer` too. */
export const PLAY_LIMITS = Object.freeze({ buildMs: 60000, readMs: 30000, factsMs: 15000 });

/** Role → the slide of a card; `usual` for every role without its own. */
const SLIDES = { usual: (card) => card.play ?? null };
const slideOf = (card) => (Object.hasOwn(SLIDES, card.role) ? SLIDES[card.role] : SLIDES.usual)(card);

export class QueryPlay {
  #catalog;
  #contentQueries;
  #reads;

  /**
   * @param {Object} deps
   * @param {import('../ports/IContentCatalogGateway.mjs').IContentCatalogGateway} deps.contentCatalog
   * @param {{resolve: Function}} [deps.contentQueries] - ContentQueryService, for `open: next`
   * @param {{run: Function}} deps.deadline - promise-deadline port
   * @param {() => number} [deps.clock]
   * @param {Object} [deps.logger]
   * @param {{buildMs?: number, readMs?: number, readsPerSource?: number}} [deps.limits]
   */
  constructor({ contentCatalog, contentQueries = null, deadline, clock, logger, limits = PLAY_LIMITS }) {
    this.#catalog = contentCatalog;
    this.#contentQueries = contentQueries;
    this.#reads = new SourceReads({ deadline, clock, logger, limits });
  }

  /**
   * @param {Object} result - of `settle`
   * @param {{now: Date}} moment
   * @param {{open?: 'all'|'next'}} [how]
   * @returns {Promise<{items: Object[], audio: Object|null, ordered: boolean, failed: Object[], unplayable: string[]}>}
   *   `failed`: titles whose source gave no answer, `{type: 'open', id, source, reason}`; `unplayable`: ids of
   *   titles whose source plays nothing, such as an app
   */
  async items(result, moment, { open = 'all' } = {}) {
    if (!['all', 'next'].includes(open)) throw new TypeError(`open: "${open}" is not all or next`);
    if (open === 'next' && !this.#contentQueries) throw new TypeError('open: next requires contentQueries');
    const read = this.#reads.begin();
    const failed = [];
    const unplayable = [];
    const opened = await Promise.all(flat(result.nodes).map(async (node) => {
      if (isCard(node)) return [slideOf(node)].filter(Boolean);
      if (node.play) return [node.play];
      const source = node.id.split(':')[0];
      const { value, reason } = await read(source, () => this.#open(source, node.id, open, moment));
      if (value) return value;
      if (reason) failed.push({ type: 'open', id: node.id, source, reason });
      else unplayable.push(node.id);
      return [];
    }));
    return { items: opened.flat(), audio: result.audio ?? null, ordered: result.ordered, failed, unplayable };
  }

  /** What a title plays; null when its source plays nothing. */
  async #open(source, id, open, { now }) {
    const resolution = this.#catalog.resolveSource(source, id.slice(source.length + 1));
    if (!resolution) return null;
    if (open === 'all') return this.#catalog.resolvePlayables(resolution, resolution.localId);
    const playables = await this.#catalog.resolvePlayables(resolution, resolution.localId);
    if (!playables) return null;
    const { items } = await this.#contentQueries.resolve(
      resolution.source, resolution.localId, { now }, { strategy: 'sequential', allowFallback: true }, { playables },
    );
    return items.slice(0, 1);
  }
}

export default QueryPlay;
