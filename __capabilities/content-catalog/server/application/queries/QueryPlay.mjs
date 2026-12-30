/**
 * A query for a player: its answer, with the cards as slides and the groups laid flat. A shelf
 * never comes here.
 *
 * A title is put in unopened (domain/queries/unopened.mjs), and is opened when its turn comes
 * by the rule of whoever plays it: OpenTitles.mjs, or a player that can do that itself. So a
 * long shelf is a queue at once. Two kinds are what they are already: a title that carries its
 * own `play`, and one that stands for all it holds (`whole`), which is opened here.
 *
 * What is there to play is waited for as long as it takes: how long is for whoever asks to say,
 * and it says that where it opens titles. Only titles to look at are read within a shelf's
 * time, and what is not there by then is left out and named. All of it goes by the caller's own
 * content limits, as every playing does.
 *
 * @module content-catalog/application/queries/QueryPlay
 */
import { flat, isCard } from '../../domain/queries/nodes.mjs';
import { nameInLog } from '../../domain/queries/query.mjs';
import { unopened } from '../../domain/queries/unopened.mjs';
import { SourceReads } from './SourceReads.mjs';

/** Of titles to look at, no more is said here: they have a shelf's time. */
const LIMITS = { wholeMs: Infinity, factsMs: Infinity };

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
  #reads;
  #logger;

  /**
   * @param {Object} deps
   * @param {import('./QueryAnswers.mjs').QueryAnswers} deps.answers
   * @param {import('../ports/IContentCatalogGateway.mjs').IContentCatalogGateway} deps.contentCatalog
   * @param {{run: Function}} deps.deadline - promise-deadline port
   * @param {Object} [deps.logger]
   */
  constructor({ answers, contentCatalog, deadline, logger = console }) {
    this.#answers = answers;
    this.#catalog = contentCatalog;
    this.#logger = logger;
    this.#reads = new SourceReads({ deadline, logger });
  }

  /**
   * @param {string|Object} query
   * @param {{now: Date, timeZone: string, household?: string}} moment
   * @param {Object} [how]
   * @param {{id?: string}} [how.person] - whom the facts are of
   * @returns {Promise<{query: Object, items: Object[], audio: Object|null, ordered: boolean, inOrder: boolean, pending: boolean, failed: Object[], unplayable: string[]}|null>}
   *   null when there is no such query. `ordered`: never to be shuffled; `inOrder`: its order is that of its titles,
   *   whatever was seen of them. `failed`: what could not be read, and titles that gave nothing
   *   (`{type: 'open', id, source, reason}`; `empty` when the source said so, which one that is down may do too);
   *   `unplayable`: ids of titles whose source plays nothing of the kind
   */
  async play(query, moment, { person } = {}) {
    const result = await this.#answers.answer(query, moment, person, { limits: LIMITS });
    if (!result) return null;
    const { query: about, audio = null, ordered, pending } = result;
    const played = { query: about, audio, ordered, pending, ...await this.#played(result) };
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
  async picture(query, moment, { person } = {}) {
    const { cover, first } = await this.#answers.first(query, moment, person, { limits: LIMITS });
    if (cover) return { cover };
    const url = first && !isCard(first) ? (first.play ? first.play.thumbnail : first.art?.url) : null;
    return url ? { url } : null;
  }

  async #played(result) {
    const read = this.#reads.begin(LIMITS);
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
      const { value, reason } = await read(source, () => this.#catalog.resolvePlayables(resolution, resolution.localId, { strict: true }), { whole: true });
      if (!value?.length || value.incomplete) failed.push({ type: 'open', id: node.id, source, reason: reason ?? (value?.length ? 'partial' : 'empty') });
      return value ?? [];
    }));
    return { items: items.flat(), inOrder, failed, unplayable };
  }
}

export default QueryPlay;
