// __backend/src/3_applications/content/SavedQueryService.mjs

/**
 * Application-layer service for managing saved query definitions.
 * Reads/writes query YAML files via injected I/O functions (no direct file access).
 *
 * Query definitions are YAML files stored in the queries/ subdirectory
 * of the lists config path. Each defines a type (e.g., 'freshvideo')
 * and type-specific parameters (e.g., sources: []).
 */
export class SavedQueryService {
  #readQuery;
  #listQueries;
  #writeQuery;
  #deleteQuery;
  #items;

  #listQueriesDetailed;

  /**
   * @param {Object} deps
   * @param {(name: string) => Object|null} deps.readQuery - Read a query definition by name
   * @param {() => string[]} [deps.listQueries] - List all query names
   * @param {() => Array<{name: string, origin: string, username?: string}>} [deps.listQueriesDetailed] - List queries with origin metadata
   * @param {(name: string, data: Object) => void} [deps.writeQuery] - Write a query definition
   * @param {(name: string) => void} [deps.deleteQuery] - Delete a query definition
   * @param {{holds: Function, save: Function, restore: Function}} [deps.items] - with `damaged` and `named`; changes the `items` of a file in place
   */
  constructor({ readQuery, listQueries, listQueriesDetailed, writeQuery, deleteQuery, items } = {}) {
    this.#items = items || null;
    this.#readQuery = readQuery;
    this.#listQueries = listQueries || null;
    this.#listQueriesDetailed = listQueriesDetailed || null;
    this.#writeQuery = writeQuery || null;
    this.#deleteQuery = deleteQuery || null;
  }

  /**
   * Get a normalized query definition.
   * @param {string} name - Query name (e.g., 'dailynews')
   * @returns {{ title: string, source: string, filters: Object } | null}
   */
  getQuery(name) {
    const raw = this.#readQuery(name);
    if (!raw) return null;

    const base = {
      title: raw.title || name,
      ...(raw.audio != null && { audio: raw.audio }),
      // Menu-tile image for the query as a whole. Not `image`, which a flat
      // titlecard query already uses for the card's own picture.
      ...(raw.cover != null && { cover: raw.cover }),
      ...(raw.choose != null && { choose: raw.choose }),
      ...(raw.once != null && { once: raw.once }),
    };

    // Composite query — items array provided
    if (raw.items) {
      return { ...base, items: raw.items };
    }

    // Flat query — wrap into single-element items array
    return {
      ...base,
      items: [{
        source: raw.type,
        filters: { sources: raw.sources || [] },
        params: raw.params || {},
        ...(raw.type === 'titlecard' && {
          type: 'titlecard',
          template: raw.template,
          duration: raw.duration,
          text: raw.text,
          ...(raw.effect != null && { effect: raw.effect }),
          ...(raw.zoom != null && { zoom: raw.zoom }),
          ...(raw.image != null && { image: raw.image }),
          ...(raw.theme != null && { theme: raw.theme }),
          ...(raw.css != null && { css: raw.css }),
        }),
        ...(raw.sort != null && { sort: raw.sort }),
        ...(raw.mixWithin != null && { mixWithin: raw.mixWithin }),
        ...(raw.clips != null && { clips: raw.clips }),
        ...(raw.take != null && { take: raw.take }),
        ...(raw.exclude != null && { exclude: raw.exclude }),
        ...(raw.slideshow != null && { slideshow: raw.slideshow }),
        ...(raw.instance != null && { instance: raw.instance }),
        ...(raw.timeFilter != null && { timeFilter: raw.timeFilter }),
        ...(raw.videoRules != null && { videoRules: raw.videoRules }),
      }],
    };
  }

  /**
   * List all saved query names.
   * @returns {string[]}
   */
  listQueries() {
    if (!this.#listQueries) return [];
    return this.#listQueries();
  }

  /**
   * List all saved queries with origin metadata (household vs user).
   * @returns {Array<{name: string, origin: string, username?: string}>}
   */
  listQueriesDetailed() {
    if (this.#listQueriesDetailed) return this.#listQueriesDetailed();
    // Fallback: wrap flat list with unknown origin
    return this.listQueries().map(name => ({ name, origin: 'household' }));
  }

  /**
   * Save a query definition.
   * @param {string} name - Query name
   * @param {Object} data - Query definition (type, sources, etc.)
   */
  saveQuery(name, data) {
    if (!this.#writeQuery) {
      throw new Error('SavedQueryService: write not configured');
    }
    this.#writeQuery(name, data);
  }

  /**
   * Delete a query definition.
   * @param {string} name - Query name
   */
  deleteQuery(name) {
    if (!this.#deleteQuery) {
      throw new Error('SavedQueryService: delete not configured');
    }
    this.#deleteQuery(name);
  }

  /** Whether a query is one of the feed's, which its own adapters read. */
  isFeedQuery(name) {
    return this.#readQuery(name)?.tier != null;
  }

  /** Whether the household has a file of this name with a list of items in it. */
  holdsItems(name) {
    return Boolean(this.#items?.holds(name));
  }

  /** Whether there is a file of this name that nobody can read; `getQuery` answers null for it. */
  isDamaged(name) {
    return Boolean(this.#items?.damaged?.(name));
  }

  /** Whether a list or another query may use this one. */
  isNamedElsewhere(name) {
    return Boolean(this.#items?.named?.(name));
  }

  /**
   * Save a query's items; comments and all else in its file stay. `title` is for a new file.
   * @param {string} name
   * @param {{title: string, items: Object[], comments?: Object<string, string>}} data - `comments`: id → words beside it
   * @returns {{was: string|null, now: string}} the file's text before and after
   */
  saveItems(name, data) {
    if (!this.#items) throw new Error('SavedQueryService: write not configured');
    return this.#items.save(name, data);
  }

  /** Put the text `was` back where `now` still stands. `was` null: the file goes. */
  restoreItems(name, { was, now }) {
    if (!this.#items) throw new Error('SavedQueryService: write not configured');
    this.#items.restore(name, { was, now });
  }
}
