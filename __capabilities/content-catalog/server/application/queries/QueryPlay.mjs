/**
 * A query for a player: its answer, with the cards as slides and the groups laid flat. A shelf
 * never comes here.
 *
 * A title is put in unopened (domain/queries/unopened.mjs), and is opened when its turn comes
 * by the rule of whoever plays it: OpenTitles.mjs, or a player that can do that itself. So a
 * long shelf is a queue at once. Two kinds are what they are already: a title that carries its
 * own `play`, and one that stands for all it holds (`whole`), which is opened here.
 *
 * Reading, checking and opening share one time limit. What is not there by then is left out and
 * named. All of it goes by the caller's own content limits, as every playing does.
 *
 * @module content-catalog/application/queries/QueryPlay
 */
import { flat, isCard } from '../../domain/queries/nodes.mjs';
import { nameInLog } from '../../domain/queries/query.mjs';
import { unopened } from '../../domain/queries/unopened.mjs';
import { SourceReads } from './SourceReads.mjs';

/** The browser's player gives a queue up after 10 seconds. */
export const PLAY_MS = 9000;
/** Parts of the time: reading ends after so much of it, checking too, and opening has the rest. */
const READING = 2 / 3;
const CHECKING = 5 / 6;

/** Role → the slide of a card; `usual` for every role without its own. */
const SLIDES = { usual: (card) => card.play ?? null };
const slideOf = (card) => (Object.hasOwn(SLIDES, card.role) ? SLIDES[card.role] : SLIDES.usual)(card);

/** How often what went wrong, with no title named. */
function countsOf(failed) {
  const counts = {};
  for (const { source, reason } of failed) counts[`${source ?? 'none'}:${reason}`] = (counts[`${source ?? 'none'}:${reason}`] ?? 0) + 1;
  return counts;
}

export class QueryPlay {
  #answers;
  #catalog;
  #clock;
  #reads;
  #logger;

  /**
   * @param {Object} deps
   * @param {import('./QueryAnswers.mjs').QueryAnswers} deps.answers
   * @param {import('../ports/IContentCatalogGateway.mjs').IContentCatalogGateway} deps.contentCatalog
   * @param {{run: Function}} deps.deadline - promise-deadline port
   * @param {() => number} [deps.clock]
   * @param {Object} [deps.logger]
   */
  constructor({ answers, contentCatalog, deadline, clock = () => Date.now(), logger = console }) {
    this.#answers = answers;
    this.#catalog = contentCatalog;
    this.#clock = clock;
    this.#logger = logger;
    this.#reads = new SourceReads({ deadline, clock, logger });
  }

  /**
   * @param {string|Object} query
   * @param {{now: Date, timeZone: string, household?: string}} moment
   * @param {Object} [how]
   * @param {{id?: string}} [how.person] - whom the facts are of
   * @param {number} [how.withinMs]
   * @returns {Promise<{query: Object, items: Object[], audio: Object|null, ordered: boolean, inOrder: boolean, pending: boolean, failed: Object[], unplayable: string[]}|null>}
   *   null when there is no such query. `ordered`: never to be shuffled; `inOrder`: its order is that of its titles,
   *   whatever was seen of them. `failed`: what could not be read, and titles that gave nothing
   *   (`{type: 'open', id, source, reason}`; `empty` when the source said so, which one that is down may do too);
   *   `unplayable`: ids of titles whose source plays nothing of the kind
   */
  async play(query, moment, { person, withinMs = PLAY_MS } = {}) {
    const until = this.#clock() + withinMs;
    const reading = withinMs * READING;
    const result = await this.#answers.answer(query, moment, person, {
      limits: { buildMs: reading, readMs: reading, factsMs: reading, until: until - withinMs * (1 - CHECKING) },
    });
    if (!result) return null;
    const { query: about, audio = null, ordered, pending } = result;
    const played = { query: about, audio, ordered, pending, ...await this.#played(result, until) };
    if (played.failed.length || pending) {
      this.#logger.warn?.('content.query.play_incomplete', { query: nameInLog(about.id), items: played.items.length, pending, failed: countsOf(played.failed) });
    }
    return played;
  }

  /**
   * The picture of a query: its own cover, or that of the first thing that plays, reading no more
   * than that takes. Null when that has none, as a card.
   * @returns {Promise<{cover: string|string[]}|{url: string}|null>}
   */
  async picture(query, moment, { person, withinMs = PLAY_MS } = {}) {
    const reading = withinMs * READING;
    const { cover, first } = await this.#answers.first(query, moment, person, { limits: { buildMs: reading, readMs: reading, factsMs: reading } });
    if (cover) return { cover };
    const url = first && !isCard(first) ? (first.play ? first.play.thumbnail : first.art?.url) : null;
    return url ? { url } : null;
  }

  async #played(result, until) {
    const left = Math.max(0, until - this.#clock());
    const read = this.#reads.begin({ buildMs: left, readMs: left });
    const failed = [...result.failed];
    const unplayable = [];
    let inOrder = false;
    const items = await Promise.all(flat(result.nodes).map(async (node) => {
      if (isCard(node)) return [slideOf(node)].filter(Boolean);
      if (node.play) return [node.play];
      const source = node.id.split(':')[0];
      const resolution = this.#catalog.resolveSource(source, node.id.slice(source.length + 1));
      if (!resolution || !this.#catalog.plays(resolution, node.type)) { unplayable.push(node.id); return []; }
      if (!node.whole) { inOrder = true; return [unopened(node)]; }
      const { value, reason } = await read(source, () => this.#catalog.resolvePlayables(resolution, resolution.localId));
      if (value?.length) return value;
      failed.push({ type: 'open', id: node.id, source, reason: reason ?? 'empty' });
      return [];
    }));
    return { items: items.flat(), inOrder, failed, unplayable };
  }
}

export default QueryPlay;
