/**
 * TextBrowseService: one level of the phone's Read along library (spec 8.2),
 * `GET /api/v1/text/browse/<path>` → the `text:<path>` level of the text: source
 * (TextCollectionAdapter), through the content catalog.
 *
 * Answers `{kind:'ok', level}` with the level in the browse shape
 * `{ id, title, kind, parents, items, total }`, `{kind:'not_found'}` for a path that is
 * no level, `{kind:'failed'}` (logged `text.browse.failed`) when it cannot be read.
 * Each answer is logged `text.browse.served {path, items, ms}` at debug (spec 14.2).
 *
 * With a media describer the level and each row that carries media facts also carry
 * `terms`, `relations` and `art`, as a content list's do.
 *
 * Layer: APPLICATION. Depends on the content catalog gateway and the media describer.
 */
export class TextBrowseService {
  #catalog;
  #mediaDescriber;
  #logger;
  #clock;

  /**
   * @param {object} deps
   * @param {{resolve: Function, getList: Function}} deps.contentCatalog
   * @param {object|null} [deps.mediaDescriber] - MediaDescriber
   * @param {object} [deps.logger]
   * @param {() => number} [deps.clock] - milliseconds, for the served time
   */
  constructor({ contentCatalog, mediaDescriber = null, logger = {}, clock = () => performance.now() } = {}) {
    if (!contentCatalog) throw new TypeError('TextBrowseService requires contentCatalog');
    this.#catalog = contentCatalog;
    this.#mediaDescriber = mediaDescriber;
    this.#logger = logger || {};
    this.#clock = clock;
  }

  /** @param {string} path - the level's path below `text:` ("scripture/bom/alma") */
  async browse(path) {
    const started = this.#clock();
    const id = `text:${path}`;
    const resolution = this.#catalog.resolve(id);
    if (!resolution || resolution.source !== 'text') return { kind: 'not_found' };
    let list;
    try {
      list = await this.#catalog.getList(resolution, id);
    } catch (err) {
      this.#logger.warn?.('text.browse.failed', { path, error: String(err?.message ?? err) });
      return { kind: 'failed' };
    }
    if (!list || !Array.isArray(list.items)) return { kind: 'not_found' };
    const media = this.#describe(list, path);
    const level = {
      id: list.id,
      title: list.title,
      kind: list.kind,
      parents: list.parents ?? [],
      items: media?.items ?? list.items,
      total: list.total ?? list.items.length,
      // A canon level's edition switch (spec 2026-12-15) passes through as it came.
      ...(list.editions ? { edition: list.edition, editionScope: list.editionScope, editions: list.editions } : {}),
      ...(media?.level ?? {}),
    };
    this.#logger.debug?.('text.browse.served', { path, items: level.items.length, ms: Math.round(this.#clock() - started) });
    return { kind: 'ok', level };
  }

  /**
   * The level's description and its rows with theirs, or null without a describer. A
   * row (or the level) that cannot be described goes without; the rest keep theirs, and
   * one warning says how many failed. The source's rows are not changed.
   */
  #describe(list, path) {
    if (!this.#mediaDescriber) return null;
    const errors = [];
    const attempt = (describe) => {
      try { return describe(); } catch (err) { errors.push(err); return null; }
    };
    const items = list.items.map((row, i) => {
      if (!row?.metadata) return row;
      const item = { ...row, itemType: row.browsable ? 'container' : 'leaf' };
      const context = { index: i + 1, count: list.items.length };
      const media = attempt(() => this.#mediaDescriber.describe(item, { context }));
      return media ? { ...row, ...media } : row;
    });
    const level = attempt(() => {
      const container = { ...list, itemType: 'container' };
      return this.#mediaDescriber.describe(container, { kind: this.#mediaDescriber.containerKindOf(container, list.items) });
    });
    if (errors.length) {
      this.#logger.warn?.('text.browse.describe_failed', {
        path, failed: errors.length, error: String(errors[0]?.message ?? errors[0]),
      });
    }
    return { level, items };
  }
}

export default TextBrowseService;
