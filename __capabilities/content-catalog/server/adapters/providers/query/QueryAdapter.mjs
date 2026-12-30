// __backend/src/1_adapters/content/query/QueryAdapter.mjs

import { localDay } from '#shared/calendar/seasonCalendar.mjs';
import { holdsOnlyTitleLines } from "../../../domain/titleLines.mjs";
import { daysIn } from "../../../domain/services/dayWords.mjs";
import { listItemMatchesDay } from "../../../domain/services/ListPlaybackPolicy.mjs";
import { PlayerKinds, pickOne } from "./PlayerKinds.mjs";

/**
 * Content adapter for saved queries (query:dailynews, etc.).
 *
 * Reads query definitions via SavedQueryService and executes them
 * by delegating to the appropriate content adapter (e.g., files adapter
 * for freshvideo queries).
 *
 * Implements IContentSource interface.
 */
export class QueryAdapter {
  #savedQueryService;
  #registry;
  #kinds;
  #random;
  #now;
  #timeZone;
  /** Entries whose `days:` has a word nobody knows, said once each. */
  #oddDays = new Set();

  /**
   * @param {Object} deps
   * @param {import('#apps/content/SavedQueryService.mjs').SavedQueryService} deps.savedQueryService
   * @param {Object} [deps.fileAdapter] - FileAdapter for freshvideo queries
   * @param {Object} [deps.mediaProgressMemory] - Progress memory for watch state
   * @param {Object} [deps.registry] - ContentSourceRegistry for adapter lookup
   * @param {{ read: (works: string) => Array }} [deps.surroundSegments] - Timed
   *   segment reader for surround-segments queries (YamlSurroundSegmentReader)
   * @param {() => number} [deps.random] - Uniform [0, 1) for query-owned shuffles
   * @param {() => Date} [deps.now] - Clock for per-entry `days:` filtering
   * @param {() => string|undefined} [deps.timeZone] - the household's, for the same; else the server's
   */
  constructor({ savedQueryService, fileAdapter, mediaProgressMemory, registry, surroundSegments, rotationStore, random, now, timeZone = () => undefined } = {}) {
    this.#savedQueryService = savedQueryService;
    this.#registry = registry || null;
    this.#random = typeof random === 'function' ? random : Math.random;
    this.#now = typeof now === 'function' ? now : () => new Date();
    this.#timeZone = timeZone;
    this.#kinds = new PlayerKinds({
      savedQueryService, fileAdapter, mediaProgressMemory, registry, surroundSegments, rotationStore, random: this.#random,
    });
  }

  /** Today at home. */
  #weekday() { return localDay(this.#now(), this.#timeZone()).weekday; }

  get source() { return 'query'; }
  get prefixes() { return [{ prefix: 'query' }]; }

  /** Resolve only collection art; menu tiles must not execute the full query. */
  async getThumbnailUrl(id) {
    const name = this.#stripPrefix(id);
    const query = this.#savedQueryService.getQuery(name);
    return this.#resolveCoverUrl(query?.cover);
  }

  /**
   * Strip query: prefix from an id.
   * @param {string} id
   * @returns {string}
   */
  #stripPrefix(id) {
    return id.replace(/^query:/, '');
  }

  /**
   * Get a query definition as a content item.
   * @param {string} id - e.g. "query:dailynews" or "dailynews"
   * @param {{contents?: boolean}} [options] - `contents: false`: the title and a
   *   picture only. A list can hold hundreds of recordings, each a request of its
   *   own, and a tile that names the list needs none of them. No `childCount` then.
   * @returns {Promise<Object|null>}
   */
  async getItem(id, { contents = true } = {}) {
    const name = this.#stripPrefix(id);
    const query = this.#savedQueryService.getQuery(name);
    if (!query) return null;

    // An explicit cover wins; otherwise the first playable's thumbnail (which
    // is null when the query opens with a title card).
    const playables = contents ? await this.resolvePlayables(id) : null;
    const thumbnail = await this.getThumbnailUrl(name)
      || (playables ? playables[0]?.thumbnail : await this.#firstPicture(query)) || null;

    // Derive query type from the first content entry (skip titlecards)
    const firstContent = (query.items || []).find(e => e.source && e.type !== 'titlecard');
    const querySource = firstContent?.source || null;
    const queryTypeLabel = querySource
      ? querySource.charAt(0).toUpperCase() + querySource.slice(1)
      : 'Query';

    return {
      id: `query:${name}`,
      title: query.title,
      source: 'query',
      itemType: 'container',
      thumbnail,
      metadata: {
        type: 'query',
        queryType: querySource,
        sources: firstContent?.filters?.sources || [],
        librarySectionTitle: queryTypeLabel,
        ...(playables && { childCount: playables.length }),
      },
    };
  }

  /** The first entry's picture that plays today, opening no more of the query than that takes. */
  async #firstPicture(query) {
    const today = this.#weekday();
    const entry = query.items.find((candidate) => listItemMatchesDay(candidate, today));
    if (!entry || entry.type === 'titlecard') return null;
    if (entry.query) return (await this.getItem(entry.query, { contents: false }))?.thumbnail ?? null;
    return (await this.#kinds.resolve(entry, { limit: 1, now: this.#now() }))[0]?.thumbnail ?? null;
  }

  /**
   * Get query container (same as getItem for queries).
   * @param {string} id
   * @returns {Promise<Object|null>}
   */
  async getList(id) {
    return this.getItem(id);
  }

  /**
   * Resolve a saved query to playable items.
   * Iterates the query's items array and dispatches each entry by type.
   * @param {string} id - e.g. "query:dailynews"
   * @returns {Promise<Array>}
   */
  async resolvePlayables(id) {
    const name = this.#stripPrefix(id);
    const query = this.#savedQueryService.getQuery(name);
    if (!query) return [];

    if (query.items.some(entry => (entry.source || entry.type) === 'reviewed-rotation') &&
        (query.audio || query.items.some(entry => entry.audio))) return [];
    const allItems = [];
    // An entry may carry its own `audio:` (the music that goes with it); the
    // first entry that plays today wins over the query's root `audio:`.
    let entryAudio = null;
    const today = this.#weekday();

    for (let i = 0; i < query.items.length; i++) {
      const entry = query.items[i];

      // `days:` (same spelling as program items: Sunday, M, T•Th, weekdays...)
      // keeps an entry out of every other day's queue.
      const { unknown } = daysIn(entry.days);
      const said = JSON.stringify([name, i, unknown]);
      if (unknown.length && !this.#oddDays.has(said)) {
        this.#oddDays.add(said);
        console.warn(`[QueryAdapter] ${name}, entry ${i}: no such day: ${unknown.map((word) => JSON.stringify(word)).join(', ')}`);
      }
      if (!listItemMatchesDay(entry, today)) continue;
      if (entry.audio && !entryAudio) entryAudio = entry.audio;

      if (entry.type === 'titlecard') {
        allItems.push(this.#kinds.titleCard(entry, `${name}:${i}`));
        continue;
      }

      if (entry.query) {
        const subItems = await this.resolvePlayables(`query:${entry.query}`);
        allItems.push(...subItems);
        if (subItems.audio && !entryAudio) entryAudio = subItems.audio;
        // A sub-query that owns its order (surround-segments) keeps it here.
        if (subItems.preserveOrder) allItems.preserveOrder = true;
        continue;
      }

      // Content query — delegate to existing resolution
      const contentItems = await this.#kinds.resolve(entry, { now: this.#now() });
      allItems.push(...contentItems);
    }

    if (entryAudio || query.audio) allItems.audio = entryAudio || query.audio;
    // A surround-segments entry shuffles its own clips (and keeps two of the
    // same song apart); a second shuffle by the queue would undo that.
    if (query.items.some((entry) => ['surround-segments', 'reviewed-rotation'].includes(entry.source || entry.type))) {
      allItems.preserveOrder = true;
    }
    // Queue resolution returns an Array with collection-level properties (the
    // existing audio contract uses the same mechanism). Preserve the explicit
    // cover here because a titlecard-first query has no item thumbnail from
    // which the queue API could reconstruct it.
    if (query.cover) allItems.thumbnail = this.#resolveCoverUrl(query.cover);

    return allItems;
  }

  /**
   * Resolve a query's `cover` to a menu-tile URL: an Immich asset at preview
   * size, a site path as given, any other content id via /display. No absolute
   * URLs — /display rewrites their host onto this source's proxy.
   * @param {string|string[]|undefined} covers - A list picks one at random
   * @returns {string|null}
   */
  #resolveCoverUrl(covers) {
    const cover = pickOne(covers, this.#random);
    if (typeof cover !== 'string' || !cover) return null;
    const immich = cover.match(/^immich:(.+)$/);
    if (immich) return `/api/v1/proxy/immich/assets/${immich[1]}/thumbnail?size=preview`;
    if (cover.startsWith('/')) return cover;
    return `/api/v1/display/${cover}`;
  }

  /**
   * Build a human-readable description from a query definition.
   * @param {Object} query - Normalized query from SavedQueryService
   * @param {string} name - Query filename
   * @returns {string}
   */
  #describeQuery(query, name) {
    if (!query) return name;
    const parts = [];
    const firstContent = (query.items || []).find(e => e.source && e.type !== 'titlecard');
    const src = firstContent?.source || 'query';
    parts.push(src.charAt(0).toUpperCase() + src.slice(1));

    if (src === 'freshvideo' && firstContent?.filters?.sources?.length) {
      parts.push(`· ${firstContent.filters.sources.join(', ')}`);
    } else if (src === 'immich' && firstContent?.params) {
      const { month, day, yearFrom } = firstContent.params;
      if (month && day) parts.push(`· ${month}/${day}`);
      if (yearFrom) parts.push(`since ${yearFrom}`);
    } else if (firstContent?.filters?.sources?.length) {
      parts.push(`· ${firstContent.filters.sources.join(', ')}`);
    }
    if (firstContent?.take) parts.push(`(limit ${firstContent.take})`);
    return parts.join(' ');
  }

  /**
   * Return all saved queries as siblings, grouped by origin (household vs user).
   * @param {string} compoundId
   * @returns {Promise<{parent: Object, items: Array}>}
   */
  async resolveSiblings(compoundId) {
    const detailed = this.#savedQueryService.listQueriesDetailed();

    // Build base items from YAML definitions (cheap)
    const baseItems = detailed.map(({ name, origin, username }) => {
      const query = this.#savedQueryService.getQuery(name);
      const firstContent = (query?.items || []).find(e => e.source && e.type !== 'titlecard');
      const queryType = firstContent?.source || 'query';
      const group = origin === 'user' ? `${username}'s Queries` : 'Shared Queries';
      const description = this.#describeQuery(query, name);
      const queryTypeLabel = queryType.charAt(0).toUpperCase() + queryType.slice(1);

      return {
        name,
        query,
        item: {
          id: `query:${name}`,
          title: query?.title || name,
          source: 'query',
          type: queryType,
          thumbnail: null,
          group,
          metadata: {
            type: queryType,
            queryType: firstContent?.source,
            parentTitle: description,
            librarySectionTitle: queryTypeLabel,
            childCount: null,
            origin,
            username: username || null,
          },
        },
      };
    });

    // Resolve thumbnails and childCounts in parallel (best effort)
    await Promise.all(baseItems.map(async ({ name, query, item }) => {
      try {
        // Try resolvePlayables first (handles freshvideo, immich)
        const playables = await this.resolvePlayables(`query:${name}`);
        if (playables.length > 0) {
          item.thumbnail = playables[0].thumbnail || null;
          item.metadata.childCount = playables.length;
          return;
        }

        // Fallback: ask the target adapter via registry for a thumbnail
        const firstContentEntry = (query?.items || []).find(e => e.source && e.type !== 'titlecard');
        if (!this.#registry || !firstContentEntry?.source) return;

        // Try registry lookup with common name variations
        const sourceType = firstContentEntry.source;
        const adapter = this.#registry.get(sourceType)
          || this.#registry.get(sourceType.split('-')[0]);  // abs-ebooks → abs
        if (!adapter) return;

        // If query has parentIds, try each until we get a thumbnail
        const parentIds = firstContentEntry?.params?.parentIds;
        if (parentIds?.length && adapter.getItem) {
          for (const entry of parentIds) {
            const pid = String(entry.id || entry);
            const parentItem = await adapter.getItem(pid, { inheritKind: false }).catch(() => null);
            if (parentItem?.thumbnail) {
              item.thumbnail = parentItem.thumbnail;
              return;
            }
          }
        }

        // If adapter supports search, try with query name then empty
        if (adapter.search) {
          const results = await adapter.search({ text: name, take: 1 }).catch(() => null);
          const first = results?.items?.[0];
          if (first?.thumbnail) {
            item.thumbnail = first.thumbnail;
            return;
          }
        }

        // Last resort: try listing root to grab any thumbnail
        if (adapter.getList) {
          const listItems = await adapter.getList('').catch(() => []);
          const withThumb = (Array.isArray(listItems) ? listItems : []).find(i => i.thumbnail);
          if (withThumb?.thumbnail) {
            item.thumbnail = withThumb.thumbnail;
          }
        }
      } catch {
        // Best effort — leave thumbnail/childCount as null
      }
    }));

    const items = baseItems.map(b => b.item);
    items.sort((a, b) => (a.title || '').localeCompare(b.title || ''));

    const parent = {
      id: 'query:*',
      title: 'Saved Queries',
      source: 'query',
      thumbnail: null,
      parentId: null,
      libraryId: null,
    };

    return { parent, items };
  }

  getSearchCapabilities() {
    return { canonical: ['text'], specific: [] };
  }

  /**
   * Search saved queries by name and title.
   * @param {Object} query
   * @param {string} [query.text] - Search text to match against name/title
   * @param {number} [query.take=50] - Max results
   * @returns {Promise<{items: Array, total: number}>}
   */
  async search(query) {
    const { text, take = 50 } = query;
    const searchText = (text || '').toLowerCase();
    const allNames = this.#savedQueryService.listQueries();
    const items = [];

    for (const name of allNames) {
      const def = this.#savedQueryService.getQuery(name);
      // Titles to look at (On display) cannot be played from a search hit.
      if (!def || holdsOnlyTitleLines(def)) continue;

      const nameMatch = name.toLowerCase().includes(searchText);
      const titleMatch = def.title?.toLowerCase().includes(searchText);

      if (nameMatch || titleMatch || !searchText) {
        const firstContent = (def.items || []).find(e => e.source && e.type !== 'titlecard');
        const defSource = firstContent?.source || 'query';
        items.push({
          id: `query:${name}`,
          title: def.title || name,
          source: 'query',
          type: defSource,
          metadata: {
            type: defSource,
            queryType: firstContent?.source,
            // A saved query is one of the household's own lists: it ranks with them. Found by
            // its name alone (the title does not carry the words), it is vouched for as such.
            category: 'list',
            ...(!titleMatch && searchText && { match: { kind: 'listKeyword' } }),
          },
        });
        if (items.length >= take) break;
      }
    }

    return { items, total: items.length };
  }

  getCapabilities() {
    return ['playable'];
  }
}
